package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.confirmdialog.ConfirmDialog;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.html.H4;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.data.renderer.ComponentRenderer;
import com.vaadin.flow.router.Route;
import io.jmix.core.DataManager;
import io.jmix.core.EntityStates;
import io.jmix.flowui.DialogWindows;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.kit.action.Action;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.model.CollectionChangeType;
import io.jmix.flowui.model.CollectionContainer;
import io.jmix.flowui.model.InstanceLoader;
import io.jmix.flowui.view.DialogWindow;
import io.jmix.flowui.view.EditedEntityContainer;
import io.jmix.flowui.view.StandardDetailView;
import io.jmix.flowui.view.StandardOutcome;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.Target;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CourseConfidentiality;
import io.uitrainer.platform.service.CourseLifecycleService;
import io.uitrainer.platform.service.CoursePublishPlan;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.CourseTeacherAccessService;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.LessonOrderService;
import io.uitrainer.platform.service.LessonPreviewService;
import io.uitrainer.platform.service.SortOrders;
import io.uitrainer.platform.view.lesson.LessonPortalPreview;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import io.uitrainer.platform.view.studio.StudioLaunch;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Route(value = "courses/:id", layout = MainView.class)
@ViewController(id = PlatformViews.COURSE_DETAIL)
@ViewDescriptor(path = "course-detail-view.xml")
@EditedEntityContainer("courseDc")
public class CourseDetailView extends StandardDetailView<Course> {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private EntityStates entityStates;
    @Autowired
    private StudioLaunch studioLaunch;
    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private LessonOrderService lessonOrder;
    @Autowired
    private CourseAccessService courseAccess;
    @Autowired
    private CourseRevisionService courseRevisions;
    @Autowired
    private CourseLifecycleService courseLifecycle;
    @Autowired
    private LessonLifecycleService lessonLifecycle;
    @Autowired
    private CourseTeacherAccessService teacherAccess;
    @Autowired
    private DialogWindows dialogWindows;
    @Autowired
    private LessonPreviewService lessonPreview;
    @Value("${uitrainer.portal.url:}")
    private String portalUrl;

    @ViewComponent
    private JmixButton recordInStudio;
    @ViewComponent
    private JmixButton recordInStudioLocal;
    @ViewComponent
    private JmixButton saveAndCloseButton;
    @ViewComponent
    private DataGrid<Lesson> lessonsDataGrid;
    @ViewComponent
    private CollectionContainer<Lesson> lessonsDc;
    @ViewComponent
    private InstanceLoader<Course> courseDl;
    @ViewComponent
    private JmixButton moveUpButton;
    @ViewComponent
    private JmixButton moveDownButton;
    @ViewComponent
    private JmixButton previewLessonButton;
    @ViewComponent
    private JmixButton publishLessonButton;
    @ViewComponent
    private JmixButton unpublishLessonButton;
    @ViewComponent
    private io.jmix.flowui.component.radiobuttongroup.JmixRadioButtonGroup<Boolean> containsSensitiveDataField;
    @ViewComponent
    private DataGrid<CourseRevision> revisionsDataGrid;
    @ViewComponent
    private CollectionContainer<CourseRevision> revisionsDc;
    @ViewComponent
    private io.jmix.flowui.model.CollectionLoader<CourseRevision> revisionsDl;
    @ViewComponent
    private JmixButton createRevisionDraftButton;
    @ViewComponent
    private JmixButton editRevisionDraftButton;
    @ViewComponent
    private JmixButton publishRevisionButton;
    @ViewComponent
    private JmixButton archiveRevisionButton;
    @ViewComponent
    private Span statusBadge;
    @ViewComponent
    private Span statusHint;
    @ViewComponent
    private JmixButton publishCourseButton;
    @ViewComponent
    private JmixButton publishUpdateButton;
    @ViewComponent
    private JmixButton unpublishCourseButton;
    @ViewComponent
    private JmixButton archiveCourseButton;
    @ViewComponent
    private JmixButton restoreCourseButton;
    @ViewComponent
    private Checkbox availableToAllTeachersField;
    @ViewComponent
    private DataGrid<CourseTeacherRow> teachersDataGrid;
    @ViewComponent
    private CollectionContainer<CourseTeacherRow> teachersDc;
    @ViewComponent
    private JmixButton addTeacherButton;
    @ViewComponent
    private JmixButton removeTeacherButton;
    @ViewComponent
    private JmixButton assignOwnerButton;

