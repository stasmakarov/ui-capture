package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Жизненный цикл курса: черновик → опубликован → архив.
 * Публикация курса снимает редакцию из текущих опубликованных уроков, если состав изменился.
 * По выбору автора вместе с курсом можно опубликовать черновики и подтвердить новые версии уроков.
 */
@Service
public class CourseLifecycleService {

    public static final String PUBLISH_NEEDS_LESSON =
            "Чтобы опубликовать курс, сначала опубликуйте хотя бы один урок";
    public static final String ARCHIVED_READ_ONLY = "Архивный курс доступен только для чтения";

    private static final ThreadLocal<Boolean> LIFECYCLE_SAVE = new ThreadLocal<>();

    private final DataManager dataManager;
    private final CourseAccessService courseAccess;
    private final CourseRevisionService courseRevisions;
    private final LessonLifecycleService lessonLifecycle;
    private final CurrentUserAccess access;
    private final FourEyesReview fourEyes;

    public CourseLifecycleService(DataManager dataManager, CourseAccessService courseAccess,
                                  CourseRevisionService courseRevisions, LessonLifecycleService lessonLifecycle,
                                  CurrentUserAccess access, FourEyesReview fourEyes) {
        this.dataManager = dataManager;
        this.courseAccess = courseAccess;
        this.courseRevisions = courseRevisions;
        this.lessonLifecycle = lessonLifecycle;
        this.access = access;
        this.fourEyes = fourEyes;
    }

    public static boolean isLifecycleSave() {
        return Boolean.TRUE.equals(LIFECYCLE_SAVE.get());
    }

    public boolean isReadOnly(Course course) {
        Course loaded = load(course);
        return loaded != null && loaded.getStatus() == CourseStatus.ARCHIVED;
    }

    public boolean canAssignToNewGroup(Course course) {
        Course loaded = load(course);
        return loaded != null && loaded.getStatus() == CourseStatus.PUBLISHED;
    }

    public void assertContentEditable(Course course) {
        if (isReadOnly(course)) {
            throw new ConflictException(ARCHIVED_READ_ONLY);
        }
    }

    public boolean hasUnpublishedLessonChanges(Course course) {
        Course loaded = load(course);
        if (loaded == null || loaded.getId() == null) {
            return false;
        }
        CourseRevision latest = courseRevisions.latestPublished(loaded.getId());
        List<LessonSnap> current = publishedLessonSnaps(loaded.getId());
        if (latest == null) {
            return !current.isEmpty();
        }
        return !current.equals(revisionSnaps(latest.getId()));
    }

    public boolean canPublishUpdate(Course course) {
        Course loaded = load(course);
        if (loaded == null || loaded.getId() == null || loaded.getStatus() != CourseStatus.PUBLISHED) {
            return false;
        }
        return hasUnpublishedLessonChanges(loaded) || publishPlan(loaded).hasPublishableLessonWork();
    }

    public CoursePublishPlan publishPlan(Course course) {
        Course loaded = load(course);
        if (loaded == null || loaded.getId() == null) {
            return new CoursePublishPlan(List.of(), List.of(), List.of(), List.of());
        }
        List<CoursePublishPlan.LessonItem> drafts = new ArrayList<>();
        List<CoursePublishPlan.LessonItem> newer = new ArrayList<>();
        List<CoursePublishPlan.LessonItem> noPackage = new ArrayList<>();
        List<CoursePublishPlan.LessonItem> review = new ArrayList<>();
        for (Lesson lesson : courseLessons(loaded.getId())) {
            CoursePublishPlan.LessonItem item = toItem(lesson);
            if (lesson.getStatus() == LessonStatus.REVIEW) {
                review.add(item);
                continue;
            }
            if (lesson.getCurrentVersion() == null) {
                noPackage.add(item);
                continue;
            }
            if (lesson.getStatus() == LessonStatus.DRAFT) {
                drafts.add(item);
            } else if (hasNewerUnpublishedVersion(lesson)) {
                newer.add(item);
            }
        }
        return new CoursePublishPlan(List.copyOf(drafts), List.copyOf(newer), List.copyOf(noPackage), List.copyOf(review));
    }

