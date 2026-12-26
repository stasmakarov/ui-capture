package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.grid.GridSortOrder;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.data.provider.SortDirection;
import com.vaadin.flow.router.Route;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.kit.action.Action;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.view.DialogMode;
import io.jmix.flowui.view.LookupComponent;
import io.jmix.flowui.view.StandardListView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.view.GridCheckboxes;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.List;
import java.util.Set;

@Route(value = "courses", layout = MainView.class)
@ViewController(id = PlatformViews.COURSE_LIST)
@ViewDescriptor(path = "course-list-view.xml")
@LookupComponent("coursesDataGrid")
@DialogMode(width = "64em")
public class CourseListView extends StandardListView<Course> {

    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private CourseAccessService courseAccess;

    @ViewComponent
    private DataGrid<Course> coursesDataGrid;
    @ViewComponent
    private JmixButton createButton;
    @ViewComponent
    private JmixButton editButton;
    @ViewComponent
    private JmixButton removeButton;

    private boolean readOnlyHintAdded;

    @Subscribe
    public void onInit(InitEvent event) {
        boolean editor = access.isTrainer() || access.isAdmin();
        createButton.setVisible(editor);
        removeButton.setVisible(editor);
        Action create = coursesDataGrid.getAction("createAction");
        Action remove = coursesDataGrid.getAction("removeAction");
        if (create != null) create.setVisible(editor);
        if (remove != null) remove.setVisible(editor);
        coursesDataGrid.addComponentColumn(course -> StatusBadges.courseBadge(course.getStatus()))
                .setHeader("Статус")
                .setKey("statusBadge")
                .setWidth("9em")
                .setFlexGrow(0);
        var publicAccess = coursesDataGrid.getColumnByKey("publicAccess");
        if (publicAccess != null) {
            coursesDataGrid.removeColumn(publicAccess);
        }
        coursesDataGrid.addComponentColumn(course -> GridCheckboxes.readOnly(course.getPublicAccess()))
                .setHeader("Публичный")
                .setKey("publicAccessCheckbox")
                .setWidth("9em")
                .setFlexGrow(0);
        configureGridColumns();
        if (!editor && !readOnlyHintAdded) {
            readOnlyHintAdded = true;
            editButton.setText("Открыть");
            Span hint = new Span("Справочник курсов. Изменять курсы и записывать уроки нельзя.");
            hint.setId("coursesReadonlyHint");
            hint.getStyle().set("color", "var(--lumo-secondary-text-color)");
            getContent().addComponentAtIndex(0, hint);
        }
        var titleColumn = coursesDataGrid.getColumnByKey("title");
        if (titleColumn != null) {
            coursesDataGrid.sort(List.of(new GridSortOrder<>(titleColumn, SortDirection.ASCENDING)));
        }
        coursesDataGrid.addSelectionListener(e -> refreshSelectionActions());
        refreshSelectionActions();
    }

    private void configureGridColumns() {
        var codeColumn = coursesDataGrid.getColumnByKey("code");
        if (codeColumn != null) {
            codeColumn.setWidth("8em");
            codeColumn.setFlexGrow(0);
        }
        var ownerColumn = coursesDataGrid.getColumnByKey("owner");
        if (ownerColumn != null) {
            ownerColumn.setWidth("14em");
            ownerColumn.setFlexGrow(0);
        }
        var titleColumn = coursesDataGrid.getColumnByKey("title");
        if (titleColumn != null) {
            titleColumn.setFlexGrow(1);
        }
    }

    private void refreshSelectionActions() {
        Set<Course> selected = coursesDataGrid.getSelectedItems();
        boolean one = selected.size() == 1;
        Course course = one ? selected.iterator().next() : null;
        boolean manage = course != null && courseAccess.canManageAccess(course);
        removeButton.setEnabled(manage);
        Action remove = coursesDataGrid.getAction("removeAction");
        if (remove != null) {
            remove.setEnabled(manage);
        }
    }
}