    private boolean rearrangingLessons;
    private boolean applyingTeachers;

    @Subscribe
    public void onInit(InitEvent event) {
        recordInStudio.setVisible(false);
        recordInStudioLocal.setVisible(false);
        recordInStudio.addClickListener(e -> record(false));
        recordInStudioLocal.addClickListener(e -> record(true));
        moveUpButton.addClickListener(e -> moveLesson(-1));
        moveDownButton.addClickListener(e -> moveLesson(1));
        previewLessonButton.addClickListener(e -> openLessonPreview());
        publishLessonButton.addClickListener(e -> publishSelectedLesson());
        unpublishLessonButton.addClickListener(e -> confirmUnpublishSelectedLesson());
        lessonsDataGrid.addSelectionListener(e -> {
            refreshMoveButtons();
            refreshPreviewButton();
            refreshLessonActionButtons();
        });
        var lessonStatusColumn = lessonsDataGrid.getColumnByKey("status");
        if (lessonStatusColumn != null) {
            lessonsDataGrid.removeColumn(lessonStatusColumn);
        }
        lessonsDataGrid.addComponentColumn(lesson -> StatusBadges.badge(lesson.getStatus()))
                .setHeader("Статус")
                .setKey("statusBadge")
                .setAutoWidth(true);
        containsSensitiveDataField.setItems(List.of(Boolean.TRUE, Boolean.FALSE));
        containsSensitiveDataField.setItemLabelGenerator(value -> Boolean.TRUE.equals(value) ? "Да" : "Нет");
        revisionsDl.setParameter("courseId", new UUID(0L, 0L));
        createRevisionDraftButton.addClickListener(e -> createRevisionDraft());
        editRevisionDraftButton.addClickListener(e -> openSelectedRevision());
        publishRevisionButton.addClickListener(e -> publishSelectedRevision());
        archiveRevisionButton.addClickListener(e -> archiveSelectedRevision());
        revisionsDataGrid.addSelectionListener(e -> refreshRevisionButtons());
        revisionsDataGrid.addItemDoubleClickListener(e -> openRevision(e.getItem()));
        revisionsDataGrid.addComponentColumn(revision -> StatusBadges.revisionBadge(revision.getStatus()))
                .setHeader("Статус")
                .setKey("statusBadge")
                .setAutoWidth(true);
        revisionsDataGrid.addColumn(revision -> courseRevisions.lessonCount(revision.getId()))
                .setHeader("Уроков")
                .setKey("lessonCount")
                .setAutoWidth(true);
        revisionsDataGrid.addColumn(revision -> courseRevisions.pinnedGroupCount(revision.getId()))
                .setHeader("Групп")
                .setKey("pinnedGroups")
                .setAutoWidth(true);
        revisionsDataGrid.addColumn(revision -> revision.getRevisionNumber() == null
                        ? "" : "v" + revision.getRevisionNumber())
                .setHeader("Редакция")
                .setKey("revisionLabel")
                .setAutoWidth(true);
        publishCourseButton.addClickListener(e -> startCoursePublish(false));
        publishUpdateButton.addClickListener(e -> startCoursePublish(true));
        unpublishCourseButton.addClickListener(e -> runLifecycle(() -> courseLifecycle.unpublish(getEditedEntity()),
                "Публикация курса отменена"));
        archiveCourseButton.addClickListener(e -> runLifecycle(() -> courseLifecycle.archive(getEditedEntity()),
                "Курс переведён в архив"));
        restoreCourseButton.addClickListener(e -> runLifecycle(() -> courseLifecycle.restoreToDraft(getEditedEntity()),
                "Курс восстановлен в черновик"));
        addTeacherButton.addClickListener(e -> addTeacher());
        removeTeacherButton.addClickListener(e -> removeTeacher());
        assignOwnerButton.addClickListener(e -> assignOrChangeOwner());
        teachersDataGrid.addSelectionListener(e -> refreshTeacherButtons());
        teachersDataGrid.addColumn(CourseTeacherRow::trainerLabel)
                .setHeader("Преподаватель")
                .setKey("trainerLabel")
                .setAutoWidth(true)
                .setFlexGrow(1);
        teachersDataGrid.addColumn(new ComponentRenderer<>(row -> ownerCheckbox(row)))
                .setHeader("Владелец")
                .setKey("ownerFlag")
                .setAutoWidth(true);
        teachersDataGrid.addColumn(new ComponentRenderer<>(row -> coauthorCheckbox(row)))
                .setHeader("Соавтор")
                .setKey("coauthorFlag")
                .setAutoWidth(true);
        statusHint.getStyle().set("color", "var(--lumo-secondary-text-color)");
    }

