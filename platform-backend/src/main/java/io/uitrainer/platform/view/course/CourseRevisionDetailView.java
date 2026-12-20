package io.uitrainer.platform.view.course;

import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.notification.Notification;
import io.jmix.core.DataManager;
import io.jmix.core.EntityStates;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.component.textarea.JmixTextArea;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.model.CollectionContainer;
import io.jmix.flowui.model.CollectionLoader;
import io.jmix.flowui.view.DialogMode;
import io.jmix.flowui.view.EditedEntityContainer;
import io.jmix.flowui.view.StandardDetailView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CourseRevisionService;
import org.springframework.beans.factory.annotation.Autowired;

@ViewController(id = PlatformViews.COURSE_REVISION_DETAIL)
@ViewDescriptor(path = "course-revision-detail-view.xml")
@EditedEntityContainer("revisionDc")
@DialogMode(width = "56em")
public class CourseRevisionDetailView extends StandardDetailView<CourseRevision> {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private EntityStates entityStates;
    @Autowired
    private CourseRevisionService courseRevisions;
    @Autowired
    private CourseAccessService courseAccess;

    @ViewComponent
    private CollectionContainer<CourseRevisionLesson> revisionLessonsDc;
    @ViewComponent
    private CollectionLoader<Lesson> publishedLessonsDl;
    @ViewComponent
    private DataGrid<CourseRevisionLesson> revisionLessonsDataGrid;
    @ViewComponent
    private ComboBox<Lesson> lessonToAddField;
    @ViewComponent
    private JmixButton addLessonButton;
    @ViewComponent
    private JmixButton removeLessonButton;
    @ViewComponent
    private JmixButton saveAndCloseButton;
    @ViewComponent
    private JmixTextArea notesField;
    @ViewComponent
    private CollectionContainer<Lesson> publishedLessonsDc;

    @Subscribe
    public void onInit(InitEvent event) {
        addLessonButton.addClickListener(e -> addLesson());
        removeLessonButton.addClickListener(e -> removeLesson());
        revisionLessonsDataGrid.addSelectionListener(e -> refreshButtons());
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        CourseRevision revision = getEditedEntity();
        boolean draft = revision.getStatus() == CourseRevisionStatus.DRAFT;
        boolean editor = revision.getCourse() != null && courseAccess.canEdit(revision.getCourse())
                && revision.getCourse().getStatus() != io.uitrainer.platform.entity.CourseStatus.ARCHIVED;
        boolean mutable = draft && editor;
        notesField.setReadOnly(!mutable);
        saveAndCloseButton.setVisible(mutable);
        addLessonButton.setVisible(mutable);
        removeLessonButton.setVisible(mutable);
        lessonToAddField.setVisible(mutable);
        revisionLessonsDataGrid.setEnabled(true);
        if (revision.getCourse() != null && revision.getCourse().getId() != null) {
            publishedLessonsDl.setParameter("courseId", revision.getCourse().getId());
            publishedLessonsDl.load();
            lessonToAddField.setItems(publishedLessonsDc.getItems());
            lessonToAddField.setItemLabelGenerator(lesson -> lesson.getTitle() == null ? "" : lesson.getTitle());
        }
        if (!mutable) {
            setReadOnly(true);
        }
        refreshButtons();
    }

    @Subscribe
    public void onBeforeSave(BeforeSaveEvent event) {
        CourseRevision revision = getEditedEntity();
        if (revision.getStatus() != CourseRevisionStatus.DRAFT) {
            event.preventSave();
            return;
        }
        try {
            for (CourseRevisionLesson row : revisionLessonsDc.getItems()) {
                courseRevisions.updateDraftLesson(row, row.getSortOrder(), row.getRequired(), row.getPassScoreOverride());
            }
        } catch (RuntimeException ex) {
            event.preventSave();
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void addLesson() {
        Lesson lesson = lessonToAddField.getValue();
        if (lesson == null || lesson.getPublishedVersion() == null) {
            Notification.show("Выберите опубликованный урок", 4000, Notification.Position.MIDDLE);
            return;
        }
        try {
            courseRevisions.addDraftLesson(getEditedEntity(), lesson.getPublishedVersion(), null, true, null);
            reloadLessons();
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void removeLesson() {
        CourseRevisionLesson selected = revisionLessonsDataGrid.getSingleSelectedItem();
        if (selected == null) {
            return;
        }
        try {
            courseRevisions.removeDraftLesson(selected);
            reloadLessons();
        } catch (RuntimeException ex) {
            Notification.show(ex.getMessage(), 4000, Notification.Position.MIDDLE);
        }
    }

    private void reloadLessons() {
        CourseRevision loaded = dataManager.load(CourseRevision.class)
                .id(getEditedEntity().getId())
                .fetchPlan(fp -> fp.addFetchPlan("_base")
                        .add("course", "_base")
                        .add("lessons", lp -> lp.addFetchPlan("_base")
                                .add("lessonVersion", vp -> vp.addFetchPlan("_base").add("lesson", "_base"))))
                .one();
        getEditedEntityContainer().setItem(loaded);
        refreshButtons();
    }

    private void refreshButtons() {
        boolean selected = revisionLessonsDataGrid.getSingleSelectedItem() != null;
        removeLessonButton.setEnabled(selected && getEditedEntity().getStatus() == CourseRevisionStatus.DRAFT);
        addLessonButton.setEnabled(getEditedEntity().getStatus() == CourseRevisionStatus.DRAFT
                && !entityStates.isNew(getEditedEntity()));
    }
}
