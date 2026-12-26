package io.uitrainer.platform.view.login;

import org.junit.jupiter.api.Test;
import org.springframework.core.env.StandardEnvironment;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.InputStream;

import static org.assertj.core.api.Assertions.assertThat;

class LoginViewTest {

    @Test
    void demoHintOnlyInDevProfile() {
        assertThat(LoginView.showDemoHint(profiles("dev"))).isTrue();
        assertThat(LoginView.showDemoHint(profiles("dev", "local"))).isTrue();
        assertThat(LoginView.showDemoHint(profiles("test"))).isFalse();
        assertThat(LoginView.showDemoHint(profiles("local"))).isFalse();
        assertThat(LoginView.showDemoHint(new StandardEnvironment())).isFalse();
        assertThat(LoginView.showDemoHint(null)).isFalse();
    }

    @Test
    void rememberMeCheckboxIsRemoved() throws Exception {
        Element form = loginFormElement();
        assertThat(form.getAttribute("rememberMeVisible")).isEqualTo("false");
        assertThat(loginViewXml()).doesNotContain("rememberMe=");
        assertThat(loginViewXml()).doesNotContain("Запомнить меня");
    }

    @Test
    void demoHintIsHiddenUntilDevProfileShowsIt() throws Exception {
        Element hint = demoHintElement();
        assertThat(hint.getAttribute("visible")).isEqualTo("false");
        assertThat(hint.getAttribute("text")).contains("пароль = логин");
    }

    @Test
    void loginHasSingleOpenCoursesButton() throws Exception {
        try (java.io.InputStream in = LoginViewTest.class.getResourceAsStream(
                "/io/uitrainer/platform/view/login/login-view.xml")) {
            assertThat(in).isNotNull();
            String xml = new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            assertThat(xml).contains("id=\"openCoursesLink\"");
            assertThat(xml).doesNotContain("openCoursesCard");
            assertThat(xml.split("Открытые курсы", -1).length - 1).isEqualTo(1);
        }
    }

    private static StandardEnvironment profiles(String... names) {
        StandardEnvironment environment = new StandardEnvironment();
        environment.setActiveProfiles(names);
        return environment;
    }

    private static Element demoHintElement() throws Exception {
        try (InputStream in = LoginViewTest.class.getResourceAsStream(
                "/io/uitrainer/platform/view/login/login-view.xml")) {
            assertThat(in).isNotNull();
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(false);
            Document document = factory.newDocumentBuilder().parse(in);
            NodeList spans = document.getElementsByTagName("span");
            for (int i = 0; i < spans.getLength(); i++) {
                Element span = (Element) spans.item(i);
                if ("demoHint".equals(span.getAttribute("id"))) {
                    return span;
                }
            }
        }
        throw new AssertionError("span#demoHint not found");
    }

    private static Element loginFormElement() throws Exception {
        try (InputStream in = LoginViewTest.class.getResourceAsStream(
                "/io/uitrainer/platform/view/login/login-view.xml")) {
            assertThat(in).isNotNull();
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(false);
            Document document = factory.newDocumentBuilder().parse(in);
            NodeList forms = document.getElementsByTagName("loginForm");
            assertThat(forms.getLength()).isEqualTo(1);
            return (Element) forms.item(0);
        }
    }

    private static String loginViewXml() throws Exception {
        try (InputStream in = LoginViewTest.class.getResourceAsStream(
                "/io/uitrainer/platform/view/login/login-view.xml")) {
            assertThat(in).isNotNull();
            return new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        }
    }
}
