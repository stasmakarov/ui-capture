package io.uitrainer.platform.view.lesson;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.router.RouteParameters;
import io.jmix.core.DataManager;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.User;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.DialogWindows;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Lesson;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

@UiTest(authenticator = LessonEditViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class LessonEditViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DialogWindows dialogWindows;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void lessonDetailOpensWithLinkedCourse() {
        Lesson lesson = demoLesson();
        assertThatCode(() -> viewNavigators.view(UiTestUtils.getCurrentView(), LessonDetailView.class)
                .withRouteParameters(new RouteParameters("id", lesson.getId().toString()))
                .navigate())
                .doesNotThrowAnyException();
        LessonDetailView view = UiTestUtils.getCurrentView();
        assertThat(view.getPageTitle()).isEqualTo("Карточка урока");
    }

    @Test
    void newLessonDialogPrefillsAuthorAndHidesSourceSite() {
        Course course = dataManager.unconstrained().load(Course.class)
                .query("select c from uic_Course c where c.code = :c")
                .parameter("c", DemoDataInitializer.DEMO_COURSE_CODE)
                .one();
        var dialog = dialogWindows.detail(UiTestUtils.getCurrentView(), Lesson.class)
                .newEntity()
                .withViewClass(LessonEditView.class)
                .build();
        dialog.getView().getEditedEntity().setCourse(course);
        dialog.open();
        LessonEditView view = dialog.getView();
        User author = view.getEditedEntity().getAuthor();
        assertThat(author).isNotNull();
        assertThat(author.getUsername()).isEqualTo("admin");
        assertThat(find(view, "sourceSiteField")).isNull();
        assertThat(find(view, "publishedField")).isInstanceOf(Checkbox.class);
        dialog.close();
    }

    @Test
    void lessonEditDialogReadsCourseStatus() {
        Lesson lesson = demoLesson();
        var dialog = dialogWindows.detail(UiTestUtils.getCurrentView(), Lesson.class)
                .editEntity(lesson)
                .withViewClass(LessonEditView.class)
                .build();
        assertThatCode(dialog::open).doesNotThrowAnyException();
        LessonEditView view = dialog.getView();
        assertThat(view.getEditedEntity().getCourse()).isNotNull();
        assertThat(view.getEditedEntity().getCourse().getStatus()).isNotNull();
        HorizontalLayout actions = (HorizontalLayout) find(view, "detailActions");
        assertThat(actions).isNotNull();
        List<String> actionIds = actions.getChildren()
                .map(child -> child.getId().orElse(""))
                .toList();
        assertThat(actionIds).containsExactly("saveAndCloseButton", "closeButton", "previewLessonButton", "stepEditorButton");
        dialog.close();
    }

    private Lesson demoLesson() {
        return dataManager.unconstrained().load(Lesson.class)
                .query("select l from uic_Lesson l where l.externalId = :id")
                .parameter("id", "demo-published")
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .one();
    }

    private static Component find(Component root, String id) {
        if (id.equals(root.getId().orElse(null))) {
            return root;
        }
        return root.getChildren()
                .map(child -> find(child, id))
                .filter(component -> component != null)
                .findFirst()
                .orElse(null);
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