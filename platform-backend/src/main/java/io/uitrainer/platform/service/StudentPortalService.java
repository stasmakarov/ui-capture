package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileStorageLocator;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class StudentPortalService {

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final GroupProgressService groupProgress;
    private final LessonProgressService lessonProgress;
    private final FileStorageLocator fileStorageLocator;
    private final AssetSignatureService signatures;
    private final CourseRevisionService courseRevisions;
    private final LessonCompletionLookup completions;
    private final SelfEnrollmentService selfEnrollments;
    private final CourseMaterialService courseMaterials;
    private final CourseMaterialAccess materialAccess;

    public StudentPortalService(DataManager dataManager, CurrentUserAccess access,
                                GroupProgressService groupProgress, LessonProgressService lessonProgress,
                                FileStorageLocator fileStorageLocator, AssetSignatureService signatures,
                                CourseRevisionService courseRevisions, LessonCompletionLookup completions,
                                SelfEnrollmentService selfEnrollments, CourseMaterialService courseMaterials,
                                CourseMaterialAccess materialAccess) {
        this.dataManager = dataManager;
        this.access = access;
        this.groupProgress = groupProgress;
        this.lessonProgress = lessonProgress;
        this.fileStorageLocator = fileStorageLocator;
        this.signatures = signatures;
        this.courseRevisions = courseRevisions;
        this.completions = completions;
        this.selfEnrollments = selfEnrollments;
        this.courseMaterials = courseMaterials;
        this.materialAccess = materialAccess;
    }

    public User currentUser() {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .one();
    }

    public Map<String, Object> me() {
        User user = currentUser();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", user.getId());
        out.put("username", user.getUsername());
        out.put("fullName", fullName(user));
        out.put("email", user.getEmail());
        out.put("roles", roles());
        return out;
    }

    public List<Map<String, Object>> myCourses() {
        User student = currentUser();
        List<Map<String, Object>> result = new ArrayList<>();
        for (StudyGroup group : activeGroups(student)) {
            GroupProgressService.GroupSnapshot snap = groupProgress.snapshot(group, student);
            List<GroupCourse> accessible = snap.accessible();
            for (GroupCourse line : snap.ordered()) {
                Course course = line.getCourse();
                long total = snap.published(course.getId());
                if (total == 0) {
                    continue;
                }
                boolean open = accessible.stream().anyMatch(gc -> gc.getCourse().getId().equals(course.getId()));
                long completed = completedLessons(student.getId(), line);
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("groupId", group.getId());
                row.put("groupName", group.getName());
                row.put("courseId", course.getId());
                row.put("title", course.getTitle());
                row.put("description", course.getDescription());
                row.put("sortOrder", line.getSortOrder());
                row.put("accessible", open);
                row.put("status", apiStatus(snap.status(course.getId())));
                row.put("dueDate", line.getDueDate() == null ? null : line.getDueDate().toString());
                row.put("availableFrom", stringify(line.getAvailableFrom()));
                row.put("completedLessons", completed);
                row.put("totalLessons", total);
                result.add(row);
            }
        }
        for (SelfEnrollment enrollment : selfEnrollments.enrollmentsOf(student)) {
            Course course = enrollment.getCourse();
            if (course == null || !selfEnrollments.canAccessOpenCourse(student, course)) {
                continue;
            }
            List<CourseRevisionService.EffectiveLesson> lessons = courseRevisions.resolvePublishedLessons(course.getId());
            if (lessons.isEmpty()) {
                continue;
            }
            long completed = completedPublishedLessons(student.getId(), lessons);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("groupId", null);
            row.put("groupName", "Самозапись");
            row.put("selfEnrolled", true);
            row.put("courseId", course.getId());
            row.put("title", course.getTitle());
            row.put("description", course.getDescription());
            row.put("sortOrder", null);
            row.put("accessible", true);
            row.put("status", selfEnrolledStatus(completed, lessons.size()));
            row.put("dueDate", null);
            row.put("availableFrom", null);
            row.put("completedLessons", completed);
            row.put("totalLessons", (long) lessons.size());
            result.add(row);
        }
        return result;
    }

    public Map<String, Object> myCourse(UUID courseId, UUID groupId) {
        if (courseId == null) {
            throw new ValidationException("Нужен courseId");
        }
        if (groupId == null) {
            return mySelfEnrolledCourse(courseId);
        }
        User student = currentUser();
        StudyGroup group = loadActiveMembership(student, groupId);
        Course course = dataManager.unconstrained().load(Course.class).id(courseId).optional()
                .orElseThrow(() -> new AccessException("Курс не назначен"));
        GroupCourse line = dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", groupId)
                .parameter("c", courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", FetchPlan.BASE)
                        .add("courseRevision", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Курс не назначен"));
        if (!groupProgress.isCourseAccessible(group, student, course)) {
            throw new AccessException("Курс пока закрыт");
        }
        List<CourseRevisionService.EffectiveLesson> lessons = courseRevisions.resolveEffectiveLessons(line);
        List<Map<String, Object>> lessonRows = new ArrayList<>();
        for (CourseRevisionService.EffectiveLesson lesson : lessons) {
            lessonRows.add(lessonRow(student, lesson, line));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("groupId", group.getId());
        out.put("groupName", group.getName());
        out.put("courseId", course.getId());
        out.put("title", course.getTitle());
        out.put("description", course.getDescription());
        out.put("sortOrder", line.getSortOrder());
        out.put("accessible", true);
        out.put("status", apiStatus(groupProgress.status(group, student, course)));
        out.put("dueDate", line.getDueDate() == null ? null : line.getDueDate().toString());
        out.put("availableFrom", stringify(line.getAvailableFrom()));
        out.put("completedLessons", completedLessons(student.getId(), line));
        out.put("totalLessons", lessons.size());
        if (line.getCourseRevision() != null) {
            out.put("courseRevisionId", line.getCourseRevision().getId());
            out.put("courseRevisionNumber", line.getCourseRevision().getRevisionNumber());
        }
        out.put("lessons", lessonRows);
        out.put("selfEnrolled", false);
        out.put("materials", materialsOf(course));
        return out;
    }

    private Map<String, Object> mySelfEnrolledCourse(UUID courseId) {
        User student = currentUser();
        Course course = dataManager.unconstrained().load(Course.class).id(courseId).optional()
                .orElseThrow(() -> new AccessException("Курс не назначен"));
        if (!selfEnrollments.canAccessOpenCourse(student, course)) {
            throw new AccessException("Курс не назначен");
        }
        List<CourseRevisionService.EffectiveLesson> lessons = courseRevisions.resolvePublishedLessons(course.getId());
        List<Map<String, Object>> lessonRows = new ArrayList<>();
        for (CourseRevisionService.EffectiveLesson lesson : lessons) {
            lessonRows.add(selfEnrolledLessonRow(student, lesson));
        }
        long completed = completedPublishedLessons(student.getId(), lessons);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("groupId", null);
        out.put("groupName", "Самозапись");
        out.put("selfEnrolled", true);
        out.put("courseId", course.getId());
        out.put("title", course.getTitle());
        out.put("description", course.getDescription());
        out.put("sortOrder", null);
        out.put("accessible", true);
        out.put("status", selfEnrolledStatus(completed, lessons.size()));
        out.put("dueDate", null);
        out.put("availableFrom", null);
        out.put("completedLessons", completed);
        out.put("totalLessons", lessons.size());
        var latest = courseRevisions.latestPublished(course.getId());
        if (latest != null) {
            out.put("courseRevisionId", latest.getId());
            out.put("courseRevisionNumber", latest.getRevisionNumber());
        }
        out.put("lessons", lessonRows);
        out.put("materials", materialsOf(course));
        return out;
    }

    public LessonVersion requireReadableVersion(UUID versionId) {
        LessonVersion version = loadVersion(versionId);
        assertCanReadVersion(currentUser(), version);
        return version;
    }

    public AssetSignatureService.SignedAsset issueAssetToken(UUID versionId) {
        LessonVersion version = requireReadableVersion(versionId);
        return signatures.issue(version.getId(), currentUser().getId());
    }

    public LessonAsset loadAsset(UUID versionId, String path) {
        String normalized = signatures.normalizePath(path);
        signatures.rejectTraversal(path.startsWith("/") ? path.substring(1) : path);
        return dataManager.unconstrained().load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v and a.path = :p")
                .parameter("v", versionId)
                .parameter("p", normalized)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("lessonVersion", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
    }

    public InputStream openAsset(LessonAsset asset) {
        return fileStorageLocator.getDefault().openStream(asset.getFile());
    }

    public String contentType(LessonAsset asset) {
        if (asset.getMime() != null && !asset.getMime().isBlank()) {
            return asset.getMime();
        }
        return LessonAssetMime.of(asset.getPath());
    }

    public void assertSignedAccess(UUID versionId, UUID userId, long exp, String sig) {
        signatures.verify(versionId, userId, exp, sig);
        User user = dataManager.unconstrained().load(User.class).id(userId).optional()
                .orElseThrow(() -> new AccessException("Подпись файла недействительна"));
        LessonVersion version = loadVersion(versionId);
        assertCanReadVersion(user, version);
    }

    public Map<String, Object> progress() {
        User student = currentUser();
        List<Map<String, Object>> courses = myCourses();
        int completedCourses = 0;
        int overdueCourses = 0;
        int inProgressCourses = 0;
        long completedLessons = 0;
        for (Map<String, Object> course : courses) {
            String status = String.valueOf(course.get("status"));
            if ("COMPLETED".equals(status)) {
                completedCourses++;
            } else if ("OVERDUE".equals(status)) {
                overdueCourses++;
            } else if ("IN_PROGRESS".equals(status)) {
                inProgressCourses++;
            }
            completedLessons += ((Number) course.get("completedLessons")).longValue();
        }
        Long totalAttempts = dataManager.unconstrained().loadValue(
                        "select count(a) from uic_Attempt a where a.student.id = :s", Long.class)
                .parameter("s", student.getId())
                .one();
        List<Attempt> recent = dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id = :s order by a.startedAt desc")
                .parameter("s", student.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lesson", FetchPlan.INSTANCE_NAME)
                        .add("lessonVersion", FetchPlan.INSTANCE_NAME)
                        .add("group", FetchPlan.INSTANCE_NAME))
                .maxResults(10)
                .list();
        List<Map<String, Object>> recentRows = new ArrayList<>();
        for (Attempt attempt : recent) {
            recentRows.add(attemptSummary(attempt));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("totalCourses", courses.size());
        out.put("completedCourses", completedCourses);
        out.put("overdueCourses", overdueCourses);
        out.put("inProgressCourses", inProgressCourses);
        out.put("completedLessons", completedLessons);
        out.put("totalAttempts", totalAttempts == null ? 0 : totalAttempts);
        out.put("recentAttempts", recentRows);
        return out;
    }

    public Map<String, Object> attemptSummary(Attempt attempt) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("attemptId", attempt.getId());
        out.put("id", attempt.getId());
        out.put("lessonId", attempt.getLesson() == null ? null : attempt.getLesson().getId());
        out.put("lessonVersionId", attempt.getLessonVersion() == null ? null : attempt.getLessonVersion().getId());
        out.put("groupId", attempt.getGroup() == null ? null : attempt.getGroup().getId());
        out.put("status", attempt.getStatus() == null ? null : attempt.getStatus().getId());
        out.put("mode", attempt.getMode() == null ? null : attempt.getMode().getId());
        out.put("renderMode", attempt.getRenderMode() == null ? null : attempt.getRenderMode().getId());
        out.put("score", attempt.getScore());
        out.put("passScoreApplied", attempt.getPassScoreApplied());
        out.put("passed", attempt.getPassed());
        out.put("mistakes", attempt.getMistakes());
        out.put("firstTryCorrect", attempt.getFirstTryCorrect());
        out.put("stepCount", attempt.getStepCount());
        out.put("clientId", attempt.getClientId());
        out.put("startedAt", stringify(attempt.getStartedAt()));
        out.put("finishedAt", stringify(attempt.getFinishedAt()));
        out.put("durationMs", attempt.getDurationMs());
        return out;
    }

    public Map<String, Object> finishSummary(Attempt attempt) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("attemptId", attempt.getId());
        out.put("status", attempt.getStatus() == null ? null : attempt.getStatus().getId());
        out.put("mode", attempt.getMode() == null ? null : attempt.getMode().getId());
        out.put("score", attempt.getScore());
        out.put("passScoreApplied", attempt.getPassScoreApplied());
        out.put("passed", attempt.getPassed());
        out.put("mistakes", attempt.getMistakes());
        out.put("firstTryCorrect", attempt.getFirstTryCorrect());
        out.put("stepCount", attempt.getStepCount());
        out.put("finishedAt", stringify(attempt.getFinishedAt()));
        return out;
    }

    public boolean canReadVersionAsCurrentUser(UUID versionId) {
        try {
            assertCanReadVersion(currentUser(), loadVersion(versionId));
            return true;
        } catch (AccessException | ConflictException e) {
            return false;
        }
    }

    private Map<String, Object> lessonRow(User student, CourseRevisionService.EffectiveLesson effective, GroupCourse line) {
        Lesson lesson = effective.lesson();
        LessonVersion published = effective.lessonVersion() != null ? effective.lessonVersion() : lesson.getPublishedVersion();
        LessonAttempt legacy = lessonProgress.findAttempt(student, lesson);
        UUID versionId = published == null ? LessonProgressService.previewVersionId(lesson, legacy) : published.getId();
        if (legacy != null && legacy.getCompletedAt() == null && legacy.getLessonVersion() != null
                && published != null && legacy.getLessonVersion().getId().equals(published.getId())) {
            versionId = legacy.getLessonVersion().getId();
        }
        LessonCompletion completion = completions.findCompletion(student.getId(), lesson.getId());
        List<Attempt> attempts = dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id = :s and a.lesson.id = :l order by a.startedAt desc")
                .parameter("s", student.getId())
                .parameter("l", lesson.getId())
                .fetchPlan(FetchPlan.BASE)
                .list();
        boolean completed = completions.completed(completion, legacy, versionId);
        Integer bestScore = completed && completion != null ? completion.getScore() : null;
        OffsetDateTime lastAttemptAt = null;
        for (Attempt attempt : attempts) {
            if (attempt.getScore() != null && (bestScore == null || attempt.getScore() > bestScore)) {
                bestScore = attempt.getScore();
            }
            OffsetDateTime at = attempt.getFinishedAt() != null ? attempt.getFinishedAt() : attempt.getStartedAt();
            if (at != null && (lastAttemptAt == null || at.isAfter(lastAttemptAt))) {
                lastAttemptAt = at;
            }
        }
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("lessonId", lesson.getId());
        row.put("title", lesson.getTitle());
        row.put("sortOrder", effective.sortOrder());
        row.put("publishedVersionId", versionId != null ? versionId : (published == null ? null : published.getId()));
        row.put("stepCount", published == null ? null : published.getStepCount());
        row.put("effectivePassScore", courseRevisions.effectivePassScore(line, effective));
        row.put("completed", completed);
        row.put("bestScore", bestScore);
        row.put("attemptCount", attempts.size());
        row.put("lastAttemptAt", stringify(lastAttemptAt));
        row.put("availableFrom", stringify(line.getAvailableFrom()));
        if (completed && completion != null && completion.getSource() != null) {
            row.put("completionSource", completion.getSource().getId());
        }
        return row;
    }

    private Map<String, Object> selfEnrolledLessonRow(User student, CourseRevisionService.EffectiveLesson effective) {
        Lesson lesson = effective.lesson();
        LessonVersion published = effective.lessonVersion() != null ? effective.lessonVersion() : lesson.getPublishedVersion();
        LessonAttempt legacy = lessonProgress.findAttempt(student, lesson);
        UUID versionId = published == null ? LessonProgressService.previewVersionId(lesson, legacy) : published.getId();
        if (legacy != null && legacy.getCompletedAt() == null && legacy.getLessonVersion() != null
                && published != null && legacy.getLessonVersion().getId().equals(published.getId())) {
            versionId = legacy.getLessonVersion().getId();
        }
        LessonCompletion completion = completions.findCompletion(student.getId(), lesson.getId());
        List<Attempt> attempts = dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id = :s and a.lesson.id = :l order by a.startedAt desc")
                .parameter("s", student.getId())
                .parameter("l", lesson.getId())
                .fetchPlan(FetchPlan.BASE)
                .list();
        boolean completed = completions.completed(completion, legacy, versionId);
        Integer bestScore = completed && completion != null ? completion.getScore() : null;
        OffsetDateTime lastAttemptAt = null;
        for (Attempt attempt : attempts) {
            if (attempt.getScore() != null && (bestScore == null || attempt.getScore() > bestScore)) {
                bestScore = attempt.getScore();
            }
            OffsetDateTime at = attempt.getFinishedAt() != null ? attempt.getFinishedAt() : attempt.getStartedAt();
            if (at != null && (lastAttemptAt == null || at.isAfter(lastAttemptAt))) {
                lastAttemptAt = at;
            }
        }
        int passScore = effective.passScoreOverride() != null
                ? effective.passScoreOverride()
                : (published != null && published.getDefaultPassScore() != null
                ? published.getDefaultPassScore()
                : AttemptService.SYSTEM_DEFAULT_PASS_SCORE);
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("lessonId", lesson.getId());
        row.put("title", lesson.getTitle());
        row.put("sortOrder", effective.sortOrder());
        row.put("publishedVersionId", versionId != null ? versionId : (published == null ? null : published.getId()));
        row.put("stepCount", published == null ? null : published.getStepCount());
        row.put("effectivePassScore", passScore);
        row.put("completed", completed);
        row.put("bestScore", bestScore);
        row.put("attemptCount", attempts.size());
        row.put("lastAttemptAt", stringify(lastAttemptAt));
        row.put("availableFrom", null);
        if (completed && completion != null && completion.getSource() != null) {
            row.put("completionSource", completion.getSource().getId());
        }
        return row;
    }

    private void assertCanReadVersion(User user, LessonVersion version) {
        Lesson lesson = version.getLesson();
        if (lesson == null) {
            throw new AccessException("Версия урока недоступна");
        }
        if (isStaff()) {
            return;
        }
        boolean pinned = courseRevisions.isVersionReadableForStudent(user.getId(), version);
        if (!pinned) {
            LessonVersion published = lesson.getPublishedVersion();
            pinned = lesson.getStatus() == LessonStatus.PUBLISHED
                    && published != null && published.getId().equals(version.getId());
        }
        if (!pinned) {
            LessonAttempt legacy = lessonProgress.findAttempt(user, lesson);
            pinned = legacy != null && legacy.getLessonVersion() != null
                    && version.getId().equals(legacy.getLessonVersion().getId());
        }
        if (!pinned) {
            Long attempts = dataManager.unconstrained().loadValue(
                            "select count(a) from uic_Attempt a where a.student.id = :s and a.lessonVersion.id = :v",
                            Long.class)
                    .parameter("s", user.getId())
                    .parameter("v", version.getId())
                    .one();
            pinned = attempts != null && attempts > 0;
        }
        if (!pinned) {
            throw new AccessException("Версия урока недоступна");
        }
        if (!groupProgress.canStudentOpenLesson(user, lesson)) {
            throw new AccessException("Курс пока закрыт");
        }
    }

    private List<Map<String, Object>> materialsOf(Course course) {
        if (course == null || course.getId() == null || !materialAccess.canReadOnPortal(course)) {
            return List.of();
        }
        return courseMaterials.portalDtos(course.getId());
    }

    private boolean isStaff() {
        return access.isAdmin() || access.isTrainer() || access.isReviewer();
    }

    private LessonVersion loadVersion(UUID versionId) {
        if (versionId == null) {
            throw new ValidationException("Не задана версия урока");
        }
        return dataManager.unconstrained().load(LessonVersion.class)
                .id(versionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE)
                                .add("course", FetchPlan.BASE)
                                .add("publishedVersion", FetchPlan.BASE)))
                .optional()
                .orElseThrow(() -> new AccessException("Версия урока не найдена"));
    }

    private List<StudyGroup> activeGroups(User student) {
        List<GroupMember> members = dataManager.unconstrained().load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.student.id = :s and m.group.status = :st")
                .parameter("s", student.getId())
                .parameter("st", GroupStatus.ACTIVE.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("group", gp -> gp.addFetchPlan(FetchPlan.BASE)))
                .list();
        List<StudyGroup> groups = new ArrayList<>();
        for (GroupMember member : members) {
            groups.add(member.getGroup());
        }
        groups.sort(Comparator.comparing(StudyGroup::getName, Comparator.nullsLast(String::compareTo)));
        return groups;
    }

    private StudyGroup loadActiveMembership(User student, UUID groupId) {
        StudyGroup group = dataManager.unconstrained().load(StudyGroup.class).id(groupId).optional()
                .orElseThrow(() -> new AccessException("Группа не найдена"));
        if (group.getStatus() != GroupStatus.ACTIVE) {
            throw new AccessException("Группа недоступна");
        }
        Long member = dataManager.unconstrained().loadValue(
                        "select count(m) from uic_GroupMember m where m.group.id = :g and m.student.id = :s",
                        Long.class)
                .parameter("g", groupId)
                .parameter("s", student.getId())
                .one();
        if (member == null || member == 0) {
            throw new AccessException("Курс не назначен");
        }
        return group;
    }

    private long completedLessons(UUID studentId, GroupCourse line) {
        List<CourseRevisionService.EffectiveLesson> lessons = courseRevisions.resolveEffectiveLessons(line);
        if (lessons.isEmpty()) {
            return 0;
        }
        List<UUID> lessonIds = lessons.stream().map(item -> item.lesson().getId()).toList();
        Map<String, LessonCompletion> completionRows = completions.completions(List.of(studentId), lessonIds);
        Map<String, io.uitrainer.platform.entity.LessonAttempt> legacyRows =
                completions.legacyAttempts(List.of(studentId), lessonIds);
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

    private long completedPublishedLessons(UUID studentId, List<CourseRevisionService.EffectiveLesson> lessons) {
        if (lessons.isEmpty()) {
            return 0;
        }
        List<UUID> lessonIds = lessons.stream().map(item -> item.lesson().getId()).toList();
        Map<String, LessonCompletion> completionRows = completions.completions(List.of(studentId), lessonIds);
        Map<String, io.uitrainer.platform.entity.LessonAttempt> legacyRows =
                completions.legacyAttempts(List.of(studentId), lessonIds);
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

    private static String selfEnrolledStatus(long completed, int total) {
        if (total > 0 && completed >= total) {
            return "COMPLETED";
        }
        if (completed > 0) {
            return "IN_PROGRESS";
        }
        return "NOT_STARTED";
    }

    private List<String> roles() {
        List<String> roles = new ArrayList<>();
        if (access.isAdmin()) {
            roles.add("admin");
        }
        if (access.isReviewer()) {
            roles.add("reviewer");
        }
        if (access.isTrainer()) {
            roles.add("trainer");
        }
        if (access.isDirector()) {
            roles.add("director");
        }
        if (access.isStudent()) {
            roles.add("student");
        }
        return roles;
    }

    private static String apiStatus(CourseProgressStatus status) {
        if (status == CourseProgressStatus.STARTED) {
            return "IN_PROGRESS";
        }
        return status == null ? CourseProgressStatus.NOT_STARTED.getId() : status.getId();
    }

    private static String fullName(User user) {
        String first = user.getFirstName() == null ? "" : user.getFirstName().trim();
        String last = user.getLastName() == null ? "" : user.getLastName().trim();
        String joined = (first + " " + last).trim();
        return joined.isEmpty() ? user.getUsername() : joined;
    }

    @Nullable
    private static String stringify(@Nullable OffsetDateTime value) {
        return value == null ? null : value.toString();
    }
}