    @Subscribe
    public void onInitEntity(InitEntityEvent<Course> event) {
        event.getEntity().setOwner(currentUser());
        event.getEntity().setSharing(CourseSharing.NONE);
        event.getEntity().setPublicAccess(false);
        event.getEntity().setStatus(CourseStatus.DRAFT);
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        Course course = getEditedEntity();
        boolean editor = courseAccess.canEdit(course);
        boolean archived = course.getStatus() == CourseStatus.ARCHIVED;
        boolean manage = courseAccess.canManageAccess(course) && !archived;
        refreshStatusUi();
        reloadTeachers();
        if (!editor || archived) {
            setReadOnly(true);
            saveAndCloseButton.setVisible(editor && !archived);
            hideLessonMutations();
            hideRevisionMutations();
            hideTeacherMutations();
            reloadRevisions();
            refreshLifecycleButtons();
            refreshPreviewButton();
            refreshLessonActionButtons();
            return;
        }
        availableToAllTeachersField.setReadOnly(!manage);
        if (!manage) {
            hideTeacherMutations();
        }
        recordInStudio.setVisible(true);
        recordInStudioLocal.setVisible(true);
        publishLessonButton.setVisible(true);
        unpublishLessonButton.setVisible(true);
        moveUpButton.setVisible(true);
        moveDownButton.setVisible(true);
        refreshMoveButtons();
        refreshPreviewButton();
        refreshLessonActionButtons();
        reloadRevisions();
        refreshRevisionButtons();
        refreshLifecycleButtons();
        refreshTeacherButtons();
    }

    @Subscribe
    public void onBeforeSave(BeforeSaveEvent event) {
        if (!CourseConfidentiality.isChosen(getEditedEntity().getContainsSensitiveData())) {
            event.preventSave();
            Notification.show(CourseConfidentiality.REQUIRED_MESSAGE, 4000, Notification.Position.MIDDLE);
            return;
        }
        if (getEditedEntity().getStatus() == CourseStatus.ARCHIVED) {
            event.preventSave();
            Notification.show(CourseLifecycleService.ARCHIVED_READ_ONLY, 4000, Notification.Position.MIDDLE);
            return;
        }
        List<Lesson> ordered = SortOrders.sorted(lessonsDc.getMutableItems(), Lesson::getSortOrder);
        SortOrders.normalize(ordered, Lesson::setSortOrder);
        replaceLessons(ordered);
        teacherAccess.apply(getEditedEntity(), teachersDc.getItems(),
                Boolean.TRUE.equals(availableToAllTeachersField.getValue()));
    }

