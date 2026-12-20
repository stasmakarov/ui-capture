package io.uitrainer.platform.view.enrollment;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.confirmdialog.ConfirmDialog;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.router.Route;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.SelfEnrollmentAdminService;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

/** Админский список самозаписей учеников на открытые курсы. */
@Route(value = "self-enrollments", layout = MainView.class)
@ViewController(id = PlatformViews.SELF_ENROLLMENTS)
public class SelfEnrollmentListView extends StandardView {

    @Autowired
    private SelfEnrollmentAdminService admin;

    private final Grid<SelfEnrollmentAdminService.Row> grid = new Grid<>();
    private final ComboBox<Course> courseFilter = new ComboBox<>("Курс");
    private final TextField studentSearch = new TextField("Студент");

    public SelfEnrollmentListView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
    }

    @Override
    public String getPageTitle() {
        return "Самозапись";
    }

    @Subscribe
    public void onInit(InitEvent event) {
        courseFilter.setItems(admin.courses());
        courseFilter.setItemLabelGenerator(course -> course.getTitle() == null ? "" : course.getTitle());
        courseFilter.setClearButtonVisible(true);
        courseFilter.setId("selfEnrollmentCourseFilter");
        courseFilter.addValueChangeListener(e -> reload());

        studentSearch.setPlaceholder("ФИО, email или телефон");
        studentSearch.setClearButtonVisible(true);
        studentSearch.setId("selfEnrollmentStudentSearch");
        studentSearch.addValueChangeListener(e -> reload());

        HorizontalLayout toolbar = new HorizontalLayout(courseFilter, studentSearch);
        toolbar.setDefaultVerticalComponentAlignment(FlexComponent.Alignment.END);
        toolbar.setWidthFull();

        grid.addColumn(SelfEnrollmentAdminService.Row::student).setHeader("Студент").setFlexGrow(2);
        grid.addColumn(row -> row.phone() == null || row.phone().isBlank() ? "—" : row.phone())
                .setHeader("Телефон").setFlexGrow(1);
        grid.addColumn(SelfEnrollmentAdminService.Row::course).setHeader("Курс").setFlexGrow(2);
        grid.addColumn(row -> row.enrolledAt() == null ? "—" : StatusBadges.date(row.enrolledAt()))
                .setHeader("Дата записи").setFlexGrow(1);
        grid.addColumn(SelfEnrollmentAdminService.Row::progress).setHeader("Прогресс").setFlexGrow(1);
        grid.addColumn(row -> row.lastActivity() == null ? "—" : StatusBadges.date(row.lastActivity()))
                .setHeader("Последняя активность").setFlexGrow(1);
        grid.addComponentColumn(row -> {
            Button unenroll = new Button("Отписать", e -> confirmUnenroll(row));
            unenroll.addThemeVariants(ButtonVariant.LUMO_ERROR, ButtonVariant.LUMO_SMALL);
            unenroll.setId("unenroll-" + row.id());
            return unenroll;
        }).setFlexGrow(0).setWidth("9em");
        grid.setSizeFull();
        grid.setId("selfEnrollmentsGrid");

        getContent().add(toolbar, grid);
        reload();
    }

    public void reload() {
        Course course = courseFilter.getValue();
        grid.setItems(admin.list(course == null ? null : course.getId(), studentSearch.getValue()));
    }

    public Grid<SelfEnrollmentAdminService.Row> grid() {
        return grid;
    }

    public ComboBox<Course> courseFilter() {
        return courseFilter;
    }

    public TextField studentSearch() {
        return studentSearch;
    }

    private void confirmUnenroll(SelfEnrollmentAdminService.Row row) {
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Отписать студента?");
        dialog.setText("Запись на курс будет удалена. Попытки прохождения сохранятся.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Отписать");
        dialog.setConfirmButtonTheme("error primary");
        dialog.addConfirmListener(e -> {
            admin.unenroll(row.id());
            reload();
        });
        dialog.open();
    }
}
