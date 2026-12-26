package io.uitrainer.platform.view.student;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.tabs.Tab;
import com.vaadin.flow.component.tabs.TabSheet;
import com.vaadin.flow.router.RouteParameters;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.view.home.StudentList;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = StudentViewsTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class StudentViewsTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    DataManager dataManager;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void studentsListHasThreeColumnsAndOpensCardTabs() {
        viewNavigators.view(UiTestUtils.getCurrentView(), StudentListView.class).navigate();
        StudentListView view = UiTestUtils.getCurrentView();
        assertThat(view.getPageTitle()).isEqualTo("Студенты");

        @SuppressWarnings("unchecked")
        Grid<StudentList.StudentRow> grid = (Grid<StudentList.StudentRow>) find(view, "studentsGrid");
        assertThat(grid).isNotNull();
        assertThat(grid.getColumns()).hasSize(3);
        assertThat(grid.getColumns().stream().map(Grid.Column::getHeaderText).toList())
                .containsExactly("ФИО", "Логин", "Активен");
        StudentList.StudentRow student = grid.getListDataView().getItems()
                .filter(row -> "student".equals(row.username()))
                .findFirst()
                .orElseThrow();
        assertThat(student.name()).isEqualTo("Ученик Сидоров");

        User entity = dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", "student")
                .one();
        UiTestUtils.getCurrentView().getUI().orElseThrow()
                .navigate(StudentDetailView.class, new RouteParameters("id", entity.getId().toString()));
        StudentDetailView card = UiTestUtils.getCurrentView();
        assertThat(card.getPageTitle()).isEqualTo("Студент");
        TabSheet tabs = card.tabs();
        assertThat(tabLabels(tabs)).containsExactly("Профиль", "Группы", "Курсы");
        assertThat(find(card, "studentLastName")).isNotNull();
        assertThat(((com.vaadin.flow.component.textfield.TextField) find(card, "studentLastName")).getValue())
                .isEqualTo("Сидоров");
        assertThat(((com.vaadin.flow.component.textfield.TextField) find(card, "studentUsername")).getValue())
                .isEqualTo("student");
        tabs.setSelectedIndex(1);
        assertThat(find(card, "studentGroupsGrid")).isNotNull();
        tabs.setSelectedIndex(2);
        assertThat(find(card, "studentCoursesGrid")).isNotNull();
    }

    private static List<String> tabLabels(TabSheet tabs) {
        List<String> labels = new ArrayList<>();
        for (int i = 0; i < tabs.getTabCount(); i++) {
            Tab tab = tabs.getTabAt(i);
            labels.add(tab.getLabel());
        }
        return labels;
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
