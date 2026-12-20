package io.uitrainer.platform.view.login;

import com.vaadin.flow.component.UI;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.login.AbstractLogin.LoginEvent;
import com.vaadin.flow.component.login.LoginI18n;
import com.vaadin.flow.i18n.LocaleChangeEvent;
import com.vaadin.flow.i18n.LocaleChangeObserver;
import com.vaadin.flow.router.Route;
import io.jmix.core.security.AccessDeniedException;
import io.jmix.flowui.component.loginform.JmixLoginForm;
import io.jmix.flowui.kit.component.loginform.JmixLoginI18n;
import io.jmix.flowui.view.*;
import io.jmix.securityflowui.authentication.AuthDetails;
import io.jmix.securityflowui.authentication.LoginViewSupport;
import io.uitrainer.platform.view.main.MainView;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.DisabledException;
import org.springframework.security.authentication.LockedException;

import java.util.Locale;

@Route(value = "login")
@ViewController(id = "LoginView")
@ViewDescriptor(path = "login-view.xml")
public class LoginView extends StandardView implements LocaleChangeObserver {

    private static final String BOOK_LOGO = """
            <svg class="uic-brand-logo" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <defs>
                <linearGradient id="uicLoginBookGrad" x1="4" y1="6" x2="32" y2="30" gradientUnits="userSpaceOnUse">
                  <stop stop-color="#5EE0D6"/>
                  <stop offset="1" stop-color="#00A59C"/>
                </linearGradient>
              </defs>
              <path d="M18 8.2c-2.4-1.7-5.6-2.6-9.2-2.6-1.3 0-2.4.2-3.3.5v20.2c.9-.3 2-.5 3.3-.5 3.6 0 6.8.9 9.2 2.6V8.2Z" fill="url(#uicLoginBookGrad)"/>
              <path d="M18 8.2c2.4-1.7 5.6-2.6 9.2-2.6 1.3 0 2.4.2 3.3.5v20.2c-.9-.3-2-.5-3.3-.5-3.6 0-6.8.9-9.2 2.6V8.2Z" fill="url(#uicLoginBookGrad)" fill-opacity=".82"/>
              <path d="M18 8.4v20.2" stroke="#E6F7F6" stroke-width="1.4" stroke-linecap="round"/>
            </svg>
            """;

    @Autowired
    private LoginViewSupport loginViewSupport;
    @Autowired
    private Environment environment;
    @ViewComponent
    private MessageBundle messageBundle;
    @ViewComponent
    private JmixLoginForm login;
    @ViewComponent
    private Span demoHint;
    @ViewComponent
    private Span loginArtLogo;
    @ViewComponent
    private Button openCoursesLink;
    @ViewComponent
    private Button openCoursesCard;
    @Value("${ui.login.defaultUsername:}")
    private String defaultUsername;
    @Value("${ui.login.defaultPassword:}")
    private String defaultPassword;
    @Value("${uitrainer.portal.url:}")
    private String portalUrl;

    @Subscribe
    public void onInit(final InitEvent event) {
        demoHint.setVisible(showDemoHint(environment));
        if (StringUtils.isNotBlank(defaultUsername)) login.setUsername(defaultUsername);
        if (StringUtils.isNotBlank(defaultPassword)) login.setPassword(defaultPassword);
        loginArtLogo.getElement().setProperty("innerHTML", BOOK_LOGO);
        configureOpenCourses();
    }

    /** Подсказка «пароль = логин» только в профиле dev. В test и prod её нет. */
    public static boolean showDemoHint(Environment environment) {
        return environment != null && environment.acceptsProfiles(Profiles.of("dev"));
    }

    @Subscribe("login")
    public void onLogin(final LoginEvent event) {
        try {
            loginViewSupport.authenticate(AuthDetails.of(event.getUsername(), event.getPassword())
                    .withLocale(Locale.forLanguageTag("ru"))
                    .withRememberMe(login.isRememberMe()));
        } catch (final BadCredentialsException | DisabledException | LockedException | AccessDeniedException e) {
            event.getSource().setError(true);
        }
    }

    @Override
    public void localeChange(final LocaleChangeEvent event) {
        UI.getCurrent().getPage().setTitle(messageBundle.getMessage("LoginView.title"));
        final JmixLoginI18n loginI18n = JmixLoginI18n.createDefault();
        final JmixLoginI18n.JmixForm form = new JmixLoginI18n.JmixForm();
        form.setTitle(messageBundle.getMessage("loginForm.headerTitle"));
        form.setUsername(messageBundle.getMessage("loginForm.username"));
        form.setPassword(messageBundle.getMessage("loginForm.password"));
        form.setSubmit(messageBundle.getMessage("loginForm.submit"));
        form.setForgotPassword(messageBundle.getMessage("loginForm.forgotPassword"));
        form.setRememberMe(messageBundle.getMessage("loginForm.rememberMe"));
        loginI18n.setForm(form);
        final LoginI18n.ErrorMessage errorMessage = new LoginI18n.ErrorMessage();
        errorMessage.setTitle(messageBundle.getMessage("loginForm.errorTitle"));
        errorMessage.setMessage(messageBundle.getMessage("loginForm.badCredentials"));
        errorMessage.setUsername(messageBundle.getMessage("loginForm.errorUsername"));
        errorMessage.setPassword(messageBundle.getMessage("loginForm.errorPassword"));
        loginI18n.setErrorMessage(errorMessage);
        login.setI18n(loginI18n);
    }

    private void configureOpenCourses() {
        String portal = MainView.normalizedUrl(portalUrl);
        boolean visible = portal != null;
        openCoursesLink.setVisible(visible);
        openCoursesCard.setVisible(visible);
        if (!visible) {
            return;
        }
        String href = portal + "/free";
        openCoursesLink.addClickListener(e -> openExternal(href));
        openCoursesCard.addClickListener(e -> openExternal(href));
    }

    private static void openExternal(String href) {
        UI.getCurrent().getPage().open(href, "_blank");
    }
}
