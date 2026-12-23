package io.uitrainer.platform.view.user;

import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.textfield.PasswordField;
import com.vaadin.flow.router.Route;
import io.jmix.core.EntityStates;
import io.jmix.flowui.Notifications;
import io.jmix.flowui.component.textfield.TypedTextField;
import io.jmix.flowui.view.*;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.Objects;

@PrimaryDetailView(User.class)
@Route(value = "users/:id", layout = MainView.class)
@ViewController(id = PlatformViews.USER_DETAIL)
@ViewDescriptor(path = "user-detail-view.xml")
@EditedEntityContainer("userDc")
public class UserDetailView extends StandardDetailView<User> {

    @ViewComponent
    private TypedTextField<String> usernameField;
    @ViewComponent
    private PasswordField passwordField;
    @ViewComponent
    private PasswordField confirmPasswordField;
    @ViewComponent
    private MessageBundle messageBundle;
    @Autowired
    private Notifications notifications;
    @Autowired
    private EntityStates entityStates;
    @Autowired
    private PasswordEncoder passwordEncoder;

    private boolean newEntity;
    private String customPageTitle;

    @Subscribe
    public void onQueryParametersChange(final View.QueryParametersChangeEvent event) {
        String role = event.getQueryParameters().getSingleParameter("role").orElse(null);
        if ("teacher".equals(role)) {
            customPageTitle = "Преподаватель";
        } else if ("student".equals(role)) {
            customPageTitle = "Студент";
        } else {
            customPageTitle = null;
        }
    }

    @Override
    public String getPageTitle() {
        return customPageTitle != null ? customPageTitle : super.getPageTitle();
    }

    boolean isEditedEntityDirty() {
        return getViewData().getDataContext().isModified(getEditedEntity());
    }

    @Subscribe
    public void onInitEntity(final InitEntityEvent<User> event) {
        usernameField.setReadOnly(false);
        passwordField.setVisible(true);
        confirmPasswordField.setVisible(true);
    }

    @Subscribe
    public void onReady(final ReadyEvent event) {
        if (entityStates.isNew(getEditedEntity())) {
            usernameField.focus();
            return;
        }
        User user = getEditedEntity();
        String login = user.getUsername();
        if (login != null && login.contains("@")) {
            String normalized = login.trim().toLowerCase();
            if (user.getEmail() == null || !normalized.equals(user.getEmail().trim().toLowerCase())) {
                user.setEmail(normalized);
            }
        }
        getViewData().getDataContext().setModified(user, false);
    }

    @Subscribe
    public void onValidation(final ValidationEvent event) {
        if (entityStates.isNew(getEditedEntity())
                && !Objects.equals(passwordField.getValue(), confirmPasswordField.getValue())) {
            event.getErrors().add(messageBundle.getMessage("passwordsDoNotMatch"));
        }
    }

    @Subscribe
    public void onBeforeSave(final BeforeSaveEvent event) {
        User user = getEditedEntity();
        String username = user.getUsername();
        if (username != null && username.contains("@")) {
            user.setEmail(username.trim().toLowerCase());
        }
        if (entityStates.isNew(user)) {
            user.setPassword(passwordEncoder.encode(passwordField.getValue()));
            newEntity = true;
        }
    }

    @Subscribe
    public void onAfterSave(final AfterSaveEvent event) {
        if (newEntity) {
            notifications.create(messageBundle.getMessage("noAssignedRolesNotification"))
                    .withThemeVariant(NotificationVariant.LUMO_WARNING)
                    .withPosition(Notification.Position.TOP_END)
                    .show();
            newEntity = false;
        }
    }
}
