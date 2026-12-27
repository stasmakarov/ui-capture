package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

/**
 * Жизненный цикл ревизий курса и разрешение состава уроков для группы.
 *
 * <p>Опубликованная ревизия неизменяема: состав уроков можно менять только в {@code DRAFT}.
 * Архивация отклоняется, пока ревизия закреплена хотя бы за одной строкой {@code GroupCourse}:
 * историческая группа продолжает читать закреплённый состав, пока преподаватель явно не снимет закрепление.
 */
@Service
public class CourseRevisionService {

    private final DataManager dataManager;
    private final TimeSource timeSource;
    private final CourseAccessService courseAccess;
    private final CurrentUserAccess access;
    private final FourEyesReview fourEyes;

    public CourseRevisionService(DataManager dataManager, TimeSource timeSource,
                                 CourseAccessService courseAccess, CurrentUserAccess access,
                                 FourEyesReview fourEyes) {
        this.dataManager = dataManager;
        this.timeSource = timeSource;
        this.courseAccess = courseAccess;
        this.access = access;
        this.fourEyes = fourEyes;
    }

    @Transactional
    public CourseRevision createDraftFromCourse(Course course) {
        Course loaded = loadCourse(course);
        assertCanEdit(loaded);
        List<Lesson> published = publishedLessons(loaded.getId());
        CourseRevision draft = newDraft(loaded);
        SaveContext save = new SaveContext().saving(draft);
        int order = 1;
        for (Lesson lesson : published) {
            LessonVersion version = lesson.getPublishedVersion();
            if (version == null) {
                continue;
            }
            save.saving(snapshotLesson(draft, version, order++, true, null));
        }
        dataManager.unconstrained().save(save);
        return reload(draft.getId());
    }

    @Transactional
    public CourseRevision createDraftFromRevision(CourseRevision revision) {
        CourseRevision source = loadRevision(revision.getId());
        assertCanEdit(source.getCourse());
        CourseRevision draft = newDraft(source.getCourse());
        SaveContext save = new SaveContext().saving(draft);
        for (CourseRevisionLesson row : lessonsOf(source.getId())) {
            save.saving(snapshotLesson(draft, row.getLessonVersion(),
                    row.getSortOrder() == null ? 1 : row.getSortOrder(),
                    !Boolean.FALSE.equals(row.getRequired()),
                    row.getPassScoreOverride()));
        }
        dataManager.save(save);
        return reload(draft.getId());
    }

    @Transactional
    public CourseRevisionLesson addDraftLesson(CourseRevision revision, LessonVersion version,
                                               @Nullable Integer sortOrder, @Nullable Boolean required,
                                               @Nullable Integer passScoreOverride) {
        CourseRevision draft = requireDraft(revision);
        assertCanEdit(draft.getCourse());
        LessonVersion loaded = loadVersion(version.getId());
        CourseRevisionLesson row = snapshotLesson(draft, loaded,
                sortOrder == null ? nextSortOrder(draft.getId()) : sortOrder,
                required == null || required,
                passScoreOverride);
        return dataManager.save(row);
    }

    @Transactional
    public CourseRevisionLesson updateDraftLesson(CourseRevisionLesson lesson, @Nullable Integer sortOrder,
                                                  @Nullable Boolean required, @Nullable Integer passScoreOverride) {
        CourseRevisionLesson loaded = dataManager.load(CourseRevisionLesson.class)
                .id(lesson.getId())
                .fetchPlan(this::revisionLessonPlan)
                .one();
        requireDraft(loaded.getCourseRevision());
        assertCanEdit(loaded.getCourseRevision().getCourse());
        if (sortOrder != null) {
            loaded.setSortOrder(sortOrder);
        }
        if (required != null) {
            loaded.setRequired(required);
        }
        loaded.setPassScoreOverride(passScoreOverride);
        return dataManager.save(loaded);
    }

    @Transactional
    public void removeDraftLesson(CourseRevisionLesson lesson) {
        CourseRevisionLesson loaded = dataManager.load(CourseRevisionLesson.class)
                .id(lesson.getId())
                .fetchPlan(this::revisionLessonPlan)
                .one();
        requireDraft(loaded.getCourseRevision());
        assertCanEdit(loaded.getCourseRevision().getCourse());
        dataManager.remove(loaded);
    }