    @Subscribe(id = "lessonsDc", target = Target.DATA_CONTAINER)
    public void onLessonsDcCollectionChange(CollectionContainer.CollectionChangeEvent<Lesson> event) {
        if (rearrangingLessons) {
            return;
        }
        if (event.getChangeType() == CollectionChangeType.REMOVE_ITEMS) {
            List<Lesson> ordered = SortOrders.sorted(lessonsDc.getMutableItems(), Lesson::getSortOrder);
            SortOrders.normalize(ordered, Lesson::setSortOrder);
            replaceLessons(ordered);
        }
        refreshMoveButtons();
        refreshPreviewButton();
        refreshLessonActionButtons();
        refreshLifecycleButtons();
    }

    private void moveLesson(int delta) {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        List<Lesson> ordered = SortOrders.sorted(lessonsDc.getMutableItems(), Lesson::getSortOrder);
        if (!lessonOrder.reorder(ordered, selected, delta)) {
            return;
        }
        replaceLessons(ordered);
        lessonsDataGrid.select(selected);
        refreshMoveButtons();
    }

    private void replaceLessons(List<Lesson> ordered) {
        rearrangingLessons = true;
        try {
            List<Lesson> mutable = lessonsDc.getMutableItems();
            mutable.clear();
            mutable.addAll(ordered);
        } finally {
            rearrangingLessons = false;
        }
    }

    private void refreshMoveButtons() {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        List<Lesson> ordered = selected == null
                ? List.of()
                : SortOrders.sorted(new ArrayList<>(lessonsDc.getItems()), Lesson::getSortOrder);
        int index = selected == null ? -1 : ordered.indexOf(selected);
        boolean editor = canMutateContent();
        moveUpButton.setEnabled(editor && index > 0);
        moveDownButton.setEnabled(editor && index >= 0 && index < ordered.size() - 1);
        refreshPreviewButton();
        refreshLessonActionButtons();
    }

    private void refreshPreviewButton() {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        previewLessonButton.setEnabled(selected != null && selected.getCurrentVersion() != null);
    }

    private void openLessonPreview() {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        LessonPortalPreview.open(lessonPreview, portalUrl, selected,
                selected == null ? null : selected.getCurrentVersion());
    }

    private void refreshLessonActionButtons() {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        boolean editor = canMutateContent();
        boolean canPublish = editor && selected != null
                && selected.getStatus() == LessonStatus.DRAFT
                && selected.getCurrentVersion() != null;
        boolean canUnpublish = editor && selected != null
                && selected.getStatus() == LessonStatus.PUBLISHED;
        publishLessonButton.setEnabled(canPublish);
        unpublishLessonButton.setEnabled(canUnpublish);
    }

    private void hideLessonMutations() {
        for (String id : new String[]{"createAction", "editAction", "removeAction"}) {
            Action action = lessonsDataGrid.getAction(id);
            if (action != null) {
                action.setVisible(false);
                action.setEnabled(false);
            }
        }
        moveUpButton.setVisible(false);
        moveDownButton.setVisible(false);
        publishLessonButton.setVisible(false);
        unpublishLessonButton.setVisible(false);
        recordInStudio.setVisible(false);
        recordInStudioLocal.setVisible(false);
    }

    private void reloadRevisions() {
        Course course = getEditedEntity();
        if (entityStates.isNew(course) || course.getId() == null) {
            revisionsDc.getMutableItems().clear();
            createRevisionDraftButton.setEnabled(false);
            return;
        }
        revisionsDl.setParameter("courseId", course.getId());
        revisionsDl.load();
        createRevisionDraftButton.setEnabled(canMutateContent());
    }

    private void refreshRevisionButtons() {
        CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        boolean editor = canMutateContent();
        editRevisionDraftButton.setEnabled(selected != null);
        publishRevisionButton.setEnabled(editor && selected != null
                && selected.getStatus() == CourseRevisionStatus.DRAFT);
        archiveRevisionButton.setEnabled(editor && selected != null
                && selected.getStatus() == CourseRevisionStatus.PUBLISHED);
    }

    private void hideRevisionMutations() {
        createRevisionDraftButton.setVisible(false);
        publishRevisionButton.setVisible(false);
        archiveRevisionButton.setVisible(false);
        editRevisionDraftButton.setText("Открыть редакцию");
    }

