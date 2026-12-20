package io.uitrainer.platform.view.main;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.html.Anchor;
import com.vaadin.flow.component.html.Div;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.icon.VaadinIcon;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.Route;
import com.vaadin.flow.spring.security.AuthenticationContext;
import io.jmix.flowui.DialogWindows;
import io.jmix.flowui.app.main.StandardMainView;
import io.jmix.flowui.component.main.JmixListMenu;
import io.jmix.flowui.kit.action.ActionPerformedEvent;
import io.jmix.flowui.view.DialogWindow;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.jmix.securityflowui.view.changepassword.ChangePasswordView;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.UserProfileService;
import io.uitrainer.platform.view.about.AboutView;
import io.uitrainer.platform.view.home.HomeViews;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;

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
    @Autowired
    private UserProfileService profiles;
    @Autowired
    private AuthenticationContext authenticationContext;
    @Value("${uitrainer.portal.url:}")
    private String portalUrl;

    @ViewComponent
    private Anchor baseLink;
    @ViewComponent
    private HorizontalLayout headerPills;
    @ViewComponent
    private HorizontalLayout userCard;
    @ViewComponent
    private JmixListMenu menu;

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
    }

    @Subscribe
    public void onInit(InitEvent event) {
        renderBrand();
        renderHeaderPills();
        renderUserCard();
        menu.addClassName("uic-app-menu");
        menu.getElement().executeJs(
                "const open = () => this.querySelectorAll('vaadin-details').forEach(d => d.opened = true);"
                        + "open(); requestAnimationFrame(open);");
    }

    @Subscribe("changePasswordAction")
    public void onChangePassword(ActionPerformedEvent event) {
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

    private void renderHeaderPills() {
        headerPills.removeAll();
        String portal = normalizedUrl(portalUrl);
        if (portal == null) {
            return;
        }
        headerPills.add(pill(portal, "Портал ученика ↗"));
        headerPills.add(pill(portal + "/free", "Открытые курсы ↗"));
    }

    private void renderUserCard() {
        userCard.removeAll();
        userCard.setAlignItems(FlexComponent.Alignment.CENTER);
        String username = access.username();
        String displayName = username;
        String secondary = username;
        try {
            User user = profiles.currentUser();
            displayName = displayName(user);
            if (user.getEmail() != null && !user.getEmail().isBlank()) {
                secondary = user.getEmail();
            } else {
                secondary = user.getUsername();
            }
        } catch (RuntimeException ignored) {
            // Карточка остаётся с логином, если профиль ещё недоступен.
        }

        Span avatar = new Span(initials(displayName, username));
        avatar.addClassName("uic-user-avatar");
        Div meta = new Div();
        meta.addClassName("uic-user-meta");
        Span name = new Span(displayName);
        name.addClassName("uic-user-name");
        Span login = new Span(secondary);
        login.addClassName("uic-user-login");
        meta.add(name, login);

        Button logout = new Button(VaadinIcon.SIGN_OUT.create(), e -> authenticationContext.logout());
        logout.addThemeVariants(ButtonVariant.LUMO_TERTIARY_INLINE);
        logout.addClassName("uic-user-logout");
        logout.setAriaLabel("Выйти");
        logout.getElement().setAttribute("title", "Выйти");

        userCard.add(avatar, meta, logout);
    }

    private static Anchor pill(String href, String text) {
        Anchor link = new Anchor(href, text);
        link.addClassName("uic-header-pill");
        link.setTarget("_blank");
        return link;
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

    static String displayName(User user) {
        String first = user.getFirstName() == null ? "" : user.getFirstName().trim();
        String last = user.getLastName() == null ? "" : user.getLastName().trim();
        String full = (first + " " + last).trim();
        return full.isEmpty() ? user.getUsername() : full;
    }

    static String initials(String displayName, String username) {
        String source = displayName == null || displayName.isBlank() ? username : displayName;
        if (source == null || source.isBlank()) {
            return "•";
        }
        String[] parts = source.trim().split("\\s+");
        if (parts.length >= 2) {
            return (parts[0].substring(0, 1) + parts[1].substring(0, 1)).toUpperCase();
        }
        return source.substring(0, Math.min(2, source.length())).toUpperCase();
    }
}
