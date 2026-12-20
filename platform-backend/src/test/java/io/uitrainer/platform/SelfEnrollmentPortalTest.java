package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AttemptService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.SelfEnrollmentService;
import io.uitrainer.platform.service.StepResultPayload;
import io.uitrainer.platform.service.StudentPortalService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class SelfEnrollmentPortalTest {

    @Autowired StudentPortalService portal;
    @Autowired AttemptService attempts;
    @Autowired SelfEnrollmentService enrollments;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lifecycle;
    @Autowired SystemAuthenticator auth;
    @Autowired DataManager dataManager;
    @Autowired DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void selfEnrolledStudentSeesCourseAndCanFinishAttemptWithoutGroup() {
        Fixture fx = publishedPublicCourse("self-pass");
        auth.withUser("student", () -> enrollments.enroll(student(), fx.course.getId()));

        List<Map<String, Object>> courses = auth.withUser("student", portal::myCourses);
        Map<String, Object> row = courses.stream()
                .filter(item -> fx.course.getId().equals(item.get("courseId")) && item.get("groupId") == null)
                .findFirst()
                .orElseThrow();
        assertThat(row.get("groupName")).isEqualTo("Самозапись");
        assertThat(row.get("selfEnrolled")).isEqualTo(true);

        Map<String, Object> detail = auth.withUser("student", () -> portal.myCourse(fx.course.getId(), null));
        assertThat(detail.get("groupId")).isNull();
        assertThat(detail.get("selfEnrolled")).isEqualTo(true);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> lessons = (List<Map<String, Object>>) detail.get("lessons");
        assertThat(lessons).isNotEmpty();

        Attempt started = auth.withUser("student", () -> attempts.startAttempt(
                student(), fx.versionId, null, AttemptMode.TEST, RenderMode.DOM, UUID.randomUUID()));
        assertThat(started.getGroup()).isNull();

        auth.withUser("student", () -> attempts.recordStepResults(student(), started.getId(), List.of(
                step("step-1", 0),
                step("step-2", 1),
                step("step-3", 2)
        )));
        Attempt finished = auth.withUser("student", () -> attempts.finishAttempt(student(), started.getId(), 900L));
        assertThat(finished.getPassed()).isTrue();
        assertThat(finished.getGroup()).isNull();

        LessonCompletion completion = dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id = :s and c.lesson.id = :l")
                .parameter("s", student().getId())
                .parameter("l", fx.lessonId)
                .optional()
                .orElse(null);
        assertThat(completion).isNotNull();

        Map<String, Object> after = auth.withUser("student", () -> portal.myCourse(fx.course.getId(), null));
        assertThat(((Number) after.get("completedLessons")).longValue()).isEqualTo(1L);

        assertThat(auth.withUser("student", () -> portal.canReadVersionAsCurrentUser(fx.versionId))).isTrue();
    }

    private Fixture publishedPublicCourse(String prefix) {
        Course course = auth.withUser("trainer", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId("self"));
            created.setTitle("Курс " + prefix);
            created.setOwner(user("trainer"));
            created.setPublicAccess(true);
            created.setContainsSensitiveData(false);
            created.setStatus(CourseStatus.PUBLISHED);
            return dataManager.save(created);
        });
        UUID lessonId = auth.withUser("trainer", () -> {
            String id = TestPackages.uniqueId(prefix);
            UUID created = importService.importPackage(TestPackages.validZip(id, prefix), course.getId(), "test")
                    .lesson().getId();
            lifecycle.transition(created, LessonStatus.PUBLISHED, null);
            return created;
        });
        UUID versionId = dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .one()
                .getPublishedVersion()
                .getId();
        return new Fixture(course, lessonId, versionId);
    }

    private StepResultPayload step(String id, int index) {
        return new StepResultPayload(id, index, true, true, 0, 0, 0, false, 100L, null);
    }

    private User student() {
        return user("student");
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }

    private record Fixture(Course course, UUID lessonId, UUID versionId) {
    }
}