    /**
     * Публикует черновик. Состав после публикации не меняется.
     * Более ранние опубликованные ревизии остаются {@code PUBLISHED}, чтобы уже закреплённые группы
     * продолжали их читать; «последняя опубликованная» — ревизия с наибольшим номером среди {@code PUBLISHED}.
     */
    @Transactional
    public CourseRevision publishRevision(CourseRevision revision, @Nullable String notes) {
        CourseRevision draft = loadRevision(revision.getId());
        if (draft.getStatus() != CourseRevisionStatus.DRAFT && draft.getStatus() != CourseRevisionStatus.REVIEW) {
            throw new ConflictException("Опубликовать можно только черновик редакции или редакцию на проверке");
        }
        assertCanPublish(draft, true);
        List<CourseRevisionLesson> lessons = lessonsOf(draft.getId());
        if (lessons.isEmpty()) {
            throw new ValidationException("Нельзя опубликовать редакцию без уроков");
        }
        if (notes != null) {
            draft.setNotes(notes);
        }
        draft.setStatus(CourseRevisionStatus.PUBLISHED);
        draft.setPublishedAt(timeSource.now().toOffsetDateTime());
        draft.setSubmittedBy(null);
        dataManager.unconstrained().save(draft);
        return reload(draft.getId());
    }

    /** Публикация снимка при публикации курса: авторство уже проверено на уровне курса. */
    @Transactional
    public CourseRevision publishSnapshot(CourseRevision revision, @Nullable String notes) {
        CourseRevision draft = loadRevision(revision.getId());
        if (draft.getStatus() != CourseRevisionStatus.DRAFT && draft.getStatus() != CourseRevisionStatus.REVIEW) {
            throw new ConflictException("Опубликовать можно только черновик редакции или редакцию на проверке");
        }
        assertCanPublish(draft, false);
        List<CourseRevisionLesson> lessons = lessonsOf(draft.getId());
        if (lessons.isEmpty()) {
            throw new ValidationException("Нельзя опубликовать редакцию без уроков");
        }
        if (notes != null) {
            draft.setNotes(notes);
        }
        draft.setStatus(CourseRevisionStatus.PUBLISHED);
        draft.setPublishedAt(timeSource.now().toOffsetDateTime());
        draft.setSubmittedBy(null);
        dataManager.unconstrained().save(draft);
        return reload(draft.getId());
    }

    @Transactional
    public CourseRevision submitRevisionForReview(CourseRevision revision) {
        CourseRevision draft = requireDraft(revision);
        assertCanEdit(draft.getCourse());
        if (lessonsOf(draft.getId()).isEmpty()) {
            throw new ValidationException("Нельзя отправить на проверку редакцию без уроков");
        }
        draft.setStatus(CourseRevisionStatus.REVIEW);
        draft.setSubmittedBy(access.username());
        dataManager.save(draft);
        return reload(draft.getId());
    }

    @Transactional
    public CourseRevision returnRevisionToDraft(CourseRevision revision, @Nullable String comment) {
        CourseRevision loaded = loadRevision(revision.getId());
        if (loaded.getStatus() != CourseRevisionStatus.REVIEW) {
            throw new ConflictException("Вернуть на доработку можно только редакцию на проверке");
        }
        if (comment == null || comment.trim().isEmpty()) {
            throw new ValidationException("Чтобы вернуть редакцию на доработку, напишите комментарий");
        }
        assertCanPublish(loaded);
        loaded.setStatus(CourseRevisionStatus.DRAFT);
        loaded.setSubmittedBy(null);
        if (comment != null && !comment.isBlank()) {
            loaded.setNotes(comment.trim());
        }
        dataManager.unconstrained().save(loaded);
        return reload(loaded.getId());
    }

    public boolean fourEyesBlocksPublish(CourseRevision revision) {
        return revision != null && fourEyes.required() && fourEyes.isRevisionAuthor(revision);
    }

    /**
     * Переводит опубликованную ревизию в архив. Если ревизия ещё закреплена за {@code GroupCourse},
     * операция отклоняется: сначала нужно переназначить группы. Архивная ревизия остаётся доступной
     * только для чтения, если закрепление всё же сохранилось.
     */
    @Transactional
    public CourseRevision archiveRevision(CourseRevision revision) {
        CourseRevision loaded = loadRevision(revision.getId());
        assertCanEdit(loaded.getCourse());
        if (loaded.getStatus() != CourseRevisionStatus.PUBLISHED) {
            throw new ConflictException("Архивировать можно только опубликованную редакцию");
        }
        long pinned = pinnedGroupCount(loaded.getId());
        if (pinned > 0) {
            throw new ConflictException("Нельзя архивировать редакцию, пока она закреплена за группами");
        }
        loaded.setStatus(CourseRevisionStatus.ARCHIVED);
        dataManager.save(loaded);
        return reload(loaded.getId());
    }

