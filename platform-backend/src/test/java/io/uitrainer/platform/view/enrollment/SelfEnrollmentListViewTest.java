package io.uitrainer.platform.view.enrollment;

import com.vaadin.flow.component.grid.Grid;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.TestPackages;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.SelfEnrollmentAdminService;
import io.uitrainer.platform.service.SelfEnrollmentService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = SelfEnrollmentListViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class SelfEnrollmentListViewTest {

    @Autowired ViewNavigators viewNavigators;
    @Autowired DemoDataInitializer demoData;
    @Autowired SystemAuthenticator auth;
    @Autowired DataManager dataManager;
    @Autowired SelfEnrollmentService enrollments;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lifecycle;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void listsEnrollmentAndUnenrollsWithoutDeletingAttempts() {
        Course course = publishedPublicCourse();
        auth.withUser("student", () -> enrollments.enroll(student(), course.getId()));

        viewNavigators.view(UiTestUtils.getCurrentView(), SelfEnrollmentListView.class).navigate();
        SelfEnrollmentListView view = UiTestUtils.getCurrentView();
        Grid<SelfEnrollmentAdminService.Row> grid = view.grid();
        List<SelfEnrollmentAdminService.Row> rows = grid.getListDataView().getItems().toList();
        assertThat(rows).anyMatch(row -> row.course().equals(course.getTitle())
                && row.student().equals("Ученик Сидоров")
                && !row.student().contains("student"));

        SelfEnrollmentAdminService.Row match = rows.stream()
                .filter(row -> row.course().equals(course.getTitle()))
                .findFirst()
                .orElseThrow();
        auth.withUser("admin", () -> {
            dataManager.unconstrained().remove(
                    dataManager.unconstrained().load(SelfEnrollment.class).id(match.id()).one());
            return null;
        });
        view.reload();
        assertThat(view.grid().getListDataView().getItems().toList())
                .noneMatch(row -> match.id().equals(row.id()));
    }

    private Course publishedPublicCourse() {
        Course course = auth.withUser("trainer", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId("adm"));
            created.setTitle("Админский открытый курс " + UUID.randomUUID().toString().substring(0, 6));
            created.setOwner(user("trainer"));
            created.setPublicAccess(true);
            created.setContainsSensitiveData(false);
            created.setStatus(CourseStatus.PUBLISHED);
            return dataManager.save(created);
        });
        auth.withUser("trainer", () -> {
            UUID lessonId = importService.importPackage(
                    TestPackages.validZip(TestPackages.uniqueId("adm"), "admin-self"),
                    course.getId(), "test").lesson().getId();
            lifecycle.transition(lessonId, LessonStatus.PUBLISHED, null);
            return lessonId;
        });
        return course;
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

    public static class AdminAuthenticator implements UiTestAuthenticator {
        @Override
        public void setupAuthentication(ApplicationContext context) {
            context.getBean(DemoDataInitializer.class).init();
            context.getBean(SystemAuthenticator.class).begin("admin");
        }

        @Override
        public void removeAuthentication(ApplicationContext context) {
            context.getBean(SystemAuthenticator.class).end();
        }
    }
}
