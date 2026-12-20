package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class SelfEnrollmentAdminService {

    private final DataManager dataManager;
    private final CourseRevisionService courseRevisions;
    private final LessonCompletionLookup completions;
    private final SelfEnrollmentService enrollments;

    public SelfEnrollmentAdminService(DataManager dataManager, CourseRevisionService courseRevisions,
                                      LessonCompletionLookup completions, SelfEnrollmentService enrollments) {
        this.dataManager = dataManager;
        this.courseRevisions = courseRevisions;
        this.completions = completions;
        this.enrollments = enrollments;
    }

    public List<Course> courses() {
        return dataManager.unconstrained().load(Course.class)
                .query("select c from uic_Course c order by c.title")
                .fetchPlan(FetchPlan.INSTANCE_NAME)
                .list();
    }

    public List<Row> list(@Nullable UUID courseId, @Nullable String query) {
        StringBuilder jpql = new StringBuilder(
                "select e from uic_SelfEnrollment e where 1=1");
        if (courseId != null) {
            jpql.append(" and e.course.id = :c");
        }
        jpql.append(" order by e.enrolledAt desc");
        var loader = dataManager.unconstrained().load(SelfEnrollment.class)
                .query(jpql.toString())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", FetchPlan.BASE)
                        .add("course", FetchPlan.BASE));
        if (courseId != null) {
            loader.parameter("c", courseId);
        }
        String needle = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        List<Row> rows = new ArrayList<>();
        for (SelfEnrollment enrollment : loader.list()) {
            User student = enrollment.getStudent();
            if (!needle.isEmpty() && !matches(student, needle)) {
                continue;
            }
            rows.add(toRow(enrollment));
        }
        return rows;
    }

    public void unenroll(UUID enrollmentId) {
        enrollments.unenroll(enrollmentId);
    }

    private Row toRow(SelfEnrollment enrollment) {
        User student = enrollment.getStudent();
        Course course = enrollment.getCourse();
        List<CourseRevisionService.EffectiveLesson> lessons = course == null
                ? List.of()
                : courseRevisions.resolvePublishedLessons(course.getId());
        int total = lessons.size();
        int completed = 0;
        OffsetDateTime lastActivity = null;
        List<UUID> lessonIds = lessons.stream().map(item -> item.lesson().getId()).toList();
        if (student != null && !lessonIds.isEmpty()) {
            var completionRows = completions.completions(List.of(student.getId()), lessonIds);
            var legacyRows = completions.legacyAttempts(List.of(student.getId()), lessonIds);
            for (CourseRevisionService.EffectiveLesson lesson : lessons) {
                UUID versionId = lesson.lessonVersion() == null ? null : lesson.lessonVersion().getId();
                String key = LessonCompletionLookup.key(student.getId(), lesson.lesson().getId());
                if (completions.completed(completionRows.get(key), legacyRows.get(key), versionId)) {
                    completed++;
                }
                LessonCompletion completion = completionRows.get(key);
                if (completion != null) {
                    lastActivity = later(lastActivity, completion.getCompletedAt());
                }
            }
            List<Attempt> attempts = dataManager.unconstrained().load(Attempt.class)
                    .query("select a from uic_Attempt a where a.student.id = :s and a.lesson.id in :l")
                    .parameter("s", student.getId())
                    .parameter("l", lessonIds)
                    .fetchPlan(FetchPlan.BASE)
                    .list();
            for (Attempt attempt : attempts) {
                lastActivity = later(lastActivity, attempt.getFinishedAt());
                lastActivity = later(lastActivity, attempt.getStartedAt());
            }
        }
        int percent = total == 0 ? 0 : (int) Math.round(100.0 * completed / total);
        return new Row(
                enrollment.getId(),
                studentLabel(student),
                student == null ? "" : nvl(student.getPhone()),
                course == null ? "" : nvl(course.getTitle()),
                enrollment.getEnrolledAt(),
                completed + " из " + total + " уроков (" + percent + "%)",
                lastActivity);
    }

    private static boolean matches(User student, String needle) {
        if (student == null) {
            return false;
        }
        return contains(student.getFirstName(), needle)
                || contains(student.getLastName(), needle)
                || contains(student.getUsername(), needle)
                || contains(student.getEmail(), needle)
                || contains(student.getPhone(), needle)
                || contains(student.getDisplayName(), needle);
    }

    private static boolean contains(String value, String needle) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(needle);
    }

    private static String studentLabel(User student) {
        if (student == null) {
            return "";
        }
        String first = nvl(student.getFirstName()).trim();
        String last = nvl(student.getLastName()).trim();
        String name = (first + " " + last).trim();
        String login = student.getEmail() != null && !student.getEmail().isBlank()
                ? student.getEmail() : student.getUsername();
        if (name.isEmpty()) {
            return nvl(login);
        }
        return name + " · " + nvl(login);
    }

    @Nullable
    private static OffsetDateTime later(@Nullable OffsetDateTime current, @Nullable OffsetDateTime next) {
        if (next == null) {
            return current;
        }
        if (current == null || next.isAfter(current)) {
            return next;
        }
        return current;
    }

    private static String nvl(String value) {
        return value == null ? "" : value;
    }

    public record Row(UUID id, String student, String phone, String course, OffsetDateTime enrolledAt,
                      String progress, OffsetDateTime lastActivity) {
    }
}
