package io.uitrainer.platform.view.home;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.component.tabs.Tab;
import com.vaadin.flow.component.tabs.TabSheet;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = PlatformHomeViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class PlatformHomeViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void platformCabinetUsesShortTitlesAndToolbarActions() {
        viewNavigators.view(UiTestUtils.getCurrentView(), AdminHomeView.class).navigate();
        AdminHomeView view = UiTestUtils.getCurrentView();
        assertThat(view.getPageTitle()).isEqualTo("Платформа");
        assertThat(all(view, H2.class).stream().map(H2::getText).toList()).contains("Платформа");

        TabSheet tabs = all(view, TabSheet.class).get(0);
        assertThat(tabLabels(tabs)).containsExactly("Преподаватели", "Студенты", "Студия");

        @SuppressWarnings("unchecked")
        Grid<StaffList.StaffRow> staffGrid = (Grid<StaffList.StaffRow>) find(view, "staffGrid");
        assertThat(staffGrid).isNotNull();
        assertThat(staffGrid.getColumns()).hasSize(6);
        assertThat(staffGrid.getListDataView().getItems().toList())
                .isNotEmpty()
                .allMatch(row -> row.name() != null && !row.name().contains(row.username())
                        && !row.name().contains("["));

        Button createStaff = (Button) find(view, "createStaff");
        Button openStaff = (Button) find(view, "openStaffCard");
        Button toggleStaff = (Button) find(view, "toggleStaffActive");
        assertThat(createStaff).isNotNull();
        assertThat(openStaff).isNotNull();
        assertThat(toggleStaff).isNotNull();
        assertThat(openStaff.isEnabled()).isFalse();
        assertThat(toggleStaff.isEnabled()).isFalse();

        StaffList.StaffRow teacher = staffGrid.getListDataView().getItems()
                .filter(row -> "trainer".equals(row.username()))
                .findFirst()
                .orElseThrow();
        staffGrid.select(teacher);
        assertThat(openStaff.isEnabled()).isTrue();
        assertThat(toggleStaff.isEnabled()).isTrue();
        assertThat(toggleStaff.getText()).isEqualTo("Заблокировать");
        assertThat(staffGrid.getListDataView().getItems().toList())
                .allMatch(row -> !row.role().contains("Директор"));

        tabs.setSelectedIndex(1);
        @SuppressWarnings("unchecked")
        Grid<StudentList.StudentRow> studentsGrid = (Grid<StudentList.StudentRow>) find(view, "studentsGrid");
        assertThat(studentsGrid).isNotNull();
        assertThat(studentsGrid.getColumns()).hasSize(4);
        assertThat(studentsGrid.getListDataView().getItems().toList())
                .isNotEmpty()
                .allMatch(row -> row.name() != null && !row.name().contains(row.username()));

        Button createStudent = (Button) find(view, "createStudent");
        Button openStudent = (Button) find(view, "openStudentCard");
        Button toggleStudent = (Button) find(view, "toggleStudentActive");
        assertThat(createStudent.getText()).isEqualTo("Создать");
        assertThat(openStudent.isEnabled()).isFalse();
        assertThat(toggleStudent.isEnabled()).isFalse();

        StudentList.StudentRow student = studentsGrid.getListDataView().getItems()
                .filter(row -> "student".equals(row.username()))
                .findFirst()
                .orElseThrow();
        studentsGrid.select(student);
        assertThat(openStudent.isEnabled()).isTrue();
        assertThat(toggleStudent.isEnabled()).isTrue();
        assertThat(student.name()).isEqualTo("Ученик Сидоров");

        tabs.setSelectedIndex(0);
        StaffList.StaffRow blocked = staffGrid.getListDataView().getItems()
                .filter(row -> "trainer2".equals(row.username()))
                .findFirst()
                .orElseThrow();
        staffGrid.select(blocked);
        toggleStaff.click();
        assertThat(staffGrid.asSingleSelect().getValue()).isNotNull();
        assertThat(staffGrid.asSingleSelect().getValue().username()).isEqualTo("trainer2");
        assertThat(toggleStaff.getText()).isEqualTo("Разблокировать");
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

    private static <T extends Component> List<T> all(Component root, Class<T> type) {
        List<T> found = new ArrayList<>();
        collect(root, type, found);
        return found;
    }

    private static <T extends Component> void collect(Component root, Class<T> type, List<T> found) {
        if (type.isInstance(root)) {
            found.add(type.cast(root));
        }
        root.getChildren().forEach(child -> collect(child, type, found));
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
