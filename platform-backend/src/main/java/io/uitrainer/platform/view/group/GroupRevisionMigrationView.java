package io.uitrainer.platform.view.group;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.component.html.H3;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.radiobutton.RadioButtonGroup;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.BeforeEnterObserver;
import com.vaadin.flow.router.Route;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.LessonChangeType;
import io.uitrainer.platform.entity.MigrationDecision;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.GroupRevisionMigrationService;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Мастер перевода группы на другую опубликованную редакцию курса. */
@Route(value = "group-revision-migration", layout = MainView.class)
@ViewController(id = PlatformViews.GROUP_REVISION_MIGRATION)
public class GroupRevisionMigrationView extends StandardView implements BeforeEnterObserver {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private GroupRevisionMigrationService migrations;
    @Autowired
    private CurrentUserAccess access;

    private final Span currentRevisionLabel = new Span();
    private final ComboBox<CourseRevision> targetField = new ComboBox<>("Целевая опубликованная редакция");
    private final Grid<LessonRow> lessonGrid = new Grid<>();
    private final ComboBox<LessonRow> updatedLessonField = new ComboBox<>("Обновлённый урок");
    private final Grid<StudentRow> studentGrid = new Grid<>();
    private final Span previewLabel = new Span();
    private final Button applyButton = new Button("Применить миграцию");
    private final VerticalLayout wizard = new VerticalLayout();

    private UUID groupCourseId;
    private GroupCourse line;
    private GroupRevisionMigrationService.RevisionDiff diff;
    private final Map<UUID, MigrationDecision> perLessonDefaults = new LinkedHashMap<>();
    private final Map<GroupRevisionMigrationService.StudentLessonKey, MigrationDecision> perStudentOverrides =
            new LinkedHashMap<>();
    private final Map<GroupRevisionMigrationService.StudentLessonKey, StudentRow> studentRows = new LinkedHashMap<>();