    private void createRevisionDraft() {
        Course course = getEditedEntity();
        if (entityStates.isNew(course)) {
            Notification.show("Сначала сохраните курс", 4000, Notification.Position.MIDDLE);
            return;
        }
        try {
            courseRevisions.createDraftFromCourse(course);
            reloadRevisions();
            refreshRevisionButtons();
            Notification.show("Черновик редакции создан", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void publishSelectedRevision() {
        CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        try {
            courseRevisions.publishRevision(selected, selected.getNotes());
            reloadRevisions();
            Notification.show("Редакция опубликована", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void archiveSelectedRevision() {
        CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        try {
            courseRevisions.archiveRevision(selected);
            reloadRevisions();
            Notification.show("Редакция архивирована", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void openSelectedRevision() {
        openRevision(revisionsDataGrid.getSingleSelectedItem());
    }

    private void openRevision(CourseRevision revision) {
        if (revision == null) {
            return;
        }
        DialogWindow<CourseRevisionDetailView> dialog = dialogWindows.detail(this, CourseRevision.class)
                .editEntity(revision)
                .withViewClass(CourseRevisionDetailView.class)
                .build();
        dialog.addAfterCloseListener(e -> reloadRevisions());
        dialog.open();
    }

    private void startCoursePublish(boolean update) {
        Course course = getEditedEntity();
        if (entityStates.isNew(course)) {
            Notification.show("Сначала сохраните курс", 4000, Notification.Position.MIDDLE);
            return;
        }
        CoursePublishPlan plan = courseLifecycle.publishPlan(course);
        if (!plan.needsConfirmationDialog()) {
            if (update) {
                runLifecycle(() -> courseLifecycle.publishUpdate(getEditedEntity()), "Обновление курса опубликовано");
            } else {
                runLifecycle(() -> courseLifecycle.publish(getEditedEntity()), "Курс опубликован");
            }
            return;
        }
        openPublishDialog(update, plan);
    }

    private void openPublishDialog(boolean update, CoursePublishPlan plan) {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle(update ? "Публикация обновления курса" : "Публикация курса");
        dialog.setWidth("40em");

        VerticalLayout content = new VerticalLayout();
        content.setPadding(false);
        content.setSpacing(true);

        Map<UUID, Checkbox> draftBoxes = new LinkedHashMap<>();
        if (!plan.draftLessons().isEmpty()) {
            content.add(new H4("Черновики к публикации"));
            for (CoursePublishPlan.LessonItem item : plan.draftLessons()) {
                Checkbox box = new Checkbox(item.label(), true);
                draftBoxes.put(item.id(), box);
                content.add(box);
            }
        }

        Map<UUID, Checkbox> newerBoxes = new LinkedHashMap<>();
        if (!plan.newerVersions().isEmpty()) {
            content.add(new H4("Уроки с новой версией (требуется подтверждение)"));
            for (CoursePublishPlan.LessonItem item : plan.newerVersions()) {
                Checkbox box = new Checkbox(item.label(), false);
                newerBoxes.put(item.id(), box);
                content.add(box);
            }
        }

        if (!plan.skippedWithoutPackage().isEmpty() || !plan.skippedInReview().isEmpty()) {
            Span notice = new Span(skippedNotice(plan));
            notice.getStyle().set("color", "var(--lumo-secondary-text-color)");
            content.add(notice);
        }

        Button cancel = new Button("Отмена", e -> dialog.close());
        Button confirm = new Button(update ? "Опубликовать обновление" : "Опубликовать", e -> {
            List<UUID> drafts = selectedIds(draftBoxes);
            List<UUID> newer = selectedIds(newerBoxes);
            dialog.close();
            if (update) {
                runLifecycle(() -> courseLifecycle.publishUpdate(getEditedEntity(), drafts, newer),
                        "Обновление курса опубликовано");
            } else {
                runLifecycle(() -> courseLifecycle.publish(getEditedEntity(), drafts, newer),
                        "Курс опубликован");
            }
        });
        confirm.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        dialog.add(content);
        dialog.getFooter().add(cancel, confirm);
        dialog.open();
    }

    private static String skippedNotice(CoursePublishPlan plan) {
        List<String> names = new ArrayList<>();
        for (CoursePublishPlan.LessonItem item : plan.skippedWithoutPackage()) {
            names.add(item.label() + " — нет загруженного пакета");
        }
        for (CoursePublishPlan.LessonItem item : plan.skippedInReview()) {
            names.add(item.label() + " — на проверке");
        }
        return "Некоторые уроки будут пропущены: " + String.join("; ", names)
                + ". Публикация курса не обходит проверку.";
    }

    private static List<UUID> selectedIds(Map<UUID, Checkbox> boxes) {
        List<UUID> ids = new ArrayList<>();
        for (Map.Entry<UUID, Checkbox> entry : boxes.entrySet()) {
            if (Boolean.TRUE.equals(entry.getValue().getValue())) {
                ids.add(entry.getKey());
            }
        }
        return ids;
    }

    private void publishSelectedLesson() {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        if (selected == null || selected.getId() == null) {
            return;
        }
        try {
            lessonLifecycle.transition(selected.getId(), LessonStatus.PUBLISHED, null);
            reloadAfterLessonLifecycle("Урок опубликован");
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void confirmUnpublishSelectedLesson() {
        Lesson selected = lessonsDataGrid.getSingleSelectedItem();
        if (selected == null || selected.getId() == null) {
            return;
        }
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Снять с публикации");
        dialog.setText("Урок вернётся в черновик. Уже назначенные группы продолжат видеть его в закреплённой редакции курса, пока курс не будет обновлён.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Снять с публикации");
        dialog.addConfirmListener(e -> unpublishSelectedLesson(selected.getId()));
        dialog.open();
    }

    private void unpublishSelectedLesson(UUID lessonId) {
        try {
            lessonLifecycle.transition(lessonId, LessonStatus.DRAFT, null);
            reloadAfterLessonLifecycle("Урок снят с публикации");
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void reloadAfterLessonLifecycle(String success) {
        reloadLessons();
        refreshMoveButtons();
        refreshPreviewButton();
        refreshLessonActionButtons();
        refreshLifecycleButtons();
        Notification.show(success, 3000, Notification.Position.BOTTOM_END);
    }

    private void reloadLessons() {
        Course course = getEditedEntity();
        if (entityStates.isNew(course) || course.getId() == null) {
            return;
        }
        courseDl.load();
    }

    private void runLifecycle(java.util.function.Supplier<Course> action, String success) {
        Course course = getEditedEntity();
        if (entityStates.isNew(course)) {
            Notification.show("Сначала сохраните курс", 4000, Notification.Position.MIDDLE);
            return;
        }
        try {
            Course updated = action.get();
            getEditedEntityContainer().setItem(updated);
            refreshStatusUi();
            refreshLifecycleButtons();
            refreshLessonActionButtons();
            reloadRevisions();
            reloadLessons();
            onBeforeShow(new BeforeShowEvent(this));
            Notification.show(success, 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void refreshStatusUi() {
        Course course = getEditedEntity();
        CourseStatus status = course.getStatus() == null ? CourseStatus.DRAFT : course.getStatus();
        statusBadge.removeAll();
        statusBadge.add(StatusBadges.courseBadge(status));
        statusHint.setText(switch (status) {
            case DRAFT -> "Черновик не виден в открытом каталоге и его нельзя назначить новой группе.";
            case PUBLISHED -> "Уроки можно править — действующие группы учатся по своей редакции.";
            case ARCHIVED -> "Архивный курс только для чтения. Существующие группы и отчёты остаются доступны.";
        });
    }

    private void refreshLifecycleButtons() {
        Course course = getEditedEntity();
        boolean saved = !entityStates.isNew(course) && course.getId() != null;
        boolean editor = saved && courseAccess.canEdit(course);
        CourseStatus status = course.getStatus() == null ? CourseStatus.DRAFT : course.getStatus();
        publishCourseButton.setVisible(editor && status == CourseStatus.DRAFT);
        archiveCourseButton.setVisible(editor && (status == CourseStatus.DRAFT || status == CourseStatus.PUBLISHED));
        boolean unpublished = saved && status == CourseStatus.PUBLISHED && courseLifecycle.canPublishUpdate(course);
        publishUpdateButton.setVisible(editor && unpublished);
        unpublishCourseButton.setVisible(editor && status == CourseStatus.PUBLISHED);
        restoreCourseButton.setVisible(editor && status == CourseStatus.ARCHIVED);
    }

    private void reloadTeachers() {
        applyingTeachers = true;
        try {
            List<CourseTeacherRow> rows = teacherAccess.rowsOf(getEditedEntity()).stream()
                    .filter(row -> row.getTrainer() != null && row.getTrainer().getId() != null)
                    .toList();
            teachersDc.setItems(rows);
            availableToAllTeachersField.setValue(getEditedEntity().getSharing() == CourseSharing.ALL_TEACHERS);
        } finally {
            applyingTeachers = false;
        }
        refreshTeacherButtons();
    }

    private Checkbox ownerCheckbox(CourseTeacherRow row) {
        Checkbox box = new Checkbox(Boolean.TRUE.equals(row.getOwner()));
        boolean admin = access.isAdmin() && canManageTeachers();
        box.setReadOnly(!admin || Boolean.TRUE.equals(row.getOwner()));
        box.addValueChangeListener(e -> {
            if (applyingTeachers || !Boolean.TRUE.equals(e.getValue())) {
                if (!Boolean.TRUE.equals(e.getValue()) && Boolean.TRUE.equals(row.getOwner())) {
                    applyingTeachers = true;
                    box.setValue(true);
                    applyingTeachers = false;
                }
                return;
            }
            transferOwner(row);
        });
        return box;
    }

    private Component coauthorCheckbox(CourseTeacherRow row) {
        if (Boolean.TRUE.equals(row.getOwner())) {
            return new Span();
        }
        Checkbox box = new Checkbox(Boolean.TRUE.equals(row.getCoauthor()));
        box.setReadOnly(!canManageTeachers() || Boolean.TRUE.equals(row.getOwner()));
        box.addValueChangeListener(e -> {
            if (applyingTeachers) {
                return;
            }
            row.setCoauthor(Boolean.TRUE.equals(e.getValue()));
            teachersDataGrid.getDataProvider().refreshItem(row);
        });
        return box;
    }

    private void transferOwner(CourseTeacherRow nextOwner) {
        applyingTeachers = true;
        try {
            for (CourseTeacherRow row : teachersDc.getItems()) {
                if (Boolean.TRUE.equals(row.getOwner()) && row != nextOwner) {
                    row.setOwner(false);
                    row.setCoauthor(true);
                }
            }
            nextOwner.setOwner(true);
            nextOwner.setCoauthor(true);
            teachersDc.setItems(new ArrayList<>(teachersDc.getItems()));
        } finally {
            applyingTeachers = false;
        }
        teachersDataGrid.getDataProvider().refreshAll();
    }

    private void addTeacher() {
        Set<UUID> excluded = new HashSet<>();
        for (CourseTeacherRow row : teachersDc.getItems()) {
            if (row.getTrainer() != null && row.getTrainer().getId() != null) {
                excluded.add(row.getTrainer().getId());
            }
        }
        DialogWindow<CourseTeacherPickerView> dialog = dialogWindows.view(this, CourseTeacherPickerView.class).build();
        dialog.getView().setExcluded(excluded);
        dialog.addAfterCloseListener(e -> {
            if (e.closedWith(StandardOutcome.SAVE) && dialog.getView().getSelected() != null) {
                CourseTeacherRow row = dataManager.create(CourseTeacherRow.class);
                row.setTrainer(dialog.getView().getSelected());
                row.setOwner(false);
                row.setCoauthor(false);
                teachersDc.getMutableItems().add(row);
            }
        });
        dialog.open();
    }

    private void removeTeacher() {
        CourseTeacherRow selected = teachersDataGrid.getSingleSelectedItem();
        if (selected == null || Boolean.TRUE.equals(selected.getOwner())) {
            return;
        }
        teachersDc.getMutableItems().remove(selected);
        refreshTeacherButtons();
    }

    private void assignOrChangeOwner() {
        if (!access.isAdmin() || !canManageTeachers()) {
            return;
        }
        DialogWindow<CourseTeacherPickerView> dialog = dialogWindows.view(this, CourseTeacherPickerView.class).build();
        dialog.getView().setExcluded(Set.of());
        dialog.addAfterCloseListener(e -> {
            if (!e.closedWith(StandardOutcome.SAVE) || dialog.getView().getSelected() == null) {
                return;
            }
            User selected = dialog.getView().getSelected();
            applyingTeachers = true;
            try {
                for (CourseTeacherRow row : new ArrayList<>(teachersDc.getItems())) {
                    if (Boolean.TRUE.equals(row.getOwner())) {
                        row.setOwner(false);
                        if (row.getTrainer() != null && !courseAccess.sameUser(row.getTrainer(), selected)) {
                            row.setCoauthor(true);
                        }
                    }
                }
                CourseTeacherRow match = teachersDc.getItems().stream()
                        .filter(row -> courseAccess.sameUser(row.getTrainer(), selected))
                        .findFirst()
                        .orElse(null);
                if (match != null) {
                    match.setOwner(true);
                    match.setCoauthor(false);
                } else {
                    CourseTeacherRow row = dataManager.create(CourseTeacherRow.class);
                    row.setTrainer(selected);
                    row.setOwner(true);
                    row.setCoauthor(false);
                    teachersDc.getMutableItems().add(row);
                }
                getEditedEntity().setOwner(selected);
                teachersDc.setItems(new ArrayList<>(teachersDc.getItems()));
            } finally {
                applyingTeachers = false;
            }
            teachersDataGrid.getDataProvider().refreshAll();
            refreshTeacherButtons();
        });
        dialog.open();
    }

    private void refreshTeacherButtons() {
        CourseTeacherRow selected = teachersDataGrid.getSingleSelectedItem();
        boolean manage = canManageTeachers();
        addTeacherButton.setEnabled(manage);
        removeTeacherButton.setEnabled(manage && selected != null && !Boolean.TRUE.equals(selected.getOwner()));
        boolean admin = access.isAdmin();
        assignOwnerButton.setVisible(admin && manage);
        assignOwnerButton.setEnabled(admin && manage);
        assignOwnerButton.setText(getEditedEntity().getOwner() == null || getEditedEntity().getOwner().getId() == null
                ? "Назначить владельца"
                : "Сменить владельца");
    }

    private void hideTeacherMutations() {
        addTeacherButton.setVisible(false);
        removeTeacherButton.setVisible(false);
        assignOwnerButton.setVisible(false);
        availableToAllTeachersField.setReadOnly(true);
    }

    private boolean canManageTeachers() {
        Course course = getEditedEntity();
        return course.getStatus() != CourseStatus.ARCHIVED && courseAccess.canManageAccess(course);
    }

    private boolean canMutateContent() {
        Course course = getEditedEntity();
        return course.getStatus() != CourseStatus.ARCHIVED && courseAccess.canEdit(course);
    }

    private void record(boolean forceFallback) {
        Course course = getEditedEntity();
        if (entityStates.isNew(course)) {
            Notification.show("Сначала сохраните курс — запись привязывается к нему", 4000, Notification.Position.MIDDLE);
            return;
        }
        studioLaunch.launch(this, forceFallback, course.getId());
    }

    private User currentUser() {
        return dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .fetchPlan(fp -> fp.add("username").add("firstName").add("lastName"))
                .one();
    }
}
