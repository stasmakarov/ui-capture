package io.uitrainer.platform.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.LifecycleTransition;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * ЖЦ урока. Основной путь: черновик → опубликован, без проверки.
 * Проверка необязательна: черновик → на проверке → опубликован, либо возврат в черновик с комментарием.
 * Опубликованный урок можно снять с публикации (обратно в черновик) или архивировать.
 * При снятии с публикации {@code publishedVersion} сохраняется, чтобы закреплённые редакции курса
 * и история попыток продолжали ссылаться на прежнюю версию. Каждый переход пишется в LifecycleTransition.
 */
@Service
public class LessonLifecycleService {

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final CourseAccessService courseAccess;
    private final TimeSource timeSource;
    private final ObjectMapper objectMapper;
    private final FourEyesReview fourEyes;

    public LessonLifecycleService(DataManager dataManager, CurrentUserAccess access,
                                  CourseAccessService courseAccess, TimeSource timeSource,
                                  ObjectMapper objectMapper, FourEyesReview fourEyes) {
        this.dataManager = dataManager;
        this.access = access;
        this.courseAccess = courseAccess;
        this.timeSource = timeSource;
        this.objectMapper = objectMapper;
        this.fourEyes = fourEyes;
    }

    public static boolean hasUnpublishedVersion(Lesson lesson) {
        return lesson.getStatus() == LessonStatus.PUBLISHED
                && lesson.getCurrentVersion() != null
                && lesson.getPublishedVersion() != null
                && !lesson.getCurrentVersion().getId().equals(lesson.getPublishedVersion().getId());
    }

    /** Порядок кнопок: публикация — основное действие, проверка — рядом, по желанию. */
    private static final List<LessonStatus> TRANSITION_ORDER = List.of(
            LessonStatus.PUBLISHED, LessonStatus.REVIEW, LessonStatus.DRAFT, LessonStatus.ARCHIVED);

    public static boolean isAllowedEdge(LessonStatus from, LessonStatus to) {
        return switch (from) {
            case DRAFT -> to == LessonStatus.PUBLISHED || to == LessonStatus.REVIEW;
            case REVIEW -> to == LessonStatus.PUBLISHED || to == LessonStatus.DRAFT;
            case PUBLISHED -> to == LessonStatus.ARCHIVED || to == LessonStatus.DRAFT;
            case ARCHIVED -> false;
        };
    }

    /** Переходы, доступные текущему пользователю для урока. */
    public List<LessonStatus> availableTransitions(Lesson lesson) {
        Lesson fresh = load(lesson.getId());
        List<LessonStatus> result = new ArrayList<>();
        for (LessonStatus to : TRANSITION_ORDER) {
            if (isAllowedEdge(fresh.getStatus(), to) && denialReason(fresh, to) == null) result.add(to);
        }
        return result;
    }

    @Transactional
    public Lesson transition(UUID lessonId, LessonStatus to, @Nullable String comment) {
        Lesson lesson = load(lessonId);
        LessonStatus from = lesson.getStatus();
        if (!isAllowedEdge(from, to)) {
            throw new IllegalStateException("Переход " + from + " → " + to + " не предусмотрен жизненным циклом урока");
        }
        if (lesson.getCourse() != null
                && lesson.getCourse().getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
            throw new AccessException(CourseLifecycleService.ARCHIVED_READ_ONLY);
        }
        String reason = denialReason(lesson, to);
        if (reason != null) throw new AccessException(reason);
        String text = comment == null ? null : comment.trim();
        if (from == LessonStatus.REVIEW && to == LessonStatus.DRAFT && (text == null || text.isEmpty())) {
            throw new IllegalArgumentException("Чтобы вернуть урок на доработку, напишите комментарий");
        }
        lesson.setStatus(to);
        if (to == LessonStatus.PUBLISHED) lesson.setPublishedVersion(lesson.getCurrentVersion());
        // PUBLISHED → DRAFT: publishedVersion не очищаем — старые CourseRevisionLesson и попытки остаются валидными.

        LifecycleTransition transition = dataManager.create(LifecycleTransition.class);
        transition.setLesson(lesson);
        transition.setLessonVersion(lesson.getCurrentVersion());
        transition.setFromStatus(from);
        transition.setToStatus(to);
        transition.setActor(access.authenticatedUsername());
        transition.setAt(timeSource.now().toOffsetDateTime());
        transition.setComment(text == null || text.isEmpty() ? null : text);
        if (to == LessonStatus.PUBLISHED) {
            transition.setSelfApproved(fourEyes.lessonSelfApproved(lesson));
        }
        LessonAccessListener.runLifecycleSave(() ->
                dataManager.unconstrained().save(new SaveContext().saving(lesson, transition)));
        return load(lessonId);
    }