    public GroupRevisionMigrationView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
        getContent().setSpacing(true);
    }

    @Override
    public String getPageTitle() {
        return "Перевод на новую редакцию";
    }

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        String raw = event.getLocation().getQueryParameters().getParameters()
                .getOrDefault("groupCourseId", List.of())
                .stream()
                .findFirst()
                .orElse(null);
        groupCourseId = parseUuid(raw);
    }

    @Override
    protected void onAttach(com.vaadin.flow.component.AttachEvent attachEvent) {
        super.onAttach(attachEvent);
        if (wizard.getComponentCount() == 0) {
            buildLayout();
        }
        loadLine();
    }

    private void buildLayout() {
        H2 title = new H2("Перевод группы на новую редакцию");
        title.getStyle().set("margin", "0");
        Span lead = new Span("Сравните текущий состав с опубликованной редакцией, выберите зачёт или пересдачу "
                + "по обновленным урокам и при необходимости задайте исключения для отдельных студентов.");
        lead.getStyle().set("color", "var(--lumo-secondary-text-color)");

        currentRevisionLabel.getStyle().set("font-weight", "600");
        targetField.setWidth("22em");
        targetField.setItemLabelGenerator(this::revisionLabel);
        targetField.addValueChangeListener(e -> reloadDiff());

        H3 step1 = new H3("1. Выбор редакции");
        H3 step2 = new H3("2. Решения по урокам");
        H3 step3 = new H3("3. Исключения по студентам");

        lessonGrid.addColumn(LessonRow::orderLabel).setHeader("№").setAutoWidth(true);
        lessonGrid.addColumn(LessonRow::title).setHeader("Урок").setFlexGrow(1);
        lessonGrid.addColumn(LessonRow::changeLabel).setHeader("Изменение").setAutoWidth(true);
        lessonGrid.addColumn(LessonRow::versionsLabel).setHeader("Версии").setAutoWidth(true);
        lessonGrid.addColumn(LessonRow::completedCount).setHeader("Сдали старую версию").setAutoWidth(true);
        lessonGrid.addComponentColumn(this::decisionField).setHeader("Решение").setAutoWidth(true);
        lessonGrid.setWidthFull();
        lessonGrid.setAllRowsVisible(true);

        updatedLessonField.setWidth("22em");
        updatedLessonField.setItemLabelGenerator(LessonRow::title);
        updatedLessonField.addValueChangeListener(e -> refreshStudentGrid());

        studentGrid.addColumn(StudentRow::displayName).setHeader("Студент").setFlexGrow(1);
        studentGrid.addColumn(StudentRow::username).setHeader("Логин").setAutoWidth(true);
        studentGrid.addColumn(row -> row.score() == null ? "—" : row.score() + "%").setHeader("Балл").setAutoWidth(true);
        studentGrid.addComponentColumn(this::overrideField).setHeader("Решение").setAutoWidth(true);
        studentGrid.setWidthFull();
        studentGrid.setAllRowsVisible(true);

        previewLabel.getStyle().set("font-weight", "600");
        applyButton.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        applyButton.addClickListener(e -> applyMigration());
        applyButton.setVisible(access.isAdmin() || access.isTrainer());

        HorizontalLayout revisionRow = new HorizontalLayout(currentRevisionLabel, targetField);
        revisionRow.setAlignItems(FlexComponent.Alignment.END);
        revisionRow.getStyle().set("flex-wrap", "wrap");

        wizard.setPadding(false);
        wizard.setSpacing(true);
        wizard.setWidthFull();
        wizard.add(title, lead, step1, revisionRow, step2, lessonGrid, step3, updatedLessonField, studentGrid,
                previewLabel, applyButton);
        getContent().add(wizard);
    }

    private void loadLine() {
        perLessonDefaults.clear();
        perStudentOverrides.clear();
        studentRows.clear();
        diff = null;
        if (groupCourseId == null) {
            Notification.show("Не задан курс группы", 4000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
            applyButton.setEnabled(false);
            return;
        }
        try {
            line = dataManager.load(GroupCourse.class)
                    .id(groupCourseId)
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                            .add("course", FetchPlan.BASE)
                            .add("group", FetchPlan.BASE)
                            .add("courseRevision", FetchPlan.BASE))
                    .one();
            CourseRevision pinned = line.getCourseRevision();
            currentRevisionLabel.setText(pinned == null
                    ? "Сейчас: без закрепления (живая редакция курса)"
                    : "Сейчас: " + revisionLabel(pinned));
            List<CourseRevision> targets = migrations.publishedTargets(line);
            targetField.setItems(targets);
            if (!targets.isEmpty()) {
                targetField.setValue(targets.get(0));
            } else {
                previewLabel.setText("Нет другой опубликованной редакции для перевода.");
                applyButton.setEnabled(false);
            }
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
            applyButton.setEnabled(false);
        }
    }

    private void reloadDiff() {
        CourseRevision target = targetField.getValue();
        if (line == null || target == null) {
            lessonGrid.setItems(List.of());
            studentGrid.setItems(List.of());
            return;
        }
        try {
            diff = migrations.diffRevisions(line, target);
            List<LessonRow> rows = new ArrayList<>();
            perLessonDefaults.clear();
            perStudentOverrides.clear();
            studentRows.clear();
            for (GroupRevisionMigrationService.LessonDiff lesson : diff.lessons()) {
                LessonRow row = LessonRow.from(lesson);
                rows.add(row);
                if (lesson.changeType() == LessonChangeType.UPDATED) {
                    perLessonDefaults.put(lesson.lessonId(), MigrationDecision.CREDIT);
                    for (GroupRevisionMigrationService.StudentPass student : lesson.completedStudents()) {
                        GroupRevisionMigrationService.StudentLessonKey key =
                                new GroupRevisionMigrationService.StudentLessonKey(student.studentId(), lesson.lessonId());
                        studentRows.put(key, StudentRow.from(lesson.lessonId(), student));
                    }
                }
            }
            lessonGrid.setItems(rows);
            List<LessonRow> updated = rows.stream()
                    .filter(row -> row.changeType() == LessonChangeType.UPDATED)
                    .toList();
            updatedLessonField.setItems(updated);
            updatedLessonField.setValue(updated.isEmpty() ? null : updated.get(0));
            refreshStudentGrid();
            refreshPreview();
            applyButton.setEnabled((access.isAdmin() || access.isTrainer()) && target != null);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
            applyButton.setEnabled(false);
        }
    }

    private RadioButtonGroup<MigrationDecision> decisionField(LessonRow row) {
        RadioButtonGroup<MigrationDecision> field = new RadioButtonGroup<>();
        if (row.changeType() != LessonChangeType.UPDATED) {
            field.setVisible(false);
            return field;
        }
        field.setItems(MigrationDecision.CREDIT, MigrationDecision.RETAKE);
        field.setItemLabelGenerator(decision -> decision == MigrationDecision.CREDIT ? "Зачесть" : "Пересдать");
        field.setValue(perLessonDefaults.getOrDefault(row.lessonId(), MigrationDecision.CREDIT));
        field.addValueChangeListener(e -> {
            if (e.getValue() != null) {
                perLessonDefaults.put(row.lessonId(), e.getValue());
                refreshPreview();
            }
        });
        return field;
    }

    private ComboBox<OverrideChoice> overrideField(StudentRow row) {
        ComboBox<OverrideChoice> field = new ComboBox<>();
        field.setItems(OverrideChoice.values());
        field.setItemLabelGenerator(OverrideChoice::label);
        field.setValue(row.choice());
        field.setWidth("14em");
        field.addValueChangeListener(e -> {
            OverrideChoice choice = e.getValue() == null ? OverrideChoice.RULE : e.getValue();
            row.setChoice(choice);
            GroupRevisionMigrationService.StudentLessonKey key =
                    new GroupRevisionMigrationService.StudentLessonKey(row.studentId(), row.lessonId());
            if (choice == OverrideChoice.RULE) {
                perStudentOverrides.remove(key);
            } else {
                perStudentOverrides.put(key, choice.decision());
            }
            refreshPreview();
        });
        return field;
    }

    private void refreshStudentGrid() {
        LessonRow selected = updatedLessonField.getValue();
        if (selected == null) {
            studentGrid.setItems(List.of());
            return;
        }
        List<StudentRow> rows = studentRows.values().stream()
                .filter(row -> selected.lessonId().equals(row.lessonId()))
                .toList();
        studentGrid.setItems(rows);
    }

    private void refreshPreview() {
        CourseRevision target = targetField.getValue();
        if (line == null || target == null) {
            previewLabel.setText("");
            return;
        }
        try {
            GroupRevisionMigrationService.MigrationPreview preview =
                    migrations.previewMigration(line, target, perLessonDefaults, perStudentOverrides);
            previewLabel.setText(preview.summaryText());
        } catch (RuntimeException ex) {
            previewLabel.setText(ex.getMessage());
        }
    }

    private void applyMigration() {
        CourseRevision target = targetField.getValue();
        if (line == null || target == null) {
            return;
        }
        try {
            migrations.migrateGroupCourse(line, target, perLessonDefaults, perStudentOverrides, access.username());
            Notification.show("Группа переведена на " + revisionLabel(target), 4000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
            loadLine();
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 5000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
        }
    }

    private String revisionLabel(CourseRevision revision) {
        if (revision == null) {
            return "—";
        }
        String label = revision.getRevisionNumber() == null ? "Редакция" : "v" + revision.getRevisionNumber();
        if (revision.getStatus() != null) {
            label += " · " + switch (revision.getStatus()) {
                case DRAFT -> "черновик";
                case REVIEW -> "на проверке";
                case PUBLISHED -> "опубликована";
                case ARCHIVED -> "архив";
            };
        }
        return label;
    }

    private static UUID parseUuid(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private enum OverrideChoice {
        RULE("По правилу урока", null),
        CREDIT("Зачесть", MigrationDecision.CREDIT),
        RETAKE("Пересдать", MigrationDecision.RETAKE);

        private final String label;
        private final MigrationDecision decision;

        OverrideChoice(String label, MigrationDecision decision) {
            this.label = label;
            this.decision = decision;
        }

        String label() {
            return label;
        }

        MigrationDecision decision() {
            return decision;
        }
    }

    private record LessonRow(UUID lessonId, int sortOrder, String title, LessonChangeType changeType,
                             Integer oldVersionNo, Integer newVersionNo, int completedCount) {
        static LessonRow from(GroupRevisionMigrationService.LessonDiff lesson) {
            return new LessonRow(lesson.lessonId(), lesson.sortOrder(), lesson.title(), lesson.changeType(),
                    lesson.oldVersionNo(), lesson.newVersionNo(), lesson.completedCount());
        }

        String orderLabel() {
            return changeType == LessonChangeType.REMOVED ? "—" : Integer.toString(sortOrder);
        }

        String changeLabel() {
            return switch (changeType) {
                case UNCHANGED -> "Без изменений";
                case UPDATED -> "Обновлён";
                case ADDED -> "Добавлен";
                case REMOVED -> "Удалён";
            };
        }

        String versionsLabel() {
            String from = oldVersionNo == null ? "—" : "v" + oldVersionNo;
            String to = newVersionNo == null ? "—" : "v" + newVersionNo;
            return from + " → " + to;
        }
    }

    private static final class StudentRow {
        private final UUID studentId;
        private final UUID lessonId;
        private final String displayName;
        private final String username;
        private final Integer score;
        private OverrideChoice choice = OverrideChoice.RULE;

        private StudentRow(UUID studentId, UUID lessonId, String displayName, String username, Integer score) {
            this.studentId = studentId;
            this.lessonId = lessonId;
            this.displayName = displayName;
            this.username = username;
            this.score = score;
        }

        static StudentRow from(UUID lessonId, GroupRevisionMigrationService.StudentPass student) {
            return new StudentRow(student.studentId(), lessonId, student.displayName(), student.username(),
                    student.score());
        }

        UUID studentId() {
            return studentId;
        }

        UUID lessonId() {
            return lessonId;
        }

        String displayName() {
            return displayName;
        }

        String username() {
            return username;
        }

        Integer score() {
            return score;
        }

        OverrideChoice choice() {
            return choice;
        }

        void setChoice(OverrideChoice choice) {
            this.choice = choice == null ? OverrideChoice.RULE : choice;
        }
    }
}
