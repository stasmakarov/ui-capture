package io.uitrainer.platform.view.group;

import com.vaadin.flow.router.QueryParameters;
import com.vaadin.flow.router.Route;
import io.jmix.core.EntityStates;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.component.combobox.EntityComboBox;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.model.CollectionContainer;
import io.jmix.flowui.view.DialogMode;
import io.jmix.flowui.view.EditedEntityContainer;
import io.jmix.flowui.view.StandardDetailView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.jmix.flowui.model.CollectionLoader;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupRevisionMigration;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.GroupRevisionMigrationService;
import io.uitrainer.platform.service.SortOrders;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import io.uitrainer.platform.view.report.TrainerReportView;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.List;
import java.util.Map;

@Route(value = "group-courses/:id", layout = MainView.class)
@ViewController(id = PlatformViews.GROUP_COURSE_DETAIL)
@ViewDescriptor(path = "group-course-detail-view.xml")
@EditedEntityContainer("groupCourseDc")
@DialogMode(width = "48em")
public class GroupCourseDetailView extends StandardDetailView<GroupCourse> {

    @Autowired
    private EntityStates entityStates;
    @Autowired
    private ViewNavigators viewNavigators;
    @Autowired
    private CourseRevisionService courseRevisions;
    @Autowired
    private GroupRevisionMigrationService migrations;

    @ViewComponent
    private EntityComboBox<Course> courseField;
    @ViewComponent
    private EntityComboBox<CourseRevision> courseRevisionField;
    @ViewComponent
    private CollectionLoader<CourseRevision> publishedRevisionsDl;
    @ViewComponent
    private JmixButton reportButton;
    @ViewComponent
    private JmixButton migrateRevisionButton;
    @ViewComponent
    private CollectionContainer<GroupRevisionMigration> migrationsDc;
    @ViewComponent
    private DataGrid<GroupRevisionMigration> migrationsDataGrid;

    @Subscribe
    public void onInitEntity(InitEntityEvent<GroupCourse> event) {
        GroupCourse line = event.getEntity();
        StudyGroup group = line.getGroup();
        if (group == null || group.getCourses() == null) {
            line.setSortOrder(1);
            return;
        }
        line.setSortOrder(SortOrders.next(group.getCourses().stream()
                .filter(gc -> gc != line)
                .map(GroupCourse::getSortOrder)
                .toList()));
    }

    @Subscribe
    public void onInit(InitEvent event) {
        reportButton.addClickListener(e -> openReport());
        migrateRevisionButton.addClickListener(e -> openMigration());
        courseField.addValueChangeListener(e -> refreshRevisionChoices(true));
        migrationsDataGrid.addColumn(row -> StatusBadges.date(row.getMigratedAt()))
                .setHeader("Когда")
                .setKey("migratedAtLabel")
                .setAutoWidth(true);
        migrationsDataGrid.addColumn(row -> row.getFromRevision() == null
                        ? "без закрепления"
                        : row.getFromRevision().getInstanceName())
                .setHeader("С редакции")
                .setKey("fromRevisionLabel")
                .setAutoWidth(true);
        migrationsDataGrid.addColumn(row -> row.getToRevision() == null
                        ? ""
                        : row.getToRevision().getInstanceName())
                .setHeader("На редакцию")
                .setKey("toRevisionLabel")
                .setAutoWidth(true);
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        if (!entityStates.isNew(getEditedEntity())) {
            courseField.setReadOnly(true);
        }
        GroupCourse line = getEditedEntity();
        boolean persisted = !entityStates.isNew(line)
                && line.getGroup() != null && line.getGroup().getId() != null
                && line.getCourse() != null && line.getCourse().getId() != null;
        reportButton.setVisible(persisted);
        migrateRevisionButton.setVisible(persisted);
        refreshRevisionChoices(entityStates.isNew(line) && line.getCourseRevision() == null);
        reloadMigrations();
    }

    private void refreshRevisionChoices(boolean applyDefault) {
        Course course = getEditedEntity().getCourse();
        if (course == null || course.getId() == null) {
            courseRevisionField.setEnabled(false);
            return;
        }
        courseRevisionField.setEnabled(true);
        publishedRevisionsDl.load();
        if (applyDefault && getEditedEntity().getCourseRevision() == null) {
            getEditedEntity().setCourseRevision(courseRevisions.latestPublished(course.getId()));
        }
    }

    private void openReport() {
        GroupCourse line = getEditedEntity();
        if (line.getGroup() == null || line.getCourse() == null) {
            return;
        }
        viewNavigators.view(this, TrainerReportView.class)
                .withQueryParameters(new QueryParameters(Map.of(
                        "groupId", java.util.List.of(line.getGroup().getId().toString()),
                        "courseId", java.util.List.of(line.getCourse().getId().toString()))))
                .navigate();
    }

    private void openMigration() {
        GroupCourse line = getEditedEntity();
        if (entityStates.isNew(line) || line.getId() == null) {
            return;
        }
        viewNavigators.view(this, GroupRevisionMigrationView.class)
                .withQueryParameters(QueryParameters.of("groupCourseId", line.getId().toString()))
                .navigate();
    }

    private void reloadMigrations() {
        GroupCourse line = getEditedEntity();
        if (entityStates.isNew(line) || line.getId() == null) {
            migrationsDc.setItems(List.of());
            migrationsDataGrid.setVisible(false);
            return;
        }
        try {
            migrationsDc.setItems(migrations.historyOf(line.getId()));
            migrationsDataGrid.setVisible(true);
        } catch (RuntimeException ex) {
            migrationsDc.setItems(List.of());
            migrationsDataGrid.setVisible(false);
        }
    }
}