    @Transactional
    public Course publish(Course course) {
        return publish(course, List.of(), List.of());
    }

    @Transactional
    public Course publish(Course course, Collection<UUID> draftLessonIds, Collection<UUID> newerVersionLessonIds) {
        Course loaded = requirePublisher(course);
        if (loaded.getStatus() != CourseStatus.DRAFT && loaded.getStatus() != CourseStatus.REVIEW) {
            throw new ConflictException("Опубликовать можно только курс в статусе «Черновик» или «На проверке»");
        }
        assertFourEyesAllowsPublish(loaded);
        applyLessonSelections(loaded, draftLessonIds, newerVersionLessonIds);
        requirePublishedLesson(loaded);
        snapshotIfNeeded(loaded);
        loaded.setStatus(CourseStatus.PUBLISHED);
        loaded.setSubmittedBy(null);
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course publishUpdate(Course course) {
        return publishUpdate(course, List.of(), List.of());
    }

    @Transactional
    public Course publishUpdate(Course course, Collection<UUID> draftLessonIds, Collection<UUID> newerVersionLessonIds) {
        Course loaded = requirePublisher(course);
        if (loaded.getStatus() != CourseStatus.PUBLISHED) {
            throw new ConflictException("Обновление можно опубликовать только у опубликованного курса");
        }
        assertFourEyesAllowsPublish(loaded);
        applyLessonSelections(loaded, draftLessonIds, newerVersionLessonIds);
        requirePublishedLesson(loaded);
        if (!hasUnpublishedLessonChanges(loaded)) {
            throw new ConflictException("Опубликованные уроки совпадают с последней редакцией");
        }
        snapshotIfNeeded(loaded);
        return reload(loaded.getId());
    }

    @Transactional
    public Course unpublish(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.PUBLISHED) {
            throw new ConflictException("Отменить публикацию можно только у опубликованного курса");
        }
        loaded.setStatus(CourseStatus.DRAFT);
        loaded.setSubmittedBy(null);
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course submitForReview(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.DRAFT) {
            throw new ConflictException("Отправить на проверку можно только курс в статусе «Черновик»");
        }
        requirePublishedOrReviewLesson(loaded);
        loaded.setStatus(CourseStatus.REVIEW);
        loaded.setSubmittedBy(access.username());
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course returnToDraft(Course course, String comment) {
        Course loaded = requirePublisher(course);
        if (loaded.getStatus() != CourseStatus.REVIEW) {
            throw new ConflictException("Вернуть на доработку можно только курс на проверке");
        }
        if (comment == null || comment.trim().isEmpty()) {
            throw new ValidationException("Чтобы вернуть курс на доработку, напишите комментарий");
        }
        loaded.setStatus(CourseStatus.DRAFT);
        loaded.setSubmittedBy(null);
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course archive(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.DRAFT && loaded.getStatus() != CourseStatus.PUBLISHED
                && loaded.getStatus() != CourseStatus.REVIEW) {
            throw new ConflictException("В архив можно перевести черновик, курс на проверке или опубликованный курс");
        }
        loaded.setStatus(CourseStatus.ARCHIVED);
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course restoreToDraft(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.ARCHIVED) {
            throw new ConflictException("Восстановить в черновик можно только архивный курс");
        }
        loaded.setStatus(CourseStatus.DRAFT);
        return saveLifecycle(loaded);
    }

    private void applyLessonSelections(Course course, Collection<UUID> draftLessonIds,
                                       Collection<UUID> newerVersionLessonIds) {
        Map<UUID, Lesson> byId = new LinkedHashMap<>();
        for (Lesson lesson : courseLessons(course.getId())) {
            byId.put(lesson.getId(), lesson);
        }
        for (UUID lessonId : ids(draftLessonIds)) {
            Lesson lesson = requireCourseLesson(byId, lessonId);
            if (lesson.getStatus() == LessonStatus.REVIEW || lesson.getCurrentVersion() == null) {
                continue;
            }
            if (lesson.getStatus() != LessonStatus.DRAFT) {
                continue;
            }
            lessonLifecycle.transition(lessonId, LessonStatus.PUBLISHED, null);
        }
        for (UUID lessonId : ids(newerVersionLessonIds)) {
            Lesson lesson = requireCourseLesson(byId, lessonId);
            if (lesson.getStatus() == LessonStatus.REVIEW || lesson.getCurrentVersion() == null) {
                continue;
            }
            if (!hasNewerUnpublishedVersion(lesson)) {
                continue;
            }
            lessonLifecycle.publishCurrentVersion(lessonId);
        }
    }

    private Lesson requireCourseLesson(Map<UUID, Lesson> byId, UUID lessonId) {
        Lesson lesson = lessonId == null ? null : byId.get(lessonId);
        if (lesson == null) {
            throw new ValidationException("Выбранный урок не принадлежит этому курсу");
        }
        return lesson;
    }

    private void snapshotIfNeeded(Course course) {
        if (!hasUnpublishedLessonChanges(course) && courseRevisions.latestPublished(course.getId()) != null) {
            return;
        }
        CourseRevision draft = courseRevisions.createDraftFromCourse(course);
        courseRevisions.publishSnapshot(draft, null);
    }

    private void requirePublishedLesson(Course course) {
        if (publishedLessonSnaps(course.getId()).isEmpty()) {
            throw new ValidationException(PUBLISH_NEEDS_LESSON);
        }
    }

    private void requirePublishedOrReviewLesson(Course course) {
        if (!publishedLessonSnaps(course.getId()).isEmpty()) {
            return;
        }
        long review = dataManager.unconstrained().loadValue(
                        "select count(l) from uic_Lesson l where l.course.id = :c and l.status = :st", Long.class)
                .parameter("c", course.getId())
                .parameter("st", LessonStatus.REVIEW.getId())
                .one();
        if (review == 0) {
            throw new ValidationException("Чтобы отправить курс на проверку, сначала опубликуйте урок или отправьте его на проверку");
        }
    }

    private Course requireEditable(Course course) {
        Course loaded = load(course);
        if (loaded == null) {
            throw new AccessException("Курс не найден");
        }
        if (!access.isAdmin() && !"system".equals(access.username()) && !courseAccess.canEdit(loaded)) {
            throw new AccessException("Недостаточно прав для изменения курса");
        }
        return loaded;
    }

    private Course requirePublisher(Course course) {
        Course loaded = load(course);
        if (loaded == null) {
            throw new AccessException("Курс не найден");
        }
        if (access.isAdmin() || "system".equals(access.username()) || courseAccess.canEdit(loaded)
                || fourEyes.canApproveAsOtherReviewer()) {
            return loaded;
        }
        throw new AccessException("Недостаточно прав для публикации курса");
    }

    private void assertFourEyesAllowsPublish(Course course) {
        if (fourEyes.required() && fourEyes.isCourseAuthor(course)) {
            throw new AccessException(FourEyesReview.BLOCKED);
        }
    }

    public boolean fourEyesBlocksPublish(Course course) {
        return fourEyes.required() && fourEyes.isCourseAuthor(course);
    }

    private Course saveLifecycle(Course course) {
        LIFECYCLE_SAVE.set(Boolean.TRUE);
        try {
            dataManager.unconstrained().save(course);
        } finally {
            LIFECYCLE_SAVE.remove();
        }
        return reload(course.getId());
    }

    private Course load(Course course) {
        if (course == null || course.getId() == null) {
            return course;
        }
        return dataManager.unconstrained().load(Course.class)
                .id(course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .optional()
                .orElse(course);
    }

    private Course reload(UUID id) {
        return dataManager.load(Course.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .one();
    }

    private List<Lesson> courseLessons(UUID courseId) {
        return dataManager.unconstrained().load(Lesson.class)
                .query("select l from uic_Lesson l where l.course.id = :c order by l.sortOrder, l.createdDate")
                .parameter("c", courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("currentVersion", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE)
                        .add("author", FetchPlan.BASE)
                        .add("course", FetchPlan.BASE))
                .list();
    }

    private List<LessonSnap> publishedLessonSnaps(UUID courseId) {
        List<Lesson> lessons = dataManager.unconstrained().load(Lesson.class)
                .query("select l from uic_Lesson l where l.course.id = :c and l.status = :st "
                        + "order by l.sortOrder, l.createdDate")
                .parameter("c", courseId)
                .parameter("st", LessonStatus.PUBLISHED.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .list();
        List<LessonSnap> snaps = new ArrayList<>();
        for (Lesson lesson : lessons) {
            if (lesson.getPublishedVersion() == null) {
                continue;
            }
            snaps.add(new LessonSnap(
                    lesson.getId(),
                    lesson.getPublishedVersion().getId(),
                    lesson.getSortOrder() == null ? 0 : lesson.getSortOrder()));
        }
        snaps.sort(Comparator.comparingInt(LessonSnap::sortOrder).thenComparing(LessonSnap::lessonId));
        return snaps;
    }

    private List<LessonSnap> revisionSnaps(UUID revisionId) {
        List<CourseRevisionLesson> rows = dataManager.unconstrained().load(CourseRevisionLesson.class)
                .query("select l from uic_CourseRevisionLesson l where l.courseRevision.id = :r order by l.sortOrder")
                .parameter("r", revisionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lessonVersion", vp -> vp.addFetchPlan(FetchPlan.BASE).add("lesson", FetchPlan.BASE)))
                .list();
        List<LessonSnap> snaps = new ArrayList<>();
        for (CourseRevisionLesson row : rows) {
            if (row.getLessonVersion() == null || row.getLessonVersion().getLesson() == null) {
                continue;
            }
            snaps.add(new LessonSnap(
                    row.getLessonVersion().getLesson().getId(),
                    row.getLessonVersion().getId(),
                    row.getSortOrder() == null ? 0 : row.getSortOrder()));
        }
        snaps.sort(Comparator.comparingInt(LessonSnap::sortOrder).thenComparing(LessonSnap::lessonId));
        return snaps;
    }

    static boolean hasNewerUnpublishedVersion(Lesson lesson) {
        if (lesson == null || lesson.getStatus() != LessonStatus.PUBLISHED) {
            return false;
        }
        LessonVersion current = lesson.getCurrentVersion();
        LessonVersion published = lesson.getPublishedVersion();
        if (current == null || published == null) {
            return false;
        }
        if (current.getVersionNo() != null && published.getVersionNo() != null) {
            return current.getVersionNo() > published.getVersionNo();
        }
        return current.getId() != null && !current.getId().equals(published.getId());
    }

    private static CoursePublishPlan.LessonItem toItem(Lesson lesson) {
        Integer currentNo = lesson.getCurrentVersion() == null ? null : lesson.getCurrentVersion().getVersionNo();
        Integer publishedNo = lesson.getPublishedVersion() == null ? null : lesson.getPublishedVersion().getVersionNo();
        return new CoursePublishPlan.LessonItem(lesson.getId(), lesson.getTitle(), currentNo, publishedNo);
    }

    private static Set<UUID> ids(Collection<UUID> values) {
        if (values == null || values.isEmpty()) {
            return Set.of();
        }
        Set<UUID> result = new LinkedHashSet<>();
        for (UUID id : values) {
            if (id != null) {
                result.add(id);
            }
        }
        return result;
    }

    private record LessonSnap(UUID lessonId, UUID versionId, int sortOrder) {
        @Override
        public boolean equals(Object other) {
            if (this == other) {
                return true;
            }
            if (!(other instanceof LessonSnap snap)) {
                return false;
            }
            return sortOrder == snap.sortOrder
                    && Objects.equals(lessonId, snap.lessonId)
                    && Objects.equals(versionId, snap.versionId);
        }
    }
}
