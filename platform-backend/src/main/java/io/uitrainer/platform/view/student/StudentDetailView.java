package io.uitrainer.platform.view.student;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.tabs.Tab;
import com.vaadin.flow.component.tabs.TabSheet;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.BeforeEnterObserver;
import com.vaadin.flow.router.Route;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.StudentDirectoryService;
import io.uitrainer.platform.service.ValidationException;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.UUID;

/** Карточка студента: профиль, группы и курсы. */
@Route(value = "students/:id", layout = MainView.class)
@ViewController(id = PlatformViews.STUDENT_DETAIL)
public class StudentDetailView extends StandardView implements BeforeEnterObserver {

    @Autowired
    private StudentDirectoryService directory;
    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private ViewNavigators viewNavigators;

    private UUID studentId;
    private User student;
    private TabSheet tabs;
    private TextField lastNameField;
    private TextField firstNameField;
    private TextField usernameField;
    private TextField phoneField;
    private Checkbox activeField;
    private Grid<GroupMember> groupsGrid;
    private Grid<StudentDirectoryService.CourseRow> coursesGrid;

    public StudentDetailView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
        getContent().setSpacing(true);
    }

    @Override
    public String getPageTitle() {
        return "Студент";
    }

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        if (!access.isAdmin() && !access.isTrainer()) {
            event.forwardTo("");
            return;
        }
        String raw = event.getRouteParameters().get("id").orElse(null);
        try {
            studentId = raw == null ? null : UUID.fromString(raw);
            student = directory.requireStudent(studentId);
            fillAll();
        } catch (RuntimeException ex) {
            event.forwardTo(StudentListView.class);
        }
    }

    @Subscribe
    public void onInit(InitEvent event) {
        H2 title = new H2("Студент");
        title.getStyle().set("margin", "0");
        tabs = new TabSheet();
        tabs.setId("studentTabs");
        tabs.setWidthFull();
        Tab profileTab = tabs.add("Профиль", profilePane());
        Tab groupsTab = tabs.add("Группы", groupsPane());
        Tab coursesTab = tabs.add("Курсы", coursesPane());
        profileTab.setId("tab-profile");
        groupsTab.setId("tab-groups");
        coursesTab.setId("tab-courses");
        tabs.addSelectedChangeListener(e -> refreshSelected());
        Button back = new Button("К списку", e -> viewNavigators.view(this, StudentListView.class).navigate());
        back.setId("backToStudents");
        getContent().add(title, tabs, back);
        getContent().expand(tabs);
        fillAll();
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        fillAll();
    }

    private void fillAll() {
        fillProfile();
        reloadGroups();
        reloadCourses();
    }

    TabSheet tabs() {
        return tabs;
    }

    private VerticalLayout profilePane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(false);
        box.setWidthFull();
        box.addClassName("uic-compact-form");

        lastNameField = field("Фамилия", "studentLastName");
        firstNameField = field("Имя", "studentFirstName");
        usernameField = field("Логин", "studentUsername");
        usernameField.setReadOnly(true);
        phoneField = field("Телефон", "studentPhone");
        phoneField.setMaxLength(64);
        activeField = new Checkbox("Активен");
        activeField.setId("studentActive");
        activeField.setReadOnly(!access.isAdmin());

        Button save = new Button("Сохранить", e -> saveProfile());
        save.setId("saveStudentProfile");
        save.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        box.add(lastNameField, firstNameField, usernameField, phoneField, activeField, save);
        return box;
    }

    private VerticalLayout groupsPane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setSizeFull();

        Button add = new Button("Добавить в группу", e -> openAddGroup());
        add.setId("addStudentGroup");
        add.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        add.setVisible(directory.canEditGroups());

        groupsGrid = new Grid<>();
        groupsGrid.setId("studentGroupsGrid");
        groupsGrid.setWidthFull();
        groupsGrid.setMinHeight("14em");
        groupsGrid.addColumn(member -> member.getGroup() == null ? "—" : member.getGroup().getName())
                .setHeader("Группа").setFlexGrow(2).setAutoWidth(true);
        groupsGrid.addComponentColumn(member -> StatusBadges.groupBadge(
                        member.getGroup() == null ? null : member.getGroup().getStatus()))
                .setHeader("Статус").setAutoWidth(true).setFlexGrow(0);
        groupsGrid.addComponentColumn(member -> {
            Button remove = new Button("Исключить", e -> removeFromGroup(member));
            remove.addThemeVariants(ButtonVariant.LUMO_ERROR, ButtonVariant.LUMO_SMALL);
            remove.setVisible(directory.canEditGroups());
            return remove;
        }).setHeader("").setWidth("10em").setFlexGrow(0);
        groupsGrid.addItemDoubleClickListener(e -> openGroup(e.getItem()));
        box.add(add, groupsGrid);
        box.expand(groupsGrid);
        return box;
    }

    private VerticalLayout coursesPane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setSizeFull();

        Button enroll = new Button("Записать на курс", e -> openEnroll());
        enroll.setId("enrollStudentCourse");
        enroll.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        enroll.setVisible(access.isAdmin());

        coursesGrid = new Grid<>();
        coursesGrid.setId("studentCoursesGrid");
        coursesGrid.setWidthFull();
        coursesGrid.setMinHeight("14em");
        coursesGrid.addColumn(StudentDirectoryService.CourseRow::title)
                .setHeader("Курс").setFlexGrow(2).setAutoWidth(true);
        coursesGrid.addColumn(StudentDirectoryService.CourseRow::source)
                .setHeader("Источник").setFlexGrow(1).setAutoWidth(true);
        coursesGrid.addComponentColumn(row -> {
            if (!row.canUnenroll() || row.enrollmentId() == null) {
                return new com.vaadin.flow.component.html.Span("");
            }
            Button unenroll = new Button("Отписать", e -> unenroll(row));
            unenroll.addThemeVariants(ButtonVariant.LUMO_ERROR, ButtonVariant.LUMO_SMALL);
            return unenroll;
        }).setHeader("").setWidth("9em").setFlexGrow(0);
        box.add(enroll, coursesGrid);
        box.expand(coursesGrid);
        return box;
    }

    private void refreshSelected() {
        if (tabs == null) {
            return;
        }
        int index = tabs.getSelectedIndex();
        if (index == 1) {
            reloadGroups();
        } else if (index == 2) {
            reloadCourses();
        } else {
            fillProfile();
        }
    }

    private void fillProfile() {
        if (studentId == null || lastNameField == null) {
            return;
        }
        student = directory.requireStudent(studentId);
        lastNameField.setValue(nullToEmpty(student.getLastName()));
        firstNameField.setValue(nullToEmpty(student.getFirstName()));
        usernameField.setValue(nullToEmpty(student.getUsername()));
        phoneField.setValue(nullToEmpty(student.getPhone()));
        activeField.setValue(Boolean.TRUE.equals(student.getActive()));
    }

    private void saveProfile() {
        try {
            directory.updateProfile(studentId, firstNameField.getValue(), lastNameField.getValue(),
                    phoneField.getValue(), activeField.getValue());
            fillProfile();
            notifySuccess("Профиль сохранен");
        } catch (ValidationException | AccessException | ConflictException ex) {
            notifyError(ex.getMessage());
        }
    }

    private void reloadGroups() {
        if (groupsGrid == null || studentId == null) {
            return;
        }
        groupsGrid.setItems(directory.groupsOf(studentId));
    }

    private void reloadCourses() {
        if (coursesGrid == null || studentId == null) {
            return;
        }
        coursesGrid.setItems(directory.coursesOf(studentId));
    }

    private void openAddGroup() {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle("Добавить в группу");
        dialog.setWidth("28em");
        ComboBox<StudyGroup> groupField = new ComboBox<>("Группа");
        groupField.setId("studentGroupPicker");
        groupField.setWidthFull();
        groupField.setItems(directory.availableGroups(studentId));
        groupField.setItemLabelGenerator(group -> group.getName() == null ? "" : group.getName());
        dialog.add(groupField);
        Button cancel = new Button("Отмена", e -> dialog.close());
        Button confirm = new Button("Добавить", e -> {
            StudyGroup selected = groupField.getValue();
            if (selected == null) {
                notifyError("Выберите группу");
                return;
            }
            try {
                directory.addToGroup(studentId, selected.getId());
                dialog.close();
                reloadGroups();
                reloadCourses();
                notifySuccess("Студент добавлен в группу");
            } catch (AccessException | ConflictException | ValidationException ex) {
                notifyError(ex.getMessage());
            }
        });
        confirm.setId("confirmAddStudentGroup");
        confirm.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        dialog.getFooter().add(cancel, confirm);
        dialog.open();
    }

    private void removeFromGroup(GroupMember member) {
        try {
            directory.removeFromGroup(member.getId());
            reloadGroups();
            reloadCourses();
            notifySuccess("Студент исключен из группы");
        } catch (AccessException | ValidationException ex) {
            notifyError(ex.getMessage());
        }
    }

    private void openGroup(GroupMember member) {
        if (member == null || member.getGroup() == null) {
            return;
        }
        viewNavigators.detailView(this, StudyGroup.class)
                .editEntity(member.getGroup())
                .withBackwardNavigation(true)
                .navigate();
    }

    private void openEnroll() {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle("Записать на курс");
        dialog.setWidth("28em");
        ComboBox<Course> courseField = new ComboBox<>("Курс");
        courseField.setId("studentCoursePicker");
        courseField.setWidthFull();
        courseField.setItems(directory.enrollableCourses(studentId));
        courseField.setItemLabelGenerator(course -> course.getTitle() == null ? "" : course.getTitle());
        dialog.add(courseField);
        Button cancel = new Button("Отмена", e -> dialog.close());
        Button confirm = new Button("Записать", e -> {
            Course selected = courseField.getValue();
            if (selected == null) {
                notifyError("Выберите курс");
                return;
            }
            try {
                directory.enroll(studentId, selected.getId());
                dialog.close();
                reloadCourses();
                notifySuccess("Студент записан на курс");
            } catch (AccessException | ValidationException ex) {
                notifyError(ex.getMessage());
            }
        });
        confirm.setId("confirmEnrollStudentCourse");
        confirm.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        dialog.getFooter().add(cancel, confirm);
        dialog.open();
    }

    private void unenroll(StudentDirectoryService.CourseRow row) {
        try {
            directory.unenroll(row.enrollmentId());
            reloadCourses();
            notifySuccess("Студент отписан от курса");
        } catch (AccessException | ValidationException ex) {
            notifyError(ex.getMessage());
        }
    }

    private static TextField field(String label, String id) {
        TextField field = new TextField(label);
        field.setId(id);
        field.setWidth("24em");
        return field;
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    private static void notifySuccess(String text) {
        Notification.show(text, 4000, Notification.Position.TOP_CENTER)
                .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
    }

    private static void notifyError(String text) {
        String message = text == null || text.isBlank() ? "Не удалось выполнить действие" : text;
        Notification.show(message, 5000, Notification.Position.TOP_CENTER)
                .addThemeVariants(NotificationVariant.LUMO_ERROR);
    }
}