    public List<EffectiveLesson> resolveEffectiveLessons(GroupCourse groupCourse) {
        if (groupCourse == null) {
            return List.of();
        }
        GroupCourse line = reloadLine(groupCourse);
        CourseRevision pinned = line.getCourseRevision();
        if (pinned != null && pinned.getId() != null) {
            return lessonsFromRevision(pinned.getId());
        }
        Course course = line.getCourse();
        if (course == null || course.getId() == null) {
            return List.of();
        }
        CourseRevision latest = latestPublished(course.getId());
        if (latest != null) {
            return lessonsFromRevision(latest.getId());
        }
        return fallbackFromCourse(course.getId());
    }

    public List<Lesson> resolveEffectiveLessonEntities(GroupCourse groupCourse) {
        return resolveEffectiveLessons(groupCourse).stream().map(EffectiveLesson::lesson).toList();
    }

    /** Актуальный опубликованный состав курса: последняя опубликованная ревизия или живые опубликованные уроки. */
    public List<EffectiveLesson> resolvePublishedLessons(UUID courseId) {
        if (courseId == null) {
            return List.of();
        }
        CourseRevision latest = latestPublished(courseId);
        if (latest != null) {
            return lessonsFromRevision(latest.getId());
        }
        return fallbackFromCourse(courseId);
    }

    @Nullable
    public CourseRevision latestPublished(UUID courseId) {
        if (courseId == null) {
            return null;
        }
        return dataManager.unconstrained().load(CourseRevision.class)
                .query("select r from uic_CourseRevision r where r.course.id = :c and r.status = :st "
                        + "order by r.revisionNumber desc")
                .parameter("c", courseId)
                .parameter("st", CourseRevisionStatus.PUBLISHED.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .maxResults(1)
                .optional()
                .orElse(null);
    }

    public List<CourseRevision> revisionsOf(UUID courseId) {
        return dataManager.load(CourseRevision.class)
                .query("select r from uic_CourseRevision r where r.course.id = :c order by r.revisionNumber desc")
                .parameter("c", courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.INSTANCE_NAME)
                        .add("lessons", FetchPlan.BASE))
                .list();
    }

