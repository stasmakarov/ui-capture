package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.confirmdialog.ConfirmDialog;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.html.H4;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.icon.VaadinIcon;
import com.vaadin.flow.component.menubar.MenuBar;
import com.vaadin.flow.component.menubar.MenuBarVariant;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.data.renderer.ComponentRenderer;
import com.vaadin.flow.router.Route;
import io.jmix.core.DataManager;
import io.jmix.core.EntityStates;
import io.jmix.core.FileRef;
import io.jmix.flowui.DialogWindows;
import io.jmix.flowui.download.Downloader;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.kit.action.Action;
import io.jmix.flowui.component.textfield.TypedTextField;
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
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CourseLifecycleService;
import io.uitrainer.platform.service.CourseMaterialService;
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
    @Autowired
    private CourseMaterialService courseMaterials;
    @Autowired
    private io.uitrainer.platform.service.FourEyesReview fourEyes;
    @Autowired
    private Downloader downloader;
    @Value("${uitrainer.portal.url:}")
    private String portalUrl;

    @ViewComponent
    private HorizontalLayout lessonsButtonsPanel;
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
    private JmixButton submitRevisionReviewButton;
    @ViewComponent
    private JmixButton returnRevisionButton;
    @ViewComponent
    private JmixButton archiveRevisionButton;
    @ViewComponent
    private TypedTextField<String> statusField;
    @ViewComponent
    private Span statusHint;
    @ViewComponent
    private JmixButton publishCourseButton;
    @ViewComponent
    private JmixButton submitCourseReviewButton;
    @ViewComponent
    private JmixButton returnCourseButton;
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
    private DataGrid<CourseMaterial> materialsDataGrid;
    @ViewComponent
    private CollectionContainer<CourseMaterial> materialsDc;
    @ViewComponent
    private io.jmix.flowui.model.CollectionLoader<CourseMaterial> materialsDl;
    @ViewComponent
    private JmixButton addMaterialButton;
    @ViewComponent
    private JmixButton editMaterialButton;
    @ViewComponent
    private JmixButton removeMaterialButton;
    @ViewComponent
    private JmixButton materialUpButton;
    @ViewComponent
    private JmixButton materialDownButton;
    @ViewComponent
    private JmixButton openMaterialButton;

    private boolean rearrangingLessons;
    private boolean applyingTeachers;
    private boolean applyingPublished;
    private MenuBar createLessonMenu;

    @Subscribe
    public void onInit(InitEvent event) {
        getContent().setSizeFull();
        createLessonMenu = buildCreateLessonMenu();
        lessonsButtonsPanel.addComponentAsFirst(createLessonMenu);
        Action createAction = lessonsDataGrid.getAction("createAction");
        if (createAction != null) {
            createAction.setVisible(false);
            createAction.setEnabled(false);
        }
        moveUpButton.addClickListener(e -> moveLesson(-1));
        moveDownButton.addClickListener(e -> moveLesson(1));
        previewLessonButton.addClickListener(e -> openLessonPreview());
        lessonsDataGrid.addSelectionListener(e -> {
            refreshMoveButtons();
            refreshPreviewButton();
        });
        configureLessonsGrid();
        revisionsDl.setParameter("courseId", new UUID(0L, 0L));
        createRevisionDraftButton.addClickListener(e -> createRevisionDraft());
        editRevisionDraftButton.addClickListener(e -> openSelectedRevision());
        publishRevisionButton.addClickListener(e -> publishSelectedRevision());
        submitRevisionReviewButton.addClickListener(e -> submitSelectedRevision());
        returnRevisionButton.addClickListener(e -> returnSelectedRevision());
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
        submitCourseReviewButton.addClickListener(e -> runLifecycle(
                () -> courseLifecycle.submitForReview(getEditedEntity()), "Курс отправлен на проверку"));
        returnCourseButton.addClickListener(e -> askReturnCourse());
        publishUpdateButton.addClickListener(e -> startCoursePublish(true));
        unpublishCourseButton.addClickListener(e -> runLifecycle(() -> courseLifecycle.unpublish(getEditedEntity()),
                "Публикация курса отменена"));
        archiveCourseButton.addClickListener(e -> runLifecycle(() -> courseLifecycle.archive(getEditedEntity()),
                "Курс переведён в архив"));
        restoreCourseButton.addClickListener(e -> runLifecycle(() -> courseLifecycle.restoreToDraft(getEditedEntity()),
                "Курс восстановлен в черновик"));
        addTeacherButton.addClickListener(e -> addTeacher());
        removeTeacherButton.addClickListener(e -> removeTeacher());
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
        materialsDl.setParameter("courseId", new UUID(0L, 0L));
        addMaterialButton.addClickListener(e -> openMaterialDialog(null));
        editMaterialButton.addClickListener(e -> openMaterialDialog(materialsDataGrid.getSingleSelectedItem()));
        removeMaterialButton.addClickListener(e -> removeSelectedMaterial());
        materialUpButton.addClickListener(e -> moveMaterial(-1));
        materialDownButton.addClickListener(e -> moveMaterial(1));
        openMaterialButton.addClickListener(e -> openOrDownloadMaterial());
        materialsDataGrid.addSelectionListener(e -> refreshMaterialButtons());
        materialsDataGrid.addItemDoubleClickListener(e -> openOrDownloadMaterial());
        materialsDataGrid.addColumn(this::materialTargetLabel)
                .setHeader("Файл / Ссылка")
                .setKey("materialTarget")
                .setFlexGrow(1);
        var titleColumn = materialsDataGrid.getColumnByKey("title");
        if (titleColumn != null) {
            titleColumn.setFlexGrow(1);
        }
    }

    @Subscribe
    public void onInitEntity(InitEntityEvent<Course> event) {
        event.getEntity().setOwner(currentUser());
        event.getEntity().setSharing(CourseSharing.NONE);
        event.getEntity().setPublicAccess(false);
        event.getEntity().setStatus(CourseStatus.DRAFT);
        if (event.getEntity().getContainsSensitiveData() == null) {
            event.getEntity().setContainsSensitiveData(false);
        }
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        Course course = getEditedEntity();
        boolean editor = courseAccess.canEdit(course);
        boolean archived = course.getStatus() == CourseStatus.ARCHIVED;
        boolean manage = courseAccess.canManageAccess(course) && !archived;
        boolean approver = access.isAdmin() || access.isReviewer() || access.isDirector();
        refreshStatusUi();
        reloadTeachers();
        reloadMaterials();
        if (!editor || archived) {
            setReadOnly(true);
            saveAndCloseButton.setVisible(editor && !archived);
            hideLessonMutations();
            hideRevisionMutations();
            hideTeacherMutations();
            hideMaterialMutations();
            reloadRevisions();
            refreshRevisionButtons();
            refreshLifecycleButtons();
            refreshPreviewButton();
            refreshMaterialButtons();
            if (approver && !archived) {
                publishRevisionButton.setVisible(true);
                returnRevisionButton.setVisible(true);
            }
            return;
        }
        availableToAllTeachersField.setReadOnly(!manage);
        if (!manage) {
            hideTeacherMutations();
        }
        createLessonMenu.setVisible(true);
        moveUpButton.setVisible(true);
        moveDownButton.setVisible(true);
        refreshMoveButtons();
        refreshPreviewButton();
        reloadRevisions();
        refreshRevisionButtons();
        refreshLifecycleButtons();
        refreshTeacherButtons();
        refreshMaterialButtons();
    }

    @Subscribe
    public void onBeforeSave(BeforeSaveEvent event) {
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
        refreshLifecycleButtons();
    }

    private void configureLessonsGrid() {
        var publishedColumn = lessonsDataGrid.addComponentColumn(this::publishedCheckbox)
                .setHeader("Опубликован")
                .setKey("publishedCheckbox")
                .setWidth("8em")
                .setFlexGrow(0);
        var statusColumn = lessonsDataGrid.addComponentColumn(lesson -> StatusBadges.badge(lesson.getStatus()))
                .setHeader("Статус")
                .setKey("statusBadge")
                .setWidth("9em")
                .setFlexGrow(0);
        setLessonColumnWidth("sortOrder", "4.5em");
        setLessonColumnWidth("externalId", "10em");
        setLessonColumnWidth("currentVersion", "7em");
        var titleColumn = lessonsDataGrid.getColumnByKey("title");
        if (titleColumn != null) {
            titleColumn.setFlexGrow(1);
        }
        int position = 0;
        position = setLessonColumnPosition("sortOrder", position);
        position = setLessonColumnPosition("title", position);
        position = setLessonColumnPosition("externalId", position);
        lessonsDataGrid.setColumnPosition(publishedColumn, position);
        position++;
        lessonsDataGrid.setColumnPosition(statusColumn, position);
        position++;
        setLessonColumnPosition("currentVersion", position);
    }

    private int setLessonColumnPosition(String key, int position) {
        var column = lessonsDataGrid.getColumnByKey(key);
        if (column == null) {
            return position;
        }
        lessonsDataGrid.setColumnPosition(column, position);
        return position + 1;
    }

    private void setLessonColumnWidth(String key, String width) {
        var column = lessonsDataGrid.getColumnByKey(key);
        if (column != null) {
            column.setWidth(width);
            column.setFlexGrow(0);
        }
    }

    private Checkbox publishedCheckbox(Lesson lesson) {
        boolean published = lesson.getStatus() == LessonStatus.PUBLISHED;
        Checkbox box = new Checkbox();
        box.setValue(published);
        boolean editor = canMutateContent();
        boolean fourEyesBlocked = lessonLifecycle.fourEyesBlocksPublish(lesson);
        boolean toggleable = editor
                && (lesson.getStatus() == LessonStatus.PUBLISHED
                || (lesson.getStatus() == LessonStatus.DRAFT && lesson.getCurrentVersion() != null && !fourEyesBlocked));
        if (fourEyesBlocked && lesson.getStatus() == LessonStatus.DRAFT) {
            box.getElement().setAttribute("title", io.uitrainer.platform.service.FourEyesReview.HINT);
        }
        box.setReadOnly(!toggleable);
        box.addValueChangeListener(e -> {
            if (applyingPublished) {
                return;
            }
            boolean requested = Boolean.TRUE.equals(e.getValue());
            if (requested == published) {
                return;
            }
            if (requested) {
                publishLessonRow(lesson, box);
            } else {
                confirmUnpublishLessonRow(lesson, box);
            }
        });
        return box;
    }

    private void publishLessonRow(Lesson lesson, Checkbox box) {
        if (lesson.getId() == null) {
            applyingPublished = true;
            box.setValue(false);
            applyingPublished = false;
            return;
        }
        try {
            lessonLifecycle.transition(lesson.getId(), LessonStatus.PUBLISHED, null);
            reloadAfterLessonLifecycle("Урок опубликован");
        } catch (RuntimeException ex) {
            applyingPublished = true;
            box.setValue(false);
            applyingPublished = false;
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void confirmUnpublishLessonRow(Lesson lesson, Checkbox box) {
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Снять с публикации");
        dialog.setText("Урок вернётся в черновик. Уже назначенные группы продолжат видеть его в закреплённой редакции курса, пока курс не будет обновлён.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Снять с публикации");
        dialog.addCancelListener(e -> {
            applyingPublished = true;
            box.setValue(true);
            applyingPublished = false;
        });
        dialog.addConfirmListener(e -> unpublishLessonRow(lesson, box));
        dialog.open();
    }

    private void unpublishLessonRow(Lesson lesson, Checkbox box) {
        if (lesson.getId() == null) {
            return;
        }
        try {
            lessonLifecycle.transition(lesson.getId(), LessonStatus.DRAFT, null);
            reloadAfterLessonLifecycle("Урок снят с публикации");
        } catch (RuntimeException ex) {
            applyingPublished = true;
            box.setValue(true);
            applyingPublished = false;
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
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
        if (createLessonMenu != null) {
            createLessonMenu.setVisible(false);
        }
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
        boolean approver = access.isAdmin() || access.isReviewer() || access.isDirector();
        boolean fourEyesBlocked = courseRevisions.fourEyesBlocksPublish(selected);
        editRevisionDraftButton.setEnabled(selected != null);
        boolean draft = selected != null && selected.getStatus() == CourseRevisionStatus.DRAFT;
        boolean review = selected != null && selected.getStatus() == CourseRevisionStatus.REVIEW;
        publishRevisionButton.setEnabled(selected != null && !fourEyesBlocked
                && ((editor && draft) || (approver && (draft || review))));
        publishRevisionButton.setVisible(editor || approver);
        if (fourEyesBlocked) {
            publishRevisionButton.setTooltipText(io.uitrainer.platform.service.FourEyesReview.HINT);
        }
        submitRevisionReviewButton.setVisible(editor && fourEyes.required());
        submitRevisionReviewButton.setEnabled(editor && draft);
        returnRevisionButton.setVisible(editor || approver);
        returnRevisionButton.setEnabled((editor || approver) && review);
        archiveRevisionButton.setEnabled(editor && selected != null
                && selected.getStatus() == CourseRevisionStatus.PUBLISHED);
    }

    private void hideRevisionMutations() {
        createRevisionDraftButton.setVisible(false);
        publishRevisionButton.setVisible(false);
        submitRevisionReviewButton.setVisible(false);
        returnRevisionButton.setVisible(false);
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

    private void submitSelectedRevision() {
        CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        try {
            courseRevisions.submitRevisionForReview(selected);
            reloadRevisions();
            Notification.show("Редакция отправлена на проверку", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void returnSelectedRevision() {
        CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle("Вернуть редакцию на доработку");
        com.vaadin.flow.component.textfield.TextArea comment = new com.vaadin.flow.component.textfield.TextArea("Комментарий");
        comment.setWidthFull();
        dialog.add(comment);
        Button confirm = new Button("Вернуть", e -> {
            try {
                courseRevisions.returnRevisionToDraft(selected, comment.getValue());
                dialog.close();
                reloadRevisions();
                Notification.show("Редакция возвращена в черновик", 3000, Notification.Position.BOTTOM_END);
            } catch (RuntimeException ex) {
                Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
            }
        });
        confirm.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        dialog.getFooter().add(confirm, new Button("Отмена", e -> dialog.close()));
        dialog.open();
    }

    private void askReturnCourse() {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle("Вернуть курс на доработку");
        com.vaadin.flow.component.textfield.TextArea comment = new com.vaadin.flow.component.textfield.TextArea("Комментарий");
        comment.setWidthFull();
        dialog.add(comment);
        Button confirm = new Button("Вернуть", e -> {
            dialog.close();
            runLifecycle(() -> courseLifecycle.returnToDraft(getEditedEntity(), comment.getValue()),
                    "Курс возвращен в черновик");
        });
        confirm.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        dialog.getFooter().add(confirm, new Button("Отмена", e -> dialog.close()));
        dialog.open();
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

    private void reloadAfterLessonLifecycle(String success) {
        reloadLessons();
        refreshMoveButtons();
        refreshPreviewButton();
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
            reloadRevisions();
            reloadLessons();
            reloadMaterials();
            onBeforeShow(new BeforeShowEvent(this));
            Notification.show(success, 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void refreshStatusUi() {
        Course course = getEditedEntity();
        CourseStatus status = course.getStatus() == null ? CourseStatus.DRAFT : course.getStatus();
        statusField.setValue(StatusBadges.courseLabel(status));
        statusHint.setText(switch (status) {
            case DRAFT -> "Черновик не виден в открытом каталоге и его нельзя назначить новой группе.";
            case REVIEW -> "Курс на проверке. Публикацию должен подтвердить другой проверяющий.";
            case PUBLISHED -> "Уроки можно править — действующие группы учатся по своей редакции.";
            case ARCHIVED -> "Архивный курс только для чтения. Существующие группы и отчёты остаются доступны.";
        });
    }

    private void refreshLifecycleButtons() {
        Course course = getEditedEntity();
        boolean saved = !entityStates.isNew(course) && course.getId() != null;
        boolean editor = saved && courseAccess.canEdit(course);
        boolean approver = saved && (access.isAdmin() || access.isReviewer() || access.isDirector());
        boolean fourEyesBlocked = saved && courseLifecycle.fourEyesBlocksPublish(course);
        CourseStatus status = course.getStatus() == null ? CourseStatus.DRAFT : course.getStatus();
        boolean canPublishStatus = status == CourseStatus.DRAFT || status == CourseStatus.REVIEW;
        publishCourseButton.setVisible((editor || approver) && canPublishStatus);
        publishCourseButton.setEnabled(!fourEyesBlocked && ((editor && status == CourseStatus.DRAFT)
                || (approver && canPublishStatus && !fourEyesBlocked)));
        if (fourEyesBlocked) {
            publishCourseButton.setTooltipText(io.uitrainer.platform.service.FourEyesReview.HINT);
        }
        submitCourseReviewButton.setVisible(editor && status == CourseStatus.DRAFT && fourEyes.required());
        returnCourseButton.setVisible((editor || approver) && status == CourseStatus.REVIEW);
        archiveCourseButton.setVisible(editor && (status == CourseStatus.DRAFT || status == CourseStatus.PUBLISHED
                || status == CourseStatus.REVIEW));
        boolean unpublished = saved && status == CourseStatus.PUBLISHED && courseLifecycle.canPublishUpdate(course);
        publishUpdateButton.setVisible((editor || approver) && unpublished);
        publishUpdateButton.setEnabled(!fourEyesBlocked);
        if (fourEyesBlocked) {
            publishUpdateButton.setTooltipText(io.uitrainer.platform.service.FourEyesReview.HINT);
            statusHint.setText(io.uitrainer.platform.service.FourEyesReview.HINT);
        }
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

    private void refreshTeacherButtons() {
        CourseTeacherRow selected = teachersDataGrid.getSingleSelectedItem();
        boolean manage = canManageTeachers();
        addTeacherButton.setEnabled(manage);
        removeTeacherButton.setEnabled(manage && selected != null && !Boolean.TRUE.equals(selected.getOwner()));
    }

    private void hideTeacherMutations() {
        addTeacherButton.setVisible(false);
        removeTeacherButton.setVisible(false);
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

    private void reloadMaterials() {
        Course course = getEditedEntity();
        if (entityStates.isNew(course) || course.getId() == null) {
            materialsDc.getMutableItems().clear();
            refreshMaterialButtons();
            return;
        }
        materialsDl.setParameter("courseId", course.getId());
        materialsDl.load();
        refreshMaterialButtons();
    }

    private void refreshMaterialButtons() {
        CourseMaterial selected = materialsDataGrid.getSingleSelectedItem();
        boolean editor = canMutateContent() && !entityStates.isNew(getEditedEntity());
        List<CourseMaterial> ordered = SortOrders.sorted(new ArrayList<>(materialsDc.getItems()), CourseMaterial::getSortOrder);
        int index = selected == null ? -1 : indexOfMaterial(ordered, selected);
        addMaterialButton.setEnabled(editor);
        editMaterialButton.setEnabled(editor && selected != null);
        removeMaterialButton.setEnabled(editor && selected != null);
        materialUpButton.setEnabled(editor && index > 0);
        materialDownButton.setEnabled(editor && index >= 0 && index < ordered.size() - 1);
        openMaterialButton.setEnabled(selected != null);
        openMaterialButton.setVisible(true);
    }

    private void hideMaterialMutations() {
        addMaterialButton.setVisible(false);
        editMaterialButton.setVisible(false);
        removeMaterialButton.setVisible(false);
        materialUpButton.setVisible(false);
        materialDownButton.setVisible(false);
        openMaterialButton.setVisible(true);
    }

    private void openMaterialDialog(CourseMaterial existing) {
        Course course = getEditedEntity();
        if (entityStates.isNew(course) || course.getId() == null) {
            Notification.show("Сначала сохраните курс", 4000, Notification.Position.MIDDLE);
            return;
        }
        if (existing != null && !canMutateContent()) {
            openOrDownloadMaterial();
            return;
        }
        DialogWindow<CourseMaterialDetailView> dialog;
        if (existing == null) {
            dialog = dialogWindows.detail(this, CourseMaterial.class)
                    .newEntity()
                    .withViewClass(CourseMaterialDetailView.class)
                    .build();
        } else {
            dialog = dialogWindows.detail(this, CourseMaterial.class)
                    .editEntity(existing)
                    .withViewClass(CourseMaterialDetailView.class)
                    .build();
        }
        dialog.getView().setCourse(course);
        dialog.getView().setReadOnly(!canMutateContent());
        dialog.addAfterCloseListener(e -> reloadMaterials());
        dialog.open();
    }

    private void removeSelectedMaterial() {
        CourseMaterial selected = materialsDataGrid.getSingleSelectedItem();
        if (selected == null || !canMutateContent()) {
            return;
        }
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Удалить материал");
        dialog.setText("Материал будет удален из курса.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Удалить");
        dialog.addConfirmListener(e -> {
            try {
                courseMaterials.delete(selected);
                reloadMaterials();
            } catch (RuntimeException ex) {
                Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
            }
        });
        dialog.open();
    }

    private void moveMaterial(int delta) {
        CourseMaterial selected = materialsDataGrid.getSingleSelectedItem();
        Course course = getEditedEntity();
        if (selected == null || course.getId() == null || !canMutateContent()) {
            return;
        }
        try {
            courseMaterials.reorder(course.getId(), selected.getId(), delta);
            reloadMaterials();
            materialsDc.getItems().stream()
                    .filter(item -> item.getId().equals(selected.getId()))
                    .findFirst()
                    .ifPresent(materialsDataGrid::select);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void openOrDownloadMaterial() {
        CourseMaterial selected = materialsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        if (selected.getType() == CourseMaterialType.LINK) {
            String url = selected.getExternalUrl();
            if (url != null && !url.isBlank()) {
                getUI().ifPresent(ui -> ui.getPage().open(url, "_blank"));
            }
            return;
        }
        FileRef file = selected.getFileRef();
        if (file != null) {
            downloader.download(file);
        }
    }

    private String materialTargetLabel(CourseMaterial material) {
        if (material.getType() == CourseMaterialType.LINK) {
            String host = CourseMaterialService.hostOf(material.getExternalUrl());
            return host.isBlank() ? (material.getExternalUrl() == null ? "" : material.getExternalUrl()) : host;
        }
        String name = material.getFileName() == null ? "" : material.getFileName();
        String size = CourseMaterialService.formatSize(material.getFileSize());
        if (name.isBlank()) {
            return size;
        }
        return size.isBlank() ? name : name + " · " + size;
    }

    private static int indexOfMaterial(List<CourseMaterial> ordered, CourseMaterial selected) {
        for (int i = 0; i < ordered.size(); i++) {
            if (ordered.get(i).getId() != null && ordered.get(i).getId().equals(selected.getId())) {
                return i;
            }
        }
        return -1;
    }

    MenuBar createLessonMenu() {
        return createLessonMenu;
    }

    DataGrid<CourseMaterial> materialsGrid() {
        return materialsDataGrid;
    }

    JmixButton addMaterialButton() {
        return addMaterialButton;
    }

    private MenuBar buildCreateLessonMenu() {
        MenuBar menu = new MenuBar();
        menu.setId("createLessonMenu");
        menu.addThemeVariants(MenuBarVariant.LUMO_PRIMARY);
        menu.setVisible(false);
        var root = menu.addItem("Создать урок");
        root.addComponentAsFirst(VaadinIcon.PLUS.create());
        root.getSubMenu().addItem("Записать в студии", e -> launchStudio(StudioLaunch.MODE_RECORD))
                .addComponentAsFirst(VaadinIcon.CIRCLE.create());
        root.getSubMenu().addItem("Из набора скриншотов (папка или архив)", e -> launchStudio(StudioLaunch.MODE_SCREENSHOTS))
                .addComponentAsFirst(VaadinIcon.PICTURE.create());
        root.getSubMenu().addItem("Из видео", e -> launchStudio(StudioLaunch.MODE_VIDEO))
                .addComponentAsFirst(VaadinIcon.FILM.create());
        return menu;
    }

    private void launchStudio(String mode) {
        Course course = getEditedEntity();
        if (entityStates.isNew(course)) {
            Notification.show("Сначала сохраните курс — запись привязывается к нему", 4000, Notification.Position.MIDDLE);
            return;
        }
        studioLaunch.launch(this, false, course.getId(), mode);
    }

    private User currentUser() {
        return dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .fetchPlan(fp -> fp.add("username").add("firstName").add("lastName"))
                .one();
    }
}
