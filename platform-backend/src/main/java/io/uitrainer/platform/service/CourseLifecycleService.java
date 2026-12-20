package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Жизненный цикл курса: черновик → опубликован → архив.
 * Публикация курса снимает редакцию из текущих опубликованных уроков, если состав изменился.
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
    private final CurrentUserAccess access;

    public CourseLifecycleService(DataManager dataManager, CourseAccessService courseAccess,
                                  CourseRevisionService courseRevisions, CurrentUserAccess access) {
        this.dataManager = dataManager;
        this.courseAccess = courseAccess;
        this.courseRevisions = courseRevisions;
        this.access = access;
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

    @Transactional
    public Course publish(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.DRAFT) {
            throw new ConflictException("Опубликовать можно только курс в статусе «Черновик»");
        }
        requirePublishedLesson(loaded);
        snapshotIfNeeded(loaded);
        loaded.setStatus(CourseStatus.PUBLISHED);
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course publishUpdate(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.PUBLISHED) {
            throw new ConflictException("Обновление можно опубликовать только у опубликованного курса");
        }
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
        return saveLifecycle(loaded);
    }

    @Transactional
    public Course archive(Course course) {
        Course loaded = requireEditable(course);
        if (loaded.getStatus() != CourseStatus.DRAFT && loaded.getStatus() != CourseStatus.PUBLISHED) {
            throw new ConflictException("В архив можно перевести черновик или опубликованный курс");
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

    private void snapshotIfNeeded(Course course) {
        if (!hasUnpublishedLessonChanges(course) && courseRevisions.latestPublished(course.getId()) != null) {
            return;
        }
        CourseRevision draft = courseRevisions.createDraftFromCourse(course);
        courseRevisions.publishRevision(draft, null);
    }

    private void requirePublishedLesson(Course course) {
        if (publishedLessonSnaps(course.getId()).isEmpty()) {
            throw new ValidationException(PUBLISH_NEEDS_LESSON);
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

    private Course saveLifecycle(Course course) {
        LIFECYCLE_SAVE.set(Boolean.TRUE);
        try {
            dataManager.save(course);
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
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(course);
    }

    private Course reload(UUID id) {
        return dataManager.load(Course.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .one();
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
