package io.uitrainer.platform.view.report;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.Anchor;
import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.component.html.H3;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.router.AfterNavigationEvent;
import com.vaadin.flow.router.AfterNavigationObserver;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.BeforeEnterObserver;
import com.vaadin.flow.router.QueryParameters;
import com.vaadin.flow.router.Route;
import com.vaadin.flow.server.StreamResource;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.TrainerReportService;
import io.uitrainer.platform.service.ValidationException;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** Отчёт преподавателя: матрица студент × урок и проблемные шаги. */
@Route(value = "reports", layout = MainView.class)
@ViewController(id = PlatformViews.TRAINER_REPORT)
public class TrainerReportView extends StandardView implements BeforeEnterObserver, AfterNavigationObserver {

    @Autowired
    private TrainerReportService reports;

    private final ComboBox<StudyGroup> groupField = new ComboBox<>("Группа");
    private final ComboBox<Course> courseField = new ComboBox<>("Курс");
    private final Button refreshButton = new Button("Обновить");
    private final Anchor exportLink = new Anchor();
    private final HorizontalLayout kpis = new HorizontalLayout();
    private final VerticalLayout matrixHost = new VerticalLayout();
    private final Grid<TrainerReportService.HardestStep> stepsGrid = new Grid<>();
    private UUID pendingGroupId;
    private UUID pendingCourseId;
    private TrainerReportService.CourseReport current;

