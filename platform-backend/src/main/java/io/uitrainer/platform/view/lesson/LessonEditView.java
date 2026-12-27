package io.uitrainer.platform.view.lesson;

import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.confirmdialog.ConfirmDialog;
import com.vaadin.flow.component.notification.Notification;
import io.jmix.core.DataManager;
import io.jmix.core.EntityStates;
import io.jmix.flowui.component.combobox.EntityComboBox;
import io.jmix.flowui.component.textfield.TypedTextField;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.view.EditedEntityContainer;
import io.jmix.flowui.view.StandardDetailView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.LessonPreviewService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;

/** Диалог урока внутри курса. Карточка ЖЦ остаётся на {@code uic_Lesson.detail}. */
@ViewController(id = PlatformViews.LESSON_EDIT)
@ViewDescriptor(path = "lesson-edit-view.xml")
@EditedEntityContainer("lessonDc")
public class LessonEditView extends StandardDetailView<Lesson> {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private EntityStates entityStates;
    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private CourseAccessService courseAccess;
    @Autowired
    private LessonLifecycleService lessonLifecycle;
    @Autowired
    private LessonPreviewService lessonPreview;
    @Value("${uitrainer.portal.url:}")
    private String portalUrl;

    @ViewComponent
    private TypedTextField<String> externalIdField;
    @ViewComponent
    private EntityComboBox<User> authorField;
    @ViewComponent
    private Checkbox publishedField;
    @ViewComponent
    private JmixButton previewLessonButton;
    @ViewComponent
    private JmixButton stepEditorButton;

    private boolean applyingPublished;

    @Subscribe
    public void onInit(InitEvent event) {
        previewLessonButton.addClickListener(e -> LessonPortalPreview.open(
                lessonPreview, portalUrl, getEditedEntity(), getEditedEntity().getCurrentVersion()));
        stepEditorButton.addClickListener(e -> {
            Lesson lesson = getEditedEntity();
            if (lesson.getId() != null) {
                getUI().ifPresent(ui -> ui.navigate("lessons/" + lesson.getId() + "/steps"));
            }
        });
        publishedField.addValueChangeListener(e -> {
            if (applyingPublished || entityStates.isNew(getEditedEntity())) {
                return;
            }
            syncPublished(Boolean.TRUE.equals(e.getValue()));
        });
    }

    @Subscribe
    public void onInitEntity(InitEntityEvent<Lesson> event) {
        Lesson lesson = event.getEntity();
        lesson.setStatus(LessonStatus.DRAFT);
        lesson.setAuthor(currentUser());
        if (lesson.getSortOrder() == null || lesson.getSortOrder() == 0) {
            lesson.setSortOrder(1);
        }
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        if (!entityStates.isNew(getEditedEntity())) {
            externalIdField.setReadOnly(true);
        }
        if (!access.isAdmin()) {
            authorField.setReadOnly(true);
        }
        if (!courseAccess.canEdit(getEditedEntity().getCourse()) && !entityStates.isNew(getEditedEntity())) {
            setReadOnly(true);
        }
        if (getEditedEntity().getCourse() != null
                && getEditedEntity().getCourse().getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
            setReadOnly(true);
        }
        Lesson lesson = getEditedEntity();
        boolean canPreview = !entityStates.isNew(lesson) && lesson.getCurrentVersion() != null;
        previewLessonButton.setEnabled(canPreview);
        stepEditorButton.setEnabled(canPreview);
        syncPublishedFieldState();
    }

    private void syncPublishedFieldState() {
        Lesson lesson = getEditedEntity();
        boolean published = lesson.getStatus() == LessonStatus.PUBLISHED;
        applyingPublished = true;
        publishedField.setValue(published);
        applyingPublished = false;
        boolean editor = lesson.getCourse() != null
                && courseAccess.canEdit(lesson.getCourse())
                && lesson.getCourse().getStatus() != io.uitrainer.platform.entity.CourseStatus.ARCHIVED;
        boolean toggleable = editor
                && (lesson.getStatus() == LessonStatus.PUBLISHED
                || (lesson.getStatus() == LessonStatus.DRAFT && lesson.getCurrentVersion() != null));
        publishedField.setReadOnly(!toggleable || isReadOnly());
    }

    private void syncPublished(boolean publish) {
        Lesson lesson = getEditedEntity();
        boolean wasPublished = lesson.getStatus() == LessonStatus.PUBLISHED;
        if (publish == wasPublished) {
            return;
        }
        if (publish) {
            publishLesson();
        } else {
            confirmUnpublish();
        }
    }

    private void publishLesson() {
        Lesson lesson = getEditedEntity();
        if (lesson.getId() == null) {
            revertPublishedCheckbox(false);
            return;
        }
        try {
            Lesson updated = lessonLifecycle.transition(lesson.getId(), LessonStatus.PUBLISHED, null);
            getEditedEntityContainer().setItem(updated);
            syncPublishedFieldState();
        } catch (RuntimeException ex) {
            revertPublishedCheckbox(false);
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void confirmUnpublish() {
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Снять с публикации");
        dialog.setText("Урок вернётся в черновик.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Снять с публикации");
        dialog.addCancelListener(e -> revertPublishedCheckbox(true));
        dialog.addConfirmListener(e -> unpublishLesson());
        dialog.open();
    }

    private void unpublishLesson() {
        Lesson lesson = getEditedEntity();
        if (lesson.getId() == null) {
            return;
        }
        try {
            Lesson updated = lessonLifecycle.transition(lesson.getId(), LessonStatus.DRAFT, null);
            getEditedEntityContainer().setItem(updated);
            syncPublishedFieldState();
        } catch (RuntimeException ex) {
            revertPublishedCheckbox(true);
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void revertPublishedCheckbox(boolean published) {
        applyingPublished = true;
        publishedField.setValue(published);
        applyingPublished = false;
    }

    private User currentUser() {
        return dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .fetchPlan(fp -> fp.add("username").add("firstName").add("lastName"))
                .one();
    }
}