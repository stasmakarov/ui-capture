package io.uitrainer.platform.view.lesson;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.confirmdialog.ConfirmDialog;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.grid.GridVariant;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.icon.VaadinIcon;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.router.Route;
import io.jmix.core.DataManager;
import io.jmix.core.FluentLoader;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.LessonCopyService;
import io.uitrainer.platform.service.LessonPreviewService;
import io.uitrainer.platform.view.main.MainView;
import io.uitrainer.platform.view.studio.StudioLaunch;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;

import java.util.List;

/** Список уроков: фильтр по статусу, «Записать в студии». */
@Route(value = "lessons", layout = MainView.class)
@ViewController(id = PlatformViews.LESSON_LIST)
public class LessonListView extends StandardView {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private StudioLaunch studioLaunch;
    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private LessonCopyService lessonCopy;
    @Autowired
    private LessonPreviewService lessonPreview;
    @Value("${uitrainer.portal.url:}")
    private String portalUrl;

    private final Grid<Lesson> grid = new Grid<>(Lesson.class, false);
    private final ComboBox<LessonStatus> statusFilter = new ComboBox<>("Статус");
    private final ComboBox<Course> courseField = new ComboBox<>("Курс для записи");

    public LessonListView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
    }

    @Override
    public String getPageTitle() {
        return "Уроки";
    }

    @io.jmix.flowui.view.Subscribe
    public void onInit(InitEvent event) {
        statusFilter.setItems(LessonStatus.values());
        statusFilter.setItemLabelGenerator(StatusBadges::label);
        statusFilter.setClearButtonVisible(true);
        statusFilter.setPlaceholder("Все");
        statusFilter.setId("statusFilter");
        statusFilter.addValueChangeListener(e -> reload());

        HorizontalLayout toolbar = new HorizontalLayout(statusFilter);
        toolbar.setWidthFull();
        toolbar.setDefaultVerticalComponentAlignment(FlexComponent.Alignment.END);

        if (access.isTrainer() || access.isAdmin()) {
            List<Course> courses = dataManager.load(Course.class).query("select c from uic_Course c order by c.title").list();
            courseField.setItems(courses);
            courseField.setItemLabelGenerator(Course::getTitle);
            courseField.setWidth("22em");
            courseField.setId("courseField");
            if (!courses.isEmpty()) courseField.setValue(courses.get(0));
            Button record = new Button("Записать в студии", VaadinIcon.CIRCLE.create(), e -> launchStudio(false));
            record.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
            record.setId("recordInStudio");
            Button fallback = new Button("Студия уже открыта на этом компьютере", e -> launchStudio(true));
            fallback.addThemeVariants(ButtonVariant.LUMO_TERTIARY);
            fallback.setId("recordInStudioLocal");
            toolbar.add(courseField, record, fallback);
            Button duplicate = new Button("Дублировать", VaadinIcon.COPY.create(), e -> confirmDuplicate());
            duplicate.setId("duplicateLesson");
            toolbar.add(duplicate);
        }
        Button preview = new Button("Превью", VaadinIcon.EYE.create(), e -> openPreview());
        preview.setId("previewLesson");
        preview.setEnabled(false);
        grid.addSelectionListener(e -> preview.setEnabled(
                e.getFirstSelectedItem().map(lesson -> lesson.getCurrentVersion() != null).orElse(false)));
        toolbar.add(preview);
        Button refresh = new Button("Обновить", VaadinIcon.REFRESH.create(), e -> reload());
        refresh.setId("refreshLessons");
        toolbar.add(refresh);

        grid.addColumn(Lesson::getTitle).setHeader("Урок").setFlexGrow(3).setSortable(true);
        grid.addColumn(Lesson::getExternalId).setHeader("id урока").setFlexGrow(2);
        grid.addColumn(l -> l.getAuthor() == null ? "" : l.getAuthor().getDisplayName()).setHeader("Автор").setFlexGrow(2);
        grid.addComponentColumn(l -> {
            if (io.uitrainer.platform.service.LessonLifecycleService.hasUnpublishedVersion(l)) {
                HorizontalLayout row = new HorizontalLayout(StatusBadges.badge(l.getStatus()), new Span("есть новая версия"));
                row.setPadding(false);
                row.setSpacing(true);
                return row;
            }
            return StatusBadges.badge(l.getStatus());
        }).setHeader("Статус").setFlexGrow(1);
        grid.addColumn(l -> l.getCurrentVersion() == null ? "" : "v" + l.getCurrentVersion().getVersionNo()).setHeader("Версия").setFlexGrow(0).setWidth("6em");
        grid.addColumn(l -> l.getCourse() == null ? "" : l.getCourse().getTitle()).setHeader("Курс").setFlexGrow(2);
        grid.addColumn(l -> StatusBadges.date(l.getCreatedDate())).setHeader("Создан").setFlexGrow(1);
        grid.addThemeVariants(GridVariant.LUMO_ROW_STRIPES);
        grid.setSizeFull();
        grid.setId("lessonsGrid");
        grid.setSelectionMode(Grid.SelectionMode.SINGLE);
        grid.addItemClickListener(e -> openLesson(e.getItem()));

        getContent().add(toolbar, grid);
        reload();
    }

    private void openPreview() {
        Lesson selected = grid.asSingleSelect().getValue();
        LessonPortalPreview.open(lessonPreview, portalUrl, selected,
                selected == null ? null : selected.getCurrentVersion());
    }

    private void openLesson(Lesson lesson) {
        if (access.isStudent() && !access.isTrainer() && !access.isReviewer() && !access.isAdmin()) {
            if (lesson.getPublishedVersion() != null) {
                getUI().ifPresent(ui -> ui.navigate("lessons/preview/" + lesson.getPublishedVersion().getId()));
            }
            return;
        }
        getUI().ifPresent(ui -> ui.navigate("lessons/" + lesson.getId()));
    }

    private void reload() {
        LessonStatus status = statusFilter.getValue();
        String query = "select l from uic_Lesson l" + (status == null ? "" : " where l.status = :status") + " order by l.createdDate desc";
        FluentLoader.ByQuery<Lesson> loader = dataManager.load(Lesson.class).query(query)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("author", "_base").add("course", "_base")
                        .add("currentVersion", "_base").add("publishedVersion", "_base"));
        if (status != null) loader.parameter("status", status.getId());
        grid.setItems(loader.list());
    }

    private void confirmDuplicate() {
        Lesson selected = grid.asSingleSelect().getValue();
        if (selected == null) {
            Notification.show("Выберите урок, который нужно дублировать", 4000, Notification.Position.MIDDLE);
            return;
        }
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Дублировать урок");
        dialog.setText("Создать черновик «" + selected.getTitle() + " (копия)»? Файлы копии будут сохранены отдельно.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Дублировать");
        dialog.addConfirmListener(e -> doDuplicate(selected));
        dialog.open();
    }

    private void doDuplicate(Lesson selected) {
        try {
            Lesson copy = lessonCopy.duplicate(selected.getId());
            Notification.show("Создан черновик «" + copy.getTitle() + "»", 3000, Notification.Position.BOTTOM_END)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
            reload();
            getUI().ifPresent(ui -> ui.navigate("lessons/" + copy.getId()));
        } catch (RuntimeException e) {
            Notification.show(e.getMessage(), 5000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
        }
    }

    private void launchStudio(boolean forceFallback) {
        Course course = courseField.getValue();
        studioLaunch.launch(this, forceFallback, course == null ? null : course.getId());
    }
}
