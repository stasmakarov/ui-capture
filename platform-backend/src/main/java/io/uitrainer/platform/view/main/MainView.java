package io.uitrainer.platform.view.main;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.html.Anchor;
import com.vaadin.flow.component.html.Div;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.Route;
import io.jmix.flowui.DialogWindows;
import io.jmix.flowui.app.main.StandardMainView;
import io.jmix.flowui.component.main.JmixListMenu;
import io.jmix.flowui.kit.action.Action;
import io.jmix.flowui.kit.action.ActionPerformedEvent;
import io.jmix.flowui.view.DialogWindow;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.jmix.securityflowui.view.changepassword.ChangePasswordView;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.view.about.AboutView;
import io.uitrainer.platform.view.home.HomeViews;
import org.springframework.beans.factory.annotation.Autowired;

@Route("")
@ViewController(id = "MainView")
@ViewDescriptor(path = "main-view.xml")
public class MainView extends StandardMainView {

    private static final String BOOK_LOGO = """
            <svg class="uic-brand-logo" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <defs>
                <linearGradient id="uicBookGrad" x1="4" y1="6" x2="32" y2="30" gradientUnits="userSpaceOnUse">
                  <stop stop-color="#5EE0D6"/>
                  <stop offset="1" stop-color="#00A59C"/>
                </linearGradient>
              </defs>
              <path d="M18 8.2c-2.4-1.7-5.6-2.6-9.2-2.6-1.3 0-2.4.2-3.3.5v20.2c.9-.3 2-.5 3.3-.5 3.6 0 6.8.9 9.2 2.6V8.2Z" fill="url(#uicBookGrad)"/>
              <path d="M18 8.2c2.4-1.7 5.6-2.6 9.2-2.6 1.3 0 2.4.2 3.3.5v20.2c-.9-.3-2-.5-3.3-.5-3.6 0-6.8.9-9.2 2.6V8.2Z" fill="url(#uicBookGrad)" fill-opacity=".82"/>
              <path d="M18 8.4v20.2" stroke="#E6F7F6" stroke-width="1.4" stroke-linecap="round"/>
            </svg>
            """;

    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private DialogWindows dialogWindows;

    @ViewComponent
    private Anchor baseLink;
    @ViewComponent
    private JmixListMenu menu;

    @ViewComponent
    private Action changePasswordAction;

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        if (MainView.class.equals(event.getNavigationTarget())) {
            Class<? extends Component> home = HomeViews.landing(access);
            if (home != null) {
                event.forwardTo(home);
                return;
            }
        }
        super.beforeEnter(event);
        if (changePasswordAction != null) {
            boolean substituted = access.isSubstituted();
            changePasswordAction.setEnabled(!substituted);
            changePasswordAction.setVisible(!substituted);
        }
    }

    @Subscribe
    public void onInit(InitEvent event) {
        renderBrand();
        menu.addClassName("uic-app-menu");
    }

    @Subscribe("changePasswordAction")
    public void onChangePassword(ActionPerformedEvent event) {
        if (access.isSubstituted()) {
            return;
        }
        DialogWindow<ChangePasswordView> dialog = dialogWindows.view(this, ChangePasswordView.class).build();
        dialog.getView().setUsername(access.authenticatedUsername());
        dialog.getView().setCurrentPasswordRequired(true);
        dialog.open();
    }

    @Subscribe("aboutAction")
    public void onAboutAction(ActionPerformedEvent event) {
        dialogWindows.view(this, AboutView.class).open();
    }

    private void renderBrand() {
        baseLink.removeAll();
        Div logo = new Div();
        logo.getElement().setProperty("innerHTML", BOOK_LOGO);
        Div copy = new Div();
        copy.addClassName("uic-brand-copy");
        Span name = new Span("Тренажёр FinXXI");
        name.addClassName("uic-brand-name");
        Span subtitle = new Span("Платформа обучения");
        subtitle.addClassName("uic-brand-subtitle");
        copy.add(name, subtitle);
        baseLink.add(logo, copy);
    }

    public static String normalizedUrl(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }
}