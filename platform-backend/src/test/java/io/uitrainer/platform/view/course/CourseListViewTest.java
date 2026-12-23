package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.grid.GridSortOrder;
import com.vaadin.flow.data.provider.SortDirection;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.jmix.flowui.ViewNavigators;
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

@UiTest(authenticator = CourseListViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class CourseListViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void sortsByTitleAscendingByDefault() {
        viewNavigators.view(UiTestUtils.getCurrentView(), CourseListView.class).navigate();
        CourseListView view = UiTestUtils.getCurrentView();
        @SuppressWarnings("unchecked")
        DataGrid<Course> grid = (DataGrid<Course>) find(view, "coursesDataGrid");
        assertThat(grid).isNotNull();
        assertThat(grid.getSortOrder()).containsExactly(
                new GridSortOrder<>(grid.getColumnByKey("title"), SortDirection.ASCENDING));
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