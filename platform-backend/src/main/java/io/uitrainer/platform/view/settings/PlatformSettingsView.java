package io.uitrainer.platform.view.settings;

import com.vaadin.flow.router.Route;
import io.jmix.flowui.Notifications;
import io.jmix.flowui.component.checkbox.JmixCheckbox;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.PlatformSettings;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.PlatformSettingsService;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

@Route(value = "settings", layout = MainView.class)
@ViewController(id = PlatformViews.PLATFORM_SETTINGS)
@ViewDescriptor(path = "platform-settings-view.xml")
public class PlatformSettingsView extends StandardView {

    @Autowired
    private PlatformSettingsService settingsService;
    @Autowired
    private Notifications notifications;

    @ViewComponent
    private JmixCheckbox requireFourEyesReviewField;
    @ViewComponent
    private JmixButton saveButton;

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        PlatformSettings settings = settingsService.loadOrCreate();
        requireFourEyesReviewField.setValue(Boolean.TRUE.equals(settings.getRequireFourEyesReview()));
    }

    @Subscribe
    public void onInit(InitEvent event) {
        saveButton.addClickListener(e -> save());
    }

    private void save() {
        try {
            PlatformSettings settings = settingsService.loadOrCreate();
            settings.setRequireFourEyesReview(Boolean.TRUE.equals(requireFourEyesReviewField.getValue()));
            settingsService.save(settings);
            notifications.create("Настройки сохранены").withType(Notifications.Type.SUCCESS).show();
        } catch (AccessException ex) {
            notifications.create(ex.getMessage()).withType(Notifications.Type.ERROR).show();
        }
    }
}
