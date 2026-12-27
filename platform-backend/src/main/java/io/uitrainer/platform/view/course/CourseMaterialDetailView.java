package io.uitrainer.platform.view.course;

import com.vaadin.flow.router.Route;
import io.jmix.core.FileRef;
import io.jmix.flowui.component.radiobuttongroup.JmixRadioButtonGroup;
import io.jmix.flowui.component.textarea.JmixTextArea;
import io.jmix.flowui.component.textfield.TypedTextField;
import io.jmix.flowui.component.upload.FileStorageUploadField;
import io.jmix.flowui.kit.component.upload.event.FileUploadSucceededEvent;
import io.jmix.flowui.view.DialogMode;
import io.jmix.flowui.view.EditedEntityContainer;
import io.jmix.flowui.view.StandardDetailView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CourseMaterialRules;
import io.uitrainer.platform.service.CourseMaterialService;
import io.uitrainer.platform.service.ValidationException;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

@Route(value = "course-materials/:id", layout = MainView.class)
@ViewController(id = PlatformViews.COURSE_MATERIAL_DETAIL)
@ViewDescriptor(path = "course-material-detail-view.xml")
@EditedEntityContainer("courseMaterialDc")
@DialogMode(width = "36em")
public class CourseMaterialDetailView extends StandardDetailView<CourseMaterial> {

    @Autowired
    private CourseMaterialService materials;

    @ViewComponent
    private JmixRadioButtonGroup<CourseMaterialType> typeField;
    @ViewComponent
    private FileStorageUploadField fileField;
    @ViewComponent
    private TypedTextField<String> urlField;
    @ViewComponent
    private TypedTextField<String> titleField;
    @ViewComponent
    private JmixTextArea descriptionField;

    private Course course;

    public void setCourse(Course course) {
        this.course = course;
    }

    @Subscribe
    public void onInit(InitEvent event) {
        typeField.addValueChangeListener(e -> refreshTypeFields());
        fileField.addFileUploadSucceededListener(this::onFileUploaded);
        fileField.setMaxFileSize((int) CourseMaterialRules.MAX_FILE_BYTES);
    }

    @Subscribe
    public void onInitEntity(InitEntityEvent<CourseMaterial> event) {
        CourseMaterial material = event.getEntity();
        material.setCourse(course);
        material.setType(CourseMaterialType.FILE);
        material.setSortOrder(0);
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        if (getEditedEntity().getCourse() == null && course != null) {
            getEditedEntity().setCourse(course);
        }
        refreshTypeFields();
        boolean readOnly = isReadOnly();
        fileField.setReadOnly(readOnly);
        urlField.setReadOnly(readOnly);
        typeField.setReadOnly(readOnly);
    }

    @Subscribe
    public void onBeforeSave(BeforeSaveEvent event) {
        try {
            CourseMaterial material = getEditedEntity();
            materials.fillFileMetadata(material);
            CourseMaterialRules.validate(material);
        } catch (ValidationException ex) {
            event.preventSave();
            throw ex;
        }
    }

    private void onFileUploaded(FileUploadSucceededEvent<FileStorageUploadField> event) {
        FileRef ref = fileField.getValue();
        if (ref == null) {
            return;
        }
        CourseMaterial material = getEditedEntity();
        material.setFileName(ref.getFileName());
        material.setContentType(ref.getContentType());
        materials.fillFileMetadata(material);
        String title = titleField.getValue();
        if (title == null || title.isBlank()) {
            titleField.setValue(CourseMaterialRules.titleFromFileName(ref.getFileName()));
        }
    }

    private void refreshTypeFields() {
        CourseMaterialType type = typeField.getValue();
        boolean file = type == null || type == CourseMaterialType.FILE;
        fileField.setVisible(file);
        urlField.setVisible(!file);
        fileField.setRequired(false);
        urlField.setRequired(false);
        titleField.setRequired(false);
    }
}