    public List<CourseRevision> publishedRevisionsOf(UUID courseId) {
        return dataManager.unconstrained().load(CourseRevision.class)
                .query("select r from uic_CourseRevision r where r.course.id = :c and r.status = :st "
                        + "order by r.revisionNumber desc")
                .parameter("c", courseId)
                .parameter("st", CourseRevisionStatus.PUBLISHED.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.INSTANCE_NAME))
                .list();
    }

    public long lessonCount(UUID revisionId) {
        Long count = dataManager.unconstrained().loadValue(
                        "select count(l) from uic_CourseRevisionLesson l where l.courseRevision.id = :r", Long.class)
                .parameter("r", revisionId)
                .one();
        return count == null ? 0 : count;
    }

    public long pinnedGroupCount(UUID revisionId) {
        Long count = dataManager.unconstrained().loadValue(
                        "select count(gc) from uic_GroupCourse gc where gc.courseRevision.id = :r", Long.class)
                .parameter("r", revisionId)
                .one();
        return count == null ? 0 : count;
    }

    public boolean isVersionReadableForStudent(UUID studentId, LessonVersion version) {
        if (studentId == null || version == null || version.getLesson() == null
                || version.getLesson().getCourse() == null) {
            return false;
        }
        UUID courseId = version.getLesson().getCourse().getId();
        List<GroupCourse> lines = dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc, uic_GroupMember m "
                        + "where gc.group = m.group and m.student.id = :s and gc.course.id = :c")
                .parameter("s", studentId)
                .parameter("c", courseId)
                .fetchPlan(this::groupCoursePlan)
                .list();
        for (GroupCourse line : lines) {
            for (EffectiveLesson lesson : resolveEffectiveLessons(line)) {
                if (lesson.lessonVersion() != null && version.getId().equals(lesson.lessonVersion().getId())) {
                    return true;
                }
            }
        }
        Long enrolled = dataManager.unconstrained().loadValue(
                        "select count(e) from uic_SelfEnrollment e where e.student.id = :s and e.course.id = :c",
                        Long.class)
                .parameter("s", studentId)
                .parameter("c", courseId)
                .one();
        if (enrolled != null && enrolled > 0) {
            for (EffectiveLesson lesson : resolvePublishedLessons(courseId)) {
                if (lesson.lessonVersion() != null && version.getId().equals(lesson.lessonVersion().getId())) {
                    return true;
                }
            }
        }
        return false;
    }

    @Nullable
    public EffectiveLesson findEffectiveLesson(GroupCourse line, UUID lessonId) {
        for (EffectiveLesson lesson : resolveEffectiveLessons(line)) {
            if (lesson.lesson().getId().equals(lessonId)) {
                return lesson;
            }
        }
        return null;
    }

    public int effectivePassScore(GroupCourse line, EffectiveLesson lesson) {
        if (line != null && line.getPassScoreOverride() != null) {
            return line.getPassScoreOverride();
        }
        if (lesson != null && lesson.passScoreOverride() != null) {
            return lesson.passScoreOverride();
        }
        LessonVersion version = lesson == null ? null : lesson.lessonVersion();
        if (version != null && version.getDefaultPassScore() != null) {
            return version.getDefaultPassScore();
        }
        return AttemptService.SYSTEM_DEFAULT_PASS_SCORE;
    }

    private List<EffectiveLesson> lessonsFromRevision(UUID revisionId) {
        List<EffectiveLesson> result = new ArrayList<>();
        for (CourseRevisionLesson row : lessonsOf(revisionId)) {
            LessonVersion version = row.getLessonVersion();
            Lesson lesson = version == null ? null : version.getLesson();
            if (lesson == null) {
                continue;
            }
            result.add(new EffectiveLesson(
                    lesson,
                    version,
                    row.getSortOrder() == null ? 0 : row.getSortOrder(),
                    !Boolean.FALSE.equals(row.getRequired()),
                    row.getPassScoreOverride()));
        }
        result.sort(Comparator.comparingInt(EffectiveLesson::sortOrder)
                .thenComparing(item -> item.lesson().getTitle(), Comparator.nullsLast(String::compareTo)));
        return result;
    }

    private List<EffectiveLesson> fallbackFromCourse(UUID courseId) {
        List<EffectiveLesson> result = new ArrayList<>();
        for (Lesson lesson : publishedLessons(courseId)) {
            LessonVersion version = lesson.getPublishedVersion();
            result.add(new EffectiveLesson(
                    lesson,
                    version,
                    lesson.getSortOrder() == null ? 0 : lesson.getSortOrder(),
                    true,
                    null));
        }
        return result;
    }

    private List<Lesson> publishedLessons(UUID courseId) {
        return dataManager.unconstrained().load(Lesson.class)
                .query("select l from uic_Lesson l where l.course.id = :c and l.status = :st "
                        + "order by l.sortOrder, l.createdDate")
                .parameter("c", courseId)
                .parameter("st", LessonStatus.PUBLISHED.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE)
                        .add("course", FetchPlan.INSTANCE_NAME))
                .list();
    }

    private List<CourseRevisionLesson> lessonsOf(UUID revisionId) {
        List<CourseRevisionLesson> rows = dataManager.unconstrained().load(CourseRevisionLesson.class)
                .query("select l from uic_CourseRevisionLesson l where l.courseRevision.id = :r order by l.sortOrder")
                .parameter("r", revisionId)
                .fetchPlan(this::revisionLessonPlan)
                .list();
        rows.sort(Comparator.comparing(CourseRevisionLesson::getSortOrder, Comparator.nullsLast(Integer::compareTo)));
        return rows;
    }

    private CourseRevision newDraft(Course course) {
        CourseRevision draft = dataManager.create(CourseRevision.class);
        draft.setCourse(course);
        draft.setRevisionNumber(nextRevisionNumber(course.getId()));
        draft.setStatus(CourseRevisionStatus.DRAFT);
        return draft;
    }

    private CourseRevisionLesson snapshotLesson(CourseRevision revision, LessonVersion version, int sortOrder,
                                                boolean required, @Nullable Integer passScoreOverride) {
        CourseRevisionLesson row = dataManager.create(CourseRevisionLesson.class);
        row.setCourseRevision(revision);
        row.setLessonVersion(version);
        row.setSortOrder(sortOrder);
        row.setRequired(required);
        row.setPassScoreOverride(passScoreOverride);
        return row;
    }

    private int nextRevisionNumber(UUID courseId) {
        Integer max = dataManager.unconstrained().loadValue(
                        "select max(r.revisionNumber) from uic_CourseRevision r where r.course.id = :c", Integer.class)
                .parameter("c", courseId)
                .optional()
                .orElse(null);
        return max == null ? 1 : max + 1;
    }

    private int nextSortOrder(UUID revisionId) {
        Integer max = dataManager.unconstrained().loadValue(
                        "select max(l.sortOrder) from uic_CourseRevisionLesson l where l.courseRevision.id = :r",
                        Integer.class)
                .parameter("r", revisionId)
                .optional()
                .orElse(null);
        return max == null ? 1 : max + 1;
    }

    private CourseRevision requireDraft(CourseRevision revision) {
        CourseRevision loaded = loadRevision(revision.getId());
        if (loaded.getStatus() != CourseRevisionStatus.DRAFT) {
            throw new ConflictException("Состав редакции можно менять только в черновике");
        }
        return loaded;
    }

    private CourseRevision loadRevision(UUID id) {
        return dataManager.load(CourseRevision.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", fp2 -> fp2.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME)))
                .one();
    }

    private CourseRevision reload(UUID id) {
        return dataManager.load(CourseRevision.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("lessons", this::revisionLessonPlan))
                .one();
    }

    private Course loadCourse(Course course) {
        return dataManager.load(Course.class)
                .id(course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .one();
    }

    private LessonVersion loadVersion(UUID id) {
        return dataManager.load(LessonVersion.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE)))
                .one();
    }

    private GroupCourse reloadLine(GroupCourse groupCourse) {
        if (groupCourse.getId() == null) {
            return groupCourse;
        }
        return dataManager.unconstrained().load(GroupCourse.class)
                .id(groupCourse.getId())
                .fetchPlan(this::groupCoursePlan)
                .optional()
                .orElse(groupCourse);
    }

    private void groupCoursePlan(io.jmix.core.FetchPlanBuilder fp) {
        fp.addFetchPlan(FetchPlan.BASE)
                .add("course", FetchPlan.BASE)
                .add("group", FetchPlan.BASE)
                .add("courseRevision", FetchPlan.BASE);
    }

    private void revisionLessonPlan(io.jmix.core.FetchPlanBuilder fp) {
        fp.addFetchPlan(FetchPlan.BASE)
                .add("courseRevision", FetchPlan.BASE)
                .add("lessonVersion", vp -> vp.addFetchPlan(FetchPlan.BASE)
                        .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE)
                                .add("course", FetchPlan.INSTANCE_NAME)
                                .add("publishedVersion", FetchPlan.BASE)));
    }

    private void assertCanEdit(Course course) {
        if (course != null && course.getId() != null) {
            Course stored = dataManager.unconstrained().load(Course.class)
                    .id(course.getId())
                    .fetchPlan(FetchPlan.BASE)
                    .optional()
                    .orElse(course);
            if (stored.getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
                throw new ConflictException(CourseLifecycleService.ARCHIVED_READ_ONLY);
            }
        }
        if (access.isAdmin() || "system".equals(access.username()) || courseAccess.canEdit(course)
                || fourEyes.canApproveAsOtherReviewer()) {
            return;
        }
        throw new AccessException("Недостаточно прав для изменения редакции курса");
    }

    private void assertCanPublish(CourseRevision revision) {
        assertCanPublish(revision, true);
    }

    private void assertCanPublish(CourseRevision revision, boolean enforceFourEyes) {
        Course course = revision.getCourse();
        if (course != null && course.getId() != null) {
            Course stored = dataManager.unconstrained().load(Course.class)
                    .id(course.getId())
                    .fetchPlan(FetchPlan.BASE)
                    .optional()
                    .orElse(course);
            if (stored.getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
                throw new ConflictException(CourseLifecycleService.ARCHIVED_READ_ONLY);
            }
        }
        if (enforceFourEyes && fourEyes.required() && fourEyes.isRevisionAuthor(revision)) {
            throw new AccessException(FourEyesReview.BLOCKED);
        }
        if (access.isAdmin() || "system".equals(access.username()) || courseAccess.canEdit(course)
                || fourEyes.canApproveAsOtherReviewer()) {
            return;
        }
        throw new AccessException("Недостаточно прав для публикации редакции курса");
    }

    public record EffectiveLesson(Lesson lesson, @Nullable LessonVersion lessonVersion, int sortOrder,
                                  boolean required, @Nullable Integer passScoreOverride) {
    }
}