    public TrainerReportView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
        getContent().setSpacing(true);
    }

    @Override
    public String getPageTitle() {
        return "Отчёт по группе";
    }

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        readQuery(event.getLocation().getQueryParameters());
    }

    @Override
    public void afterNavigation(AfterNavigationEvent event) {
        readQuery(event.getLocation().getQueryParameters());
        if (groupField.getListDataView().getItemCount() == 0) {
            loadGroups();
        } else {
            applyPendingSelection();
        }
    }

    @Subscribe
    public void onInit(InitEvent event) {
        H2 title = new H2("Отчёт по группе");
        title.getStyle().set("margin", "0");
        Span lead = new Span("Матрица прохождения уроков и проблемные шаги. Введенные студентами значения не хранятся.");
        lead.getStyle().set("color", "var(--lumo-secondary-text-color)");

        groupField.setId("reportGroup");
        groupField.setItemLabelGenerator(StudyGroup::getName);
        groupField.setWidth("18em");
        groupField.setClearButtonVisible(true);
        courseField.setId("reportCourse");
        courseField.setItemLabelGenerator(Course::getTitle);
        courseField.setWidth("18em");
        courseField.setClearButtonVisible(true);
        courseField.setEnabled(false);

        refreshButton.setId("reportRefresh");
        refreshButton.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        refreshButton.addClickListener(e -> reloadReport());

        Button exportButton = new Button("Экспорт CSV");
        exportButton.setId("reportExport");
        exportLink.add(exportButton);
        exportLink.getElement().setAttribute("download", true);
        exportLink.setEnabled(false);

        HorizontalLayout controls = new HorizontalLayout(groupField, courseField, refreshButton, exportLink);
        controls.setAlignItems(FlexComponent.Alignment.END);
        controls.getStyle().set("flex-wrap", "wrap");

        kpis.setId("reportKpis");
        kpis.setWidthFull();
        kpis.setPadding(false);
        kpis.setSpacing(true);
        kpis.getStyle().set("flex-wrap", "wrap");

        matrixHost.setPadding(false);
        matrixHost.setSpacing(true);
        matrixHost.setWidthFull();

        H3 stepsTitle = new H3("Проблемные шаги");
        stepsTitle.getStyle().set("margin", "0");
        stepsGrid.setId("reportHardestSteps");
        stepsGrid.setWidthFull();
        stepsGrid.setMinHeight("12em");
        stepsGrid.addColumn(TrainerReportService.HardestStep::lessonTitle).setHeader("Урок").setFlexGrow(2);
        stepsGrid.addColumn(step -> step.stepIndex() + 1).setHeader("Шаг").setWidth("6em").setFlexGrow(0);
        stepsGrid.addColumn(step -> formatRate(step.mistakeRate())).setHeader("Доля ошибок").setFlexGrow(1);
        stepsGrid.addColumn(step -> formatDecimal(step.averageMistakes())).setHeader("Среднее ошибок").setFlexGrow(1);
        stepsGrid.addColumn(step -> formatDuration(step.averageDurationMs())).setHeader("Среднее время").setFlexGrow(1);

        groupField.addValueChangeListener(e -> onGroupChanged(e.getValue()));
        courseField.addValueChangeListener(e -> {
            if (e.isFromClient() && groupField.getValue() != null && e.getValue() != null) {
                reloadReport();
            }
        });

        getContent().add(title, lead, controls, kpis, matrixHost, stepsTitle, stepsGrid);
        getContent().expand(matrixHost);
        loadGroups();
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        captureQueryFromUi();
        applyPendingSelection();
    }

    private void loadGroups() {
        List<StudyGroup> groups = reports.visibleGroups();
        groupField.setItems(groups);
        applyPendingSelection();
    }

    private void applyPendingSelection() {
        if (pendingGroupId == null) {
            return;
        }
        StudyGroup match = null;
        for (StudyGroup group : groupField.getListDataView().getItems().toList()) {
            if (pendingGroupId.equals(group.getId())) {
                match = group;
                break;
            }
        }
        if (match == null) {
            return;
        }
        groupField.setValue(match);
        if (pendingCourseId != null) {
            for (Course course : courseField.getListDataView().getItems().toList()) {
                if (pendingCourseId.equals(course.getId())) {
                    courseField.setValue(course);
                    break;
                }
            }
        }
        if (groupField.getValue() != null && courseField.getValue() != null) {
            reloadReport();
        }
        pendingGroupId = null;
        pendingCourseId = null;
    }

    private void captureQueryFromUi() {
        getUI().ifPresent(ui -> readQuery(ui.getInternals().getActiveViewLocation().getQueryParameters()));
    }

    private void readQuery(QueryParameters params) {
        UUID groupId = uuidValue(params.getSingleParameter("groupId").orElse(null));
        UUID courseId = uuidValue(params.getSingleParameter("courseId").orElse(null));
        if (groupId != null) {
            pendingGroupId = groupId;
        }
        if (courseId != null) {
            pendingCourseId = courseId;
        }
    }

    private void onGroupChanged(StudyGroup group) {
        courseField.clear();
        current = null;
        exportLink.setEnabled(false);
        matrixHost.removeAll();
        kpis.removeAll();
        stepsGrid.setItems(List.of());
        if (group == null) {
            courseField.setItems(List.of());
            courseField.setEnabled(false);
            return;
        }
        List<Course> courses = new ArrayList<>();
        for (GroupCourse line : reports.coursesOf(group)) {
            courses.add(line.getCourse());
        }
        courseField.setItems(courses);
        courseField.setEnabled(!courses.isEmpty());
        if (courses.size() == 1) {
            courseField.setValue(courses.get(0));
            reloadReport();
        }
    }

    private void reloadReport() {
        StudyGroup group = groupField.getValue();
        Course course = courseField.getValue();
        if (group == null || course == null) {
            Notification.show("Выберите группу и курс", 3000, Notification.Position.MIDDLE);
            return;
        }
        try {
            current = reports.buildReport(group.getId(), course.getId());
            render(current);
        } catch (AccessException | ValidationException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
        }
    }

    private void render(TrainerReportService.CourseReport report) {
        kpis.removeAll();
        kpis.add(kpi("Студенты", Integer.toString(report.kpis().totalStudents())));
        kpis.add(kpi("Пройден", Integer.toString(report.kpis().completedCount())));
        kpis.add(kpi("Просрочен", Integer.toString(report.kpis().overdueCount())));
        kpis.add(kpi("Средний прогресс", formatRate(report.kpis().averageCompletionPercent())));

        matrixHost.removeAll();
        Grid<TrainerReportService.StudentRow> matrix = new Grid<>();
        matrix.setId("reportMatrix");
        matrix.setWidthFull();
        matrix.setMinHeight("16em");
        matrix.addColumn(TrainerReportService.StudentRow::displayName).setHeader("Студент").setFlexGrow(2).setFrozen(true);
        matrix.addColumn(row -> TrainerReportService.courseStatusLabel(row.courseStatus()))
                .setHeader("Статус").setFlexGrow(1);
        matrix.addColumn(row -> row.progressPercent() + "%").setHeader("Прогресс").setWidth("8em").setFlexGrow(0);
        matrix.addColumn(row -> row.dueDate() == null ? "—" : row.dueDate().toString()).setHeader("Срок").setFlexGrow(1);
        for (int i = 0; i < report.lessons().size(); i++) {
            final int index = i;
            TrainerReportService.LessonColumn lesson = report.lessons().get(i);
            matrix.addColumn(row -> {
                if (index >= row.cells().size()) {
                    return "";
                }
                return TrainerReportService.cellLabel(row.cells().get(index));
            }).setHeader(lesson.title()).setFlexGrow(1);
        }
        matrix.setItems(report.students());
        matrixHost.add(matrix);

        stepsGrid.setItems(report.hardestSteps());
        updateExport(report);
    }

    private void updateExport(TrainerReportService.CourseReport report) {
        String filename = "otchet-" + safe(report.group().getName()) + "-" + safe(report.course().getTitle()) + ".csv";
        StreamResource resource = new StreamResource(filename, () -> new ByteArrayInputStream(reports.exportCsv(report)));
        resource.setContentType("text/csv; charset=UTF-8");
        resource.setCacheTime(0);
        exportLink.setHref(resource);
        exportLink.setEnabled(true);
    }

    private static VerticalLayout kpi(String label, String value) {
        Span caption = new Span(label);
        caption.getStyle().set("color", "var(--lumo-secondary-text-color)");
        Span number = new Span(value);
        number.getStyle().set("font-size", "1.4em").set("font-weight", "600");
        VerticalLayout box = new VerticalLayout(caption, number);
        box.setPadding(true);
        box.setSpacing(false);
        box.setWidth("12em");
        box.getStyle()
                .set("border", "1px solid var(--lumo-contrast-10pct)")
                .set("border-radius", "8px")
                .set("flex", "0 0 auto");
        return box;
    }

    private static UUID uuidValue(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static String formatRate(double value) {
        return formatDecimal(value) + "%";
    }

    private static String formatDecimal(double value) {
        if (Math.abs(value - Math.rint(value)) < 0.0000001) {
            return Long.toString(Math.round(value));
        }
        return String.format(Locale.US, "%.1f", value);
    }

    private static String formatDuration(double ms) {
        if (ms < 1000) {
            return Math.round(ms) + " мс";
        }
        return String.format(Locale.US, "%.1f с", ms / 1000.0);
    }

    private static String safe(String value) {
        if (value == null || value.isBlank()) {
            return "report";
        }
        return value.replaceAll("[^A-Za-z0-9._-]+", "_");
    }
}
