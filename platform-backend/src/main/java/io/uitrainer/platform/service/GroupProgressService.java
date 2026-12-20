package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.jmix.core.entity.KeyValueEntity;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupCourseProgress;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class GroupProgressService {

    private final DataManager dataManager;
    private final TimeSource timeSource;
    private final CourseRevisionService courseRevisions;
    private final LessonCompletionLookup completions;
    private final SelfEnrollmentService selfEnrollments;

    public GroupProgressService(DataManager dataManager, TimeSource timeSource,
                                CourseRevisionService courseRevisions, LessonCompletionLookup completions,
                                SelfEnrollmentService selfEnrollments) {
        this.dataManager = dataManager;
        this.timeSource = timeSource;
        this.courseRevisions = courseRevisions;
        this.completions = completions;
        this.selfEnrollments = selfEnrollments;
    }

    @Transactional
    public void recalculateForStudentAndCourse(User student, Course course) {
        List<StudyGroup> groups = dataManager.unconstrained().load(StudyGroup.class)
                .query("select distinct g from uic_StudyGroup g, uic_GroupMember m, uic_GroupCourse gc "
                        + "where m.group = g and gc.group = g and m.student = :s and gc.course = :c")
                .parameter("s", student)
                .parameter("c", course)
                .fetchPlan(FetchPlan.BASE)
                .list();
        for (StudyGroup group : groups) {
            recalculate(group, student, course);
        }
    }

    @Transactional
    public void recalculateStudentInGroup(StudyGroup group, User student) {
        List<GroupCourse> ordered = orderedCourses(group);
        Map<UUID, GroupCourseProgress> stored = progressByCourse(group.getId(), student.getId());
        SaveContext save = new SaveContext();
        boolean dirty = false;
        for (GroupCourse gc : ordered) {
            Course course = gc.getCourse();
            GroupCourseProgress progress = stored.get(course.getId());
            boolean created = progress == null;
            if (created) {
                progress = newProgress(group, student, course);
            }
            if (!created && progress.getStatus() == CourseProgressStatus.COMPLETED) {
                continue;
            }
            CourseProgressStatus oldStatus = progress.getStatus();
            OffsetDateTime oldCompletedAt = progress.getCompletedAt();
            Integer oldCount = progress.getPublishedLessonCountAtCompletion();
            List<CourseRevisionService.EffectiveLesson> lessons = effectiveLessons(gc);
            long published = lessons.size();
            long completed = completedLessonCount(student.getId(), lessons);
            applyStatus(progress,
                    published,
                    completed,
                    startedLesson(student.getId(), lessonIds(lessons)) || completed > 0,
                    gc.getDueDate());
            if (created
                    || oldStatus != progress.getStatus()
                    || !Objects.equals(oldCompletedAt, progress.getCompletedAt())
                    || !Objects.equals(oldCount, progress.getPublishedLessonCountAtCompletion())) {
                save.saving(progress);
                dirty = true;
            }
        }
        if (dirty) {
            dataManager.unconstrained().save(save);
        }
    }

    @Transactional
    public GroupCourseProgress recalculate(StudyGroup group, User student, Course course) {
        GroupCourseProgress progress = loadOrCreate(group, student, course);
        if (progress.getStatus() == CourseProgressStatus.COMPLETED) {
            return progress;
        }
        GroupCourse line = groupCourse(group, course);
        List<CourseRevisionService.EffectiveLesson> lessons = line == null ? List.of() : effectiveLessons(line);
        long published = lessons.size();
        long completed = completedLessonCount(student.getId(), lessons);
        boolean started = completed > 0 || startedLesson(student.getId(), lessonIds(lessons));
        applyStatus(progress, published, completed, started, dueDate(group, course));
        return dataManager.unconstrained().save(progress);
    }

    /**
     * Пересчёт после смены ревизии: ранее пройденный курс может снова стать незавершённым,
     * если обновлённые уроки нужно пересдать или в ревизию добавлены новые.
     */
    @Transactional
    public GroupCourseProgress recalculateAfterRevisionChange(StudyGroup group, User student, Course course) {
        GroupCourseProgress progress = loadOrCreate(group, student, course);
        GroupCourse line = groupCourse(group, course);
        List<CourseRevisionService.EffectiveLesson> lessons = line == null ? List.of() : effectiveLessons(line);
        long published = lessons.size();
        long completed = completedLessonCount(student.getId(), lessons);
        boolean started = completed > 0 || startedLesson(student.getId(), lessonIds(lessons));
        applyStatus(progress, published, completed, started, dueDate(group, course));
        return dataManager.unconstrained().save(progress);
    }

    public boolean isCourseAccessible(StudyGroup group, User student, Course course) {
        return snapshot(group, student).accessible().stream()
                .anyMatch(gc -> gc.getCourse().getId().equals(course.getId()));
    }

    public List<GroupCourse> accessibleCourses(StudyGroup group, User student) {
        return snapshot(group, student).accessible();
    }

    public CourseProgressStatus status(StudyGroup group, User student, Course course) {
        return snapshot(group, student).status(course.getId());
    }

    public boolean canStudentOpenLesson(User student, Lesson lesson) {
        if (student == null || lesson == null || lesson.getCourse() == null) {
            return false;
        }
        Course course = lesson.getCourse();
        List<StudyGroup> groups = dataManager.unconstrained().load(StudyGroup.class)
                .query("select distinct g from uic_StudyGroup g, uic_GroupMember m, uic_GroupCourse gc "
                        + "where m.group = g and gc.group = g and m.student.id = :s and gc.course.id = :c and g.status = :st")
                .parameter("s", student.getId())
                .parameter("c", course.getId())
                .parameter("st", GroupStatus.ACTIVE.getId())
                .fetchPlan(FetchPlan.BASE)
                .list();
        for (StudyGroup group : groups) {
            if (!isCourseAccessible(group, student, course)) {
                continue;
            }
            GroupCourse line = groupCourse(group, course);
            if (line != null && courseRevisions.findEffectiveLesson(line, lesson.getId()) != null) {
                return true;
            }
        }
        return selfEnrollments.canOpenLesson(student, lesson);
    }

    public GroupSnapshot snapshot(StudyGroup group, User student) {
        StudyGroup loaded = dataManager.unconstrained().load(StudyGroup.class)
                .id(group.getId())
                .fetchPlan(FetchPlan.BASE)
                .one();
        boolean member = isMember(loaded, student);
        List<GroupCourse> ordered = orderedCourses(loaded);
        Map<UUID, Long> published = new HashMap<>();
        Map<UUID, CourseProgressStatus> stored = storedStatuses(loaded.getId(), student.getId());
        Map<UUID, CourseProgressStatus> statuses = new HashMap<>();
        for (GroupCourse gc : ordered) {
            UUID courseId = gc.getCourse().getId();
            List<CourseRevisionService.EffectiveLesson> lessons = effectiveLessons(gc);
            long publishedCount = lessons.size();
            long completedCount = completedLessonCount(student.getId(), lessons);
            published.put(courseId, publishedCount);
            statuses.put(courseId, resolveStatus(stored.get(courseId),
                    publishedCount,
                    completedCount,
                    startedLesson(student.getId(), lessonIds(lessons)),
                    gc.getDueDate()));
        }
        return new GroupSnapshot(loaded, member, ordered, published, statuses);
    }

    public GroupSummary summarizeStudent(StudyGroup group, User student) {
        GroupSnapshot snap = snapshot(group, student);
        long total = 0;
        long completed = 0;
        for (GroupCourse gc : snap.ordered()) {
            if (snap.published(gc.getCourse().getId()) == 0) {
                continue;
            }
            total++;
            if (snap.status(gc.getCourse().getId()) == CourseProgressStatus.COMPLETED) {
                completed++;
            }
        }
        return new GroupSummary(snap.group(), 1, completed, total);
    }

    public GroupSummary summarize(StudyGroup group) {
        return summarize(List.of(group)).get(group.getId());
    }

    public Map<UUID, GroupSummary> summarize(Collection<StudyGroup> groups) {
        Map<UUID, GroupSummary> result = new java.util.LinkedHashMap<>();
        if (groups == null || groups.isEmpty()) {
            return result;
        }
        List<StudyGroup> list = groups.stream().filter(g -> g.getId() != null).toList();
        if (list.isEmpty()) {
            return result;
        }
        List<UUID> gids = list.stream().map(StudyGroup::getId).toList();
        Map<UUID, Long> memberCounts = new HashMap<>();
        for (KeyValueEntity row : dataManager.unconstrained().loadValues(
                        "select m.group.id, count(m) from uic_GroupMember m where m.group.id in :ids group by m.group.id")
                .properties("groupId", "cnt")
                .parameter("ids", gids)
                .list()) {
            memberCounts.put(row.getValue("groupId"), ((Number) row.getValue("cnt")).longValue());
        }
        Map<UUID, List<GroupCourse>> coursesByGroup = new HashMap<>();
        List<GroupCourse> lines = dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id in :ids")
                .parameter("ids", gids)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", FetchPlan.BASE)
                        .add("courseRevision", FetchPlan.BASE))
                .list();
        for (GroupCourse line : lines) {
            coursesByGroup.computeIfAbsent(line.getGroup().getId(), k -> new ArrayList<>()).add(line);
        }
        Map<String, Long> completedByGroupCourse = new HashMap<>();
        if (!gids.isEmpty()) {
            for (KeyValueEntity row : dataManager.unconstrained().loadValues(
                            "select p.group.id, p.course.id, count(p) from uic_GroupCourseProgress p "
                                    + "where p.group.id in :gids and p.status = :st "
                                    + "and p.student.id in (select m.student.id from uic_GroupMember m where m.group.id = p.group.id) "
                                    + "group by p.group.id, p.course.id")
                    .properties("groupId", "courseId", "cnt")
                    .parameter("gids", gids)
                    .parameter("st", CourseProgressStatus.COMPLETED.getId())
                    .list()) {
                completedByGroupCourse.put(row.getValue("groupId") + ":" + row.getValue("courseId"),
                        ((Number) row.getValue("cnt")).longValue());
            }
        }
        for (StudyGroup group : list) {
            List<GroupCourse> groupLines = coursesByGroup.getOrDefault(group.getId(), List.of());
            List<GroupCourse> contentLines = groupLines.stream()
                    .filter(line -> !effectiveLessons(line).isEmpty())
                    .toList();
            long members = memberCounts.getOrDefault(group.getId(), 0L);
            long totalPairs = members * contentLines.size();
            long completedPairs = 0;
            for (GroupCourse line : contentLines) {
                completedPairs += completedByGroupCourse.getOrDefault(
                        group.getId() + ":" + line.getCourse().getId(), 0L);
            }
            completedPairs = Math.min(completedPairs, totalPairs);
            result.put(group.getId(), new GroupSummary(group, members, completedPairs, totalPairs));
        }
        return result;
    }

    public List<GroupCourse> orderedCourses(StudyGroup group) {
        List<GroupCourse> courses = dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g order by gc.sortOrder, gc.course.title")
                .parameter("g", group.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", FetchPlan.BASE)
                        .add("courseRevision", FetchPlan.BASE))
                .list();
        courses.sort(Comparator.comparing(GroupCourse::getSortOrder, Comparator.nullsLast(Integer::compareTo)));
        return courses;
    }

    @Transactional
    public void normalizeCourseOrder(UUID groupId) {
        if (groupId == null) {
            return;
        }
        StudyGroup group = dataManager.unconstrained().load(StudyGroup.class).id(groupId).one();
        List<GroupCourse> ordered = orderedCourses(group);
        SortOrders.normalize(ordered, GroupCourse::setSortOrder);
        if (!ordered.isEmpty()) {
            dataManager.unconstrained().save(new SaveContext().saving(ordered.toArray()));
        }
    }

    public int nextSortOrder(StudyGroup group) {
        int max = 0;
        if (group.getId() != null) {
            Integer stored = dataManager.unconstrained().loadValue(
                            "select max(gc.sortOrder) from uic_GroupCourse gc where gc.group.id = :g", Integer.class)
                    .parameter("g", group.getId())
                    .optional()
                    .orElse(null);
            if (stored != null) {
                max = stored;
            }
        }
        if (group.getCourses() != null) {
            for (GroupCourse gc : group.getCourses()) {
                if (gc.getSortOrder() != null) {
                    max = Math.max(max, gc.getSortOrder());
                }
            }
        }
        return max + 1;
    }

    @Transactional
    public void deleteProgressForMember(UUID groupId, UUID studentId) {
        List<GroupCourseProgress> rows = dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s")
                .parameter("g", groupId)
                .parameter("s", studentId)
                .list();
        if (!rows.isEmpty()) {
            dataManager.unconstrained().remove(rows.toArray());
        }
    }

    @Transactional
    public void deleteProgressForCourse(UUID groupId, UUID courseId) {
        List<GroupCourseProgress> rows = dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.course.id = :c")
                .parameter("g", groupId)
                .parameter("c", courseId)
                .list();
        if (!rows.isEmpty()) {
            dataManager.unconstrained().remove(rows.toArray());
        }
    }

    private CourseProgressStatus resolveStatus(CourseProgressStatus stored, long published, long completed,
                                               boolean started, LocalDate dueDate) {
        if (stored == CourseProgressStatus.COMPLETED) {
            return CourseProgressStatus.COMPLETED;
        }
        if (published > 0 && completed >= published) {
            return CourseProgressStatus.COMPLETED;
        }
        if (isOverdue(dueDate)) {
            return CourseProgressStatus.OVERDUE;
        }
        if (started || completed > 0) {
            return CourseProgressStatus.STARTED;
        }
        return CourseProgressStatus.NOT_STARTED;
    }

    private void applyStatus(GroupCourseProgress progress, long published, long completed, boolean started,
                             LocalDate dueDate) {
        if (published > 0 && completed >= published) {
            progress.setStatus(CourseProgressStatus.COMPLETED);
            progress.setCompletedAt(now());
            progress.setPublishedLessonCountAtCompletion((int) published);
        } else if (isOverdue(dueDate)) {
            progress.setStatus(CourseProgressStatus.OVERDUE);
            progress.setCompletedAt(null);
        } else if (started) {
            progress.setStatus(CourseProgressStatus.STARTED);
            progress.setCompletedAt(null);
        } else {
            progress.setStatus(CourseProgressStatus.NOT_STARTED);
            progress.setCompletedAt(null);
        }
    }

    private boolean isOverdue(LocalDate dueDate) {
        return dueDate != null && today().isAfter(dueDate);
    }

    private LocalDate today() {
        return timeSource.now().toInstant().atZone(ZoneId.systemDefault()).toLocalDate();
    }

    private LocalDate dueDate(StudyGroup group, Course course) {
        return dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", group.getId())
                .parameter("c", course.getId())
                .optional()
                .map(GroupCourse::getDueDate)
                .orElse(null);
    }

    private GroupCourseProgress loadOrCreate(StudyGroup group, User student, Course course) {
        GroupCourseProgress existing = findProgress(group, student, course);
        if (existing != null) {
            return existing;
        }
        return newProgress(group, student, course);
    }

    private GroupCourseProgress newProgress(StudyGroup group, User student, Course course) {
        GroupCourseProgress created = dataManager.unconstrained().create(GroupCourseProgress.class);
        created.setGroup(group);
        created.setStudent(student);
        created.setCourse(course);
        created.setStatus(CourseProgressStatus.NOT_STARTED);
        return created;
    }

    private Map<UUID, GroupCourseProgress> progressByCourse(UUID groupId, UUID studentId) {
        Map<UUID, GroupCourseProgress> result = new HashMap<>();
        List<GroupCourseProgress> rows = dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s")
                .parameter("g", groupId)
                .parameter("s", studentId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.INSTANCE_NAME)
                        .add("group", FetchPlan.INSTANCE_NAME)
                        .add("student", FetchPlan.INSTANCE_NAME))
                .list();
        for (GroupCourseProgress row : rows) {
            result.put(row.getCourse().getId(), row);
        }
        return result;
    }

    private GroupCourseProgress findProgress(StudyGroup group, User student, Course course) {
        return dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s and p.course.id = :c")
                .parameter("g", group.getId())
                .parameter("s", student.getId())
                .parameter("c", course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("group", FetchPlan.INSTANCE_NAME)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("course", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
    }

    private boolean isMember(StudyGroup group, User student) {
        Long count = dataManager.unconstrained().loadValue(
                        "select count(m) from uic_GroupMember m where m.group.id = :g and m.student.id = :s",
                        Long.class)
                .parameter("g", group.getId())
                .parameter("s", student.getId())
                .one();
        return count != null && count > 0;
    }

    private List<CourseRevisionService.EffectiveLesson> effectiveLessons(GroupCourse line) {
        return courseRevisions.resolveEffectiveLessons(line);
    }

    private List<UUID> lessonIds(List<CourseRevisionService.EffectiveLesson> lessons) {
        return lessons.stream().map(item -> item.lesson().getId()).toList();
    }

    private long completedLessonCount(UUID studentId, List<CourseRevisionService.EffectiveLesson> lessons) {
        if (lessons.isEmpty()) {
            return 0L;
        }
        List<UUID> ids = lessonIds(lessons);
        Map<String, io.uitrainer.platform.entity.LessonCompletion> completionRows =
                completions.completions(List.of(studentId), ids);
        Map<String, io.uitrainer.platform.entity.LessonAttempt> legacyRows =
                completions.legacyAttempts(List.of(studentId), ids);
        long completed = 0;
        for (CourseRevisionService.EffectiveLesson lesson : lessons) {
            UUID versionId = lesson.lessonVersion() == null ? null : lesson.lessonVersion().getId();
            String key = LessonCompletionLookup.key(studentId, lesson.lesson().getId());
            if (completions.completed(completionRows.get(key), legacyRows.get(key), versionId)) {
                completed++;
            }
        }
        return completed;
    }

    private boolean startedLesson(UUID studentId, List<UUID> lessonIds) {
        if (lessonIds.isEmpty()) {
            return false;
        }
        Long count = dataManager.unconstrained().loadValue(
                        "select count(a) from uic_LessonAttempt a where a.student.id = :s and a.lesson.id in :ids",
                        Long.class)
                .parameter("s", studentId)
                .parameter("ids", lessonIds)
                .one();
        return count != null && count > 0;
    }

    @Nullable
    private GroupCourse groupCourse(StudyGroup group, Course course) {
        return dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", group.getId())
                .parameter("c", course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", FetchPlan.BASE)
                        .add("courseRevision", FetchPlan.BASE))
                .optional()
                .orElse(null);
    }

    private Map<UUID, CourseProgressStatus> storedStatuses(UUID groupId, UUID studentId) {
        Map<UUID, CourseProgressStatus> result = new HashMap<>();
        List<GroupCourseProgress> rows = dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s")
                .parameter("g", groupId)
                .parameter("s", studentId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.INSTANCE_NAME))
                .list();
        for (GroupCourseProgress row : rows) {
            result.put(row.getCourse().getId(), row.getStatus());
        }
        return result;
    }

    private OffsetDateTime now() {
        return timeSource.now().toOffsetDateTime();
    }

    public record GroupSummary(StudyGroup group, long members, long completedPairs, long totalPairs) {
        public String progressLabel() {
            if (totalPairs == 0) {
                return "нет курсов";
            }
            return completedPairs + " / " + totalPairs + " пройдено";
        }
    }

    public record GroupSnapshot(StudyGroup group, boolean member, List<GroupCourse> ordered,
                               Map<UUID, Long> published, Map<UUID, CourseProgressStatus> statuses) {
        public long published(UUID courseId) {
            return published.getOrDefault(courseId, 0L);
        }

        public CourseProgressStatus status(UUID courseId) {
            return statuses.getOrDefault(courseId, CourseProgressStatus.NOT_STARTED);
        }

        public List<GroupCourse> accessible() {
            if (!member || group.getStatus() != GroupStatus.ACTIVE) {
                return List.of();
            }
            List<GroupCourse> result = new ArrayList<>();
            boolean sequential = group.getAccessMode() == GroupAccessMode.SEQUENTIAL;
            boolean blocked = false;
            for (GroupCourse gc : ordered) {
                UUID courseId = gc.getCourse().getId();
                if (published(courseId) == 0) {
                    continue;
                }
                if (sequential && blocked) {
                    continue;
                }
                result.add(gc);
                if (sequential && status(courseId) != CourseProgressStatus.COMPLETED) {
                    blocked = true;
                }
            }
            return result;
        }
    }

    public StudyGroup loadGroup(UUID id) {
        return dataManager.load(StudyGroup.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("owner", FetchPlan.INSTANCE_NAME)
                        .add("courses", fp2 -> fp2.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                        .add("members", fp2 -> fp2.addFetchPlan(FetchPlan.BASE).add("student", FetchPlan.INSTANCE_NAME)))
                .one();
    }
}
