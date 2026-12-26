package io.uitrainer.platform.view.home;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.router.RouteParameters;
import io.jmix.flowui.view.View;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.StudentDirectoryService;
import io.uitrainer.platform.service.UserProvisioning;
import io.uitrainer.platform.view.GridCheckboxes;
import io.uitrainer.platform.view.student.StudentDetailView;
import io.uitrainer.platform.view.user.TeacherDialogs;

import java.util.List;
import java.util.Locale;

/** Таблица студентов: ФИО, логин, активность. */
public class StudentList extends VerticalLayout {

    private final UserProvisioning provisioning;
    private final CurrentUserAccess access;
    private final StudentDirectoryService directory;
    private final View<?> host;
    private final Grid<StudentRow> grid = new Grid<>();
    private final TextField search = new TextField();
    private final Span empty = new Span("Студентов пока нет.");
    private final Button card = new Button("Карточка");
    private final Button lock = new Button("Заблокировать");
    private List<StudentRow> all = List.of();

    public StudentList(UserProvisioning provisioning, CurrentUserAccess access,
                       StudentDirectoryService directory, View<?> host) {
        this.provisioning = provisioning;
        this.access = access;
        this.directory = directory;
        this.host = host;
        setPadding(false);
        setSpacing(true);
        setWidthFull();
        empty.setVisible(false);
        search.setPlaceholder("Поиск по ФИО или логину");
        search.setId("studentSearch");
        search.setWidth("24em");
        search.setClearButtonVisible(true);
        search.addValueChangeListener(e -> applyFilter());
        Button create = new Button("Создать", e -> TeacherDialogs.createStudent(provisioning, this::reload));
        create.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        create.setId("createStudent");
        card.setId("openStudentCard");
        card.addClickListener(e -> openCard(grid.asSingleSelect().getValue()));
        lock.setId("toggleStudentActive");
        lock.addClickListener(e -> toggleActive(grid.asSingleSelect().getValue()));
        lock.setVisible(access.isAdmin());
        grid.setId("studentsGrid");
        grid.setWidthFull();
        grid.setMinHeight("12em");
        grid.setSelectionMode(Grid.SelectionMode.SINGLE);
        grid.addColumn(StudentRow::name).setHeader("ФИО").setFlexGrow(2).setAutoWidth(true).setResizable(true);
        grid.addColumn(StudentRow::username).setHeader("Логин").setFlexGrow(1).setAutoWidth(true).setResizable(true);
        grid.addComponentColumn(row -> GridCheckboxes.readOnly(row.active()))
                .setHeader("Активен").setWidth("9em").setFlexGrow(0).setResizable(true);
        grid.addSelectionListener(e -> refreshActions());
        grid.addItemDoubleClickListener(e -> openCard(e.getItem()));
        HorizontalLayout toolbar = new HorizontalLayout(create, card, lock, search);
        toolbar.setId("studentButtons");
        add(toolbar, empty, grid);
        refreshActions();
    }

    public void reload() {
        String selected = grid.asSingleSelect().getOptionalValue().map(StudentRow::username).orElse(null);
        all = load();
        applyFilterPreservingSelection(selected);
    }

    public Grid<StudentRow> grid() {
        return grid;
    }

    private void applyFilter() {
        applyFilterPreservingSelection(null);
    }

    private void applyFilterPreservingSelection(String selectedUsername) {
        String q = search.getValue() == null ? "" : search.getValue().trim().toLowerCase(Locale.ROOT);
        List<StudentRow> rows = q.isEmpty() ? all : all.stream()
                .filter(row -> row.name().toLowerCase(Locale.ROOT).contains(q)
                        || row.username().toLowerCase(Locale.ROOT).contains(q))
                .toList();
        empty.setVisible(rows.isEmpty());
        grid.setItems(rows);
        grid.recalculateColumnWidths();
        if (selectedUsername != null) {
            rows.stream()
                    .filter(row -> selectedUsername.equals(row.username()))
                    .findFirst()
                    .ifPresent(grid::select);
        }
        refreshActions();
    }

    private void refreshActions() {
        StudentRow selected = grid.asSingleSelect().getValue();
        boolean has = selected != null;
        card.setEnabled(has);
        boolean self = has && selected.username().equals(access.username());
        lock.setEnabled(has && !self && access.isAdmin());
        lock.setText(has && !selected.active() ? "Разблокировать" : "Заблокировать");
    }

    private void openCard(StudentRow row) {
        if (row == null || row.id() == null) {
            return;
        }
        host.getUI().ifPresent(ui -> ui.navigate(StudentDetailView.class,
                new RouteParameters("id", row.id().toString())));
    }

    private void toggleActive(StudentRow row) {
        if (row == null || row.username().equals(access.username()) || !access.isAdmin()) {
            return;
        }
        directory.setActive(row.username(), !row.active());
        reload();
    }

    private List<StudentRow> load() {
        return directory.listStudents().stream()
                .map(user -> new StudentRow(user.getId(), user.getUsername(), user.getDisplayName(),
                        Boolean.TRUE.equals(user.getActive())))
                .toList();
    }

    public record StudentRow(java.util.UUID id, String username, String name, boolean active) {
    }
}
