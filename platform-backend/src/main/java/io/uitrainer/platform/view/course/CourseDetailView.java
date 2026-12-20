package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.router.Route;
import io.jmix.core.DataManager;
import io.jmix.core.EntityStates;
import io.jmix.flowui.component.combobox.EntityComboBox;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.component.radiobuttongroup.JmixRadioButtonGroup;
import io.jmix.flowui.kit.action.Action;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.model.CollectionChangeType;
import io.jmix.flowui.model.CollectionContainer;
import io.jmix.flowui.view.EditedEntityContainer;
import io.jmix.flowui.view.StandardDetailView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.Target;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseCoauthor;
import io.uitrainer.platform.entity.CourseSharedWith;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CourseConfidentiality;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.LessonOrderService;
import io.uitrainer.platform.service.SortOrders;
import io.uitrainer.platform.view.main.MainView;
import io.uitrainer.platform.view.studio.StudioLaunch;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.ArrayList;
import java.util.List;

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
    private io.uitrainer.platform.service.CourseRevisionService courseRevisions;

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
    private EntityComboBox<User> ownerField;
    @ViewComponent
    private JmixButton moveUpButton;
    @ViewComponent
    private JmixButton moveDownButton;
    @ViewComponent
    private DataGrid<CourseCoauthor> coauthorsDataGrid;
    @ViewComponent
    private DataGrid<CourseSharedWith> sharedWithDataGrid;
    @ViewComponent
    private JmixRadioButtonGroup<CourseSharing> sharingField;
    @ViewComponent
    private JmixRadioButtonGroup<Boolean> containsSensitiveDataField;
    @ViewComponent
    private JmixButton createCoauthorButton;
    @ViewComponent
    private JmixButton removeCoauthorButton;
    @ViewComponent
    private JmixButton createSharedButton;
    @ViewComponent
    private JmixButton removeSharedButton;
    @ViewComponent
    private DataGrid<io.uitrainer.platform.entity.CourseRevision> revisionsDataGrid;
    @ViewComponent
    private CollectionContainer<io.uitrainer.platform.entity.CourseRevision> revisionsDc;
    @ViewComponent
    private io.jmix.flowui.model.CollectionLoader<io.uitrainer.platform.entity.CourseRevision> revisionsDl;
    @ViewComponent
    private JmixButton createRevisionDraftButton;
    @ViewComponent
    private JmixButton publishRevisionButton;
    @ViewComponent
    private JmixButton archiveRevisionButton;

    private boolean rearrangingLessons;

    @Subscribe
    public void onInit(InitEvent event) {
        recordInStudio.setVisible(false);
        recordInStudioLocal.setVisible(false);
        recordInStudio.addClickListener(e -> record(false));
        recordInStudioLocal.addClickListener(e -> record(true));
        moveUpButton.addClickListener(e -> moveLesson(-1));
        moveDownButton.addClickListener(e -> moveLesson(1));
        lessonsDataGrid.addSelectionListener(e -> refreshMoveButtons());
        containsSensitiveDataField.setItems(List.of(Boolean.TRUE, Boolean.FALSE));
        containsSensitiveDataField.setItemLabelGenerator(value -> Boolean.TRUE.equals(value) ? "Да" : "Нет");
        revisionsDl.setParameter("courseId", new java.util.UUID(0L, 0L));
        createRevisionDraftButton.addClickListener(e -> createRevisionDraft());
        publishRevisionButton.addClickListener(e -> publishSelectedRevision());
        archiveRevisionButton.addClickListener(e -> archiveSelectedRevision());
        revisionsDataGrid.addSelectionListener(e -> refreshRevisionButtons());
        revisionsDataGrid.addComponentColumn(revision ->
                        io.uitrainer.platform.view.lesson.StatusBadges.revisionBadge(revision.getStatus()))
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
                .setHeader("Ревизия")
                .setKey("revisionLabel")
                .setAutoWidth(true);
    }

    @Subscribe
    public void onInitEntity(InitEntityEvent<Course> event) {
        event.getEntity().setOwner(currentUser());
        event.getEntity().setSharing(CourseSharing.NONE);
        event.getEntity().setPublicAccess(false);
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        Course course = getEditedEntity();
        boolean editor = courseAccess.canEdit(course);
        boolean manage = courseAccess.canManageAccess(course);
        if (!editor) {
            setReadOnly(true);
            saveAndCloseButton.setVisible(false);
            hideLessonMutations();
            hideAccessMutations();
            hideRevisionMutations();
            refreshSharedVisibility();
            reloadRevisions();
            return;
        }
        if (!access.isAdmin()) {
            ownerField.setReadOnly(true);
        }
        sharingField.setReadOnly(!manage);
        if (!manage) {
            hideAccessMutations();
        }
        recordInStudio.setVisible(true);
        recordInStudioLocal.setVisible(true);
        sharingField.addValueChangeListener(e -> refreshSharedVisibility());
        refreshSharedVisibility();
        refreshMoveButtons();
        reloadRevisions();
        refreshRevisionButtons();
    }

    @Subscribe
    public void onBeforeSave(BeforeSaveEvent event) {
        if (!CourseConfidentiality.isChosen(getEditedEntity().getContainsSensitiveData())) {
            event.preventSave();
            Notification.show(CourseConfidentiality.REQUIRED_MESSAGE, 4000, Notification.Position.MIDDLE);
            return;
        }
        List<Lesson> ordered = SortOrders.sorted(lessonsDc.getMutableItems(), Lesson::getSortOrder);
        SortOrders.normalize(ordered, Lesson::setSortOrder);
        replaceLessons(ordered);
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
        boolean editor = courseAccess.canEdit(getEditedEntity());
        moveUpButton.setEnabled(editor && index > 0);
        moveDownButton.setEnabled(editor && index >= 0 && index < ordered.size() - 1);
    }

    private void refreshSharedVisibility() {
        boolean selected = getEditedEntity().getSharing() == CourseSharing.SELECTED;
        sharedWithDataGrid.setVisible(selected);
        createSharedButton.setVisible(selected && courseAccess.canManageAccess(getEditedEntity()));
        removeSharedButton.setVisible(selected && courseAccess.canManageAccess(getEditedEntity()));
    }

    private void hideAccessMutations() {
        hideGridActions(coauthorsDataGrid);
        hideGridActions(sharedWithDataGrid);
        createCoauthorButton.setVisible(false);
        removeCoauthorButton.setVisible(false);
        createSharedButton.setVisible(false);
        removeSharedButton.setVisible(false);
    }

    private void hideGridActions(DataGrid<?> grid) {
        for (String id : new String[]{"createAction", "editAction", "removeAction"}) {
            Action action = grid.getAction(id);
            if (action != null) {
                action.setVisible(false);
                action.setEnabled(false);
            }
        }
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
        createRevisionDraftButton.setEnabled(courseAccess.canEdit(course));
    }

    private void refreshRevisionButtons() {
        io.uitrainer.platform.entity.CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        boolean editor = courseAccess.canEdit(getEditedEntity());
        publishRevisionButton.setEnabled(editor && selected != null
                && selected.getStatus() == io.uitrainer.platform.entity.CourseRevisionStatus.DRAFT);
        archiveRevisionButton.setEnabled(editor && selected != null
                && selected.getStatus() == io.uitrainer.platform.entity.CourseRevisionStatus.PUBLISHED);
    }

    private void hideRevisionMutations() {
        createRevisionDraftButton.setVisible(false);
        publishRevisionButton.setVisible(false);
        archiveRevisionButton.setVisible(false);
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
            Notification.show("Черновик ревизии создан", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void publishSelectedRevision() {
        io.uitrainer.platform.entity.CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        try {
            courseRevisions.publishRevision(selected, selected.getNotes());
            reloadRevisions();
            Notification.show("Ревизия опубликована", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void archiveSelectedRevision() {
        io.uitrainer.platform.entity.CourseRevision selected = revisionsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        try {
            courseRevisions.archiveRevision(selected);
            reloadRevisions();
            Notification.show("Ревизия архивирована", 3000, Notification.Position.BOTTOM_END);
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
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
