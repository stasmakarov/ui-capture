package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.menubar.MenuBar;
import com.vaadin.flow.router.RouteParameters;
import io.jmix.core.DataManager;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.component.tabsheet.JmixTabSheet;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = CourseDetailViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class CourseDetailViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void lessonsTabOffersThreeCreateModes() {
        Course course = dataManager.unconstrained().load(Course.class)
                .query("select c from uic_Course c where c.code = :c")
                .parameter("c", DemoDataInitializer.DEMO_COURSE_CODE)
                .one();
        viewNavigators.detailView(UiTestUtils.getCurrentView(), Course.class)
                .editEntity(course)
                .withViewClass(CourseDetailView.class)
                .withRouteParameters(new RouteParameters("id", course.getId().toString()))
                .navigate();
        CourseDetailView view = UiTestUtils.getCurrentView();
        assertThat(view.getEditedEntity().getId()).isEqualTo(course.getId());
        MenuBar menu = view.createLessonMenu();
        assertThat(menu).isNotNull();
        assertThat(menu.isVisible()).isTrue();
        assertThat(menu.getItems()).extracting(item -> item.getText()).contains("Создать урок");
        var root = menu.getItems().get(0);
        assertThat(root.getSubMenu().getItems()).extracting(item -> item.getText())
                .containsExactly(
                        "Записать в студии",
                        "Из набора скриншотов (папка или архив)",
                        "Из видео");
        assertThat(find(view, "recordInStudio")).isNull();
        JmixTabSheet tabs = (JmixTabSheet) find(view, "courseTabs");
        assertThat(tabs).isNotNull();
        java.util.List<String> labels = new java.util.ArrayList<>();
        int materialsIndex = -1;
        for (int i = 0; i < tabs.getTabCount(); i++) {
            String label = tabs.getTabAt(i).getLabel();
            labels.add(label);
            if ("Материалы".equals(label)) {
                materialsIndex = i;
            }
        }
        assertThat(labels).contains("Информация", "Преподаватели", "Уроки", "Материалы", "Редакции");
        tabs.setSelectedIndex(materialsIndex);
        assertThat(view.materialsGrid()).isNotNull();
        assertThat(view.addMaterialButton()).isNotNull();
        assertThat(view.addMaterialButton().getText()).isEqualTo("Добавить");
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
            context.getBean(io.jmix.core.security.SystemAuthenticator.class).begin("admin");
        }

        @Override
        public void removeAuthentication(ApplicationContext context) {
            context.getBean(io.jmix.core.security.SystemAuthenticator.class).end();
        }
    }
}