    @Transactional
    public Lesson publishCurrentVersion(UUID lessonId) {
        Lesson lesson = load(lessonId);
        if (lesson.getStatus() != LessonStatus.PUBLISHED || !hasUnpublishedVersion(lesson)) {
            throw new IllegalStateException("Нет новой версии для публикации");
        }
        String reason = denialReason(lesson, LessonStatus.PUBLISHED);
        if (reason != null) throw new AccessException(reason);
        LessonVersion current = lesson.getCurrentVersion();
        lesson.setPublishedVersion(current);
        if (current != null) {
            lesson.setTitle(current.getTitle());
            lesson.setSourceSite(sourceSiteOf(current));
        }
        LifecycleTransition transition = dataManager.create(LifecycleTransition.class);
        transition.setLesson(lesson);
        transition.setLessonVersion(current);
        transition.setFromStatus(LessonStatus.PUBLISHED);
        transition.setToStatus(LessonStatus.PUBLISHED);
        transition.setActor(access.authenticatedUsername());
        transition.setAt(timeSource.now().toOffsetDateTime());
        transition.setComment("Опубликована версия " + (current == null ? "" : current.getVersionNo()));
        transition.setSelfApproved(fourEyes.lessonSelfApproved(lesson));
        LessonAccessListener.runLifecycleSave(() ->
                dataManager.unconstrained().save(new SaveContext().saving(lesson, transition)));
        return load(lessonId);
    }

    private String sourceSiteOf(LessonVersion version) {
        String content = version.getContent();
        if (content == null || content.isBlank()) return null;
        try {
            JsonNode node = objectMapper.readTree(content);
            String site = node.path("sourceSite").asText("");
            return site.isEmpty() ? null : site;
        } catch (Exception e) {
            return null;
        }
    }

    /** null — можно; иначе причина отказа. */
    @Nullable
    String denialReason(Lesson lesson, LessonStatus to) {
        LessonStatus from = lesson.getStatus();
        boolean publishing = to == LessonStatus.PUBLISHED
                && (from == LessonStatus.DRAFT || from == LessonStatus.REVIEW || from == LessonStatus.PUBLISHED);
        if (fourEyes.required() && publishing && fourEyes.isLessonAuthor(lesson)) {
            return FourEyesReview.BLOCKED;
        }
        if (access.isAdmin()) return null;
        boolean trainerAuthor = access.isTrainer() && (lesson.getCourse() == null
                ? lesson.getAuthor() != null && access.username().equals(lesson.getAuthor().getUsername())
                : courseAccess.canEdit(lesson.getCourse()));
        boolean reviewer = access.isReviewer();
        boolean director = access.isDirector();
        boolean otherApprover = reviewer || director;
        if (from == LessonStatus.DRAFT && to == LessonStatus.PUBLISHED) {
            if (fourEyes.required()) {
                return otherApprover ? null : "Опубликовать черновик может преподаватель — автор урока";
            }
            return trainerAuthor ? null : "Опубликовать черновик может преподаватель — автор урока";
        }
        if (from == LessonStatus.PUBLISHED && to == LessonStatus.PUBLISHED) {
            if (trainerAuthor) return null;
            if (fourEyes.required() && otherApprover) return null;
            return "Опубликовать новую версию может преподаватель — автор урока";
        }
        if (from == LessonStatus.DRAFT && to == LessonStatus.REVIEW) {
            return trainerAuthor ? null : "Отправить на проверку может только автор урока";
        }
        if (from == LessonStatus.REVIEW && to == LessonStatus.PUBLISHED) {
            return otherApprover || trainerAuthor ? null : "Опубликовать урок на проверке может проверяющий или сам автор";
        }
        if (from == LessonStatus.REVIEW && to == LessonStatus.DRAFT) {
            return otherApprover || trainerAuthor ? null : "Вернуть на доработку может проверяющий или автор";
        }
        if (from == LessonStatus.PUBLISHED && to == LessonStatus.ARCHIVED) {
            return otherApprover || trainerAuthor ? null : "Архивировать может проверяющий или автор";
        }
        if (from == LessonStatus.PUBLISHED && to == LessonStatus.DRAFT) {
            return trainerAuthor ? null : "Снять урок с публикации может администратор, автор или соавтор курса";
        }
        return "Переход недоступен";
    }

    public boolean fourEyesBlocksPublish(Lesson lesson) {
        return fourEyes.required() && fourEyes.isLessonAuthor(lesson);
    }

    public boolean canPublishCurrentVersion(Lesson lesson) {
        Lesson fresh = load(lesson.getId());
        return hasUnpublishedVersion(fresh) && denialReason(fresh, LessonStatus.PUBLISHED) == null;
    }

    private Lesson load(UUID id) {
        return dataManager.unconstrained().load(Lesson.class).id(id)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("author", "_base").add("course", "_base")
                        .add("currentVersion", b -> b.addFetchPlan("_base").add("content"))
                        .add("publishedVersion", "_base"))
                .one();
    }
}
