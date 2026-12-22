package io.uitrainer.platform;

import io.jmix.flowui.view.ViewRegistry;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class UserViewsTest {

    @Autowired
    ViewRegistry viewRegistry;

    @Test
    void primaryUserViewsAreUicIds() {
        assertThat(viewRegistry.getListViewInfo(User.class).getId()).isEqualTo(PlatformViews.USER_LIST);
        assertThat(viewRegistry.getDetailViewInfo(User.class).getId()).isEqualTo(PlatformViews.USER_DETAIL);
    }

    @Test
    void userListHasSubstitutionAction() throws Exception {
        byte[] xml = getClass().getResourceAsStream("/io/uitrainer/platform/view/user/user-list-view.xml")
                .readAllBytes();
        assertThat(new String(xml, StandardCharsets.UTF_8)).contains("type=\"sec_showUserSubstitutions\"");
    }

    @Test
    void userListHasCombinedNameWithoutSeparateNameOrTimeZoneColumns() throws Exception {
        byte[] xml = getClass().getResourceAsStream("/io/uitrainer/platform/view/user/user-list-view.xml")
                .readAllBytes();
        String text = new String(xml, StandardCharsets.UTF_8);
        assertThat(text).doesNotContain("property=\"firstName\"");
        assertThat(text).doesNotContain("property=\"lastName\"");
        assertThat(text).doesNotContain("property=\"timeZoneId\"");
    }

    @Test
    void userDetailHasTwoColumnProfileWithoutEmailOrTimeZone() throws Exception {
        byte[] xml = getClass().getResourceAsStream("/io/uitrainer/platform/view/user/user-detail-view.xml")
                .readAllBytes();
        String text = new String(xml, StandardCharsets.UTF_8);
        assertThat(text).contains("property=\"lastName\"");
        assertThat(text).contains("property=\"firstName\"");
        assertThat(text).contains("property=\"username\"");
        assertThat(text).contains("property=\"phone\"");
        assertThat(text).contains("property=\"active\"");
        assertThat(text).contains("columns=\"2\"");
        assertThat(text).doesNotContain("property=\"email\"");
        assertThat(text).doesNotContain("timeZoneField");
        assertThat(text).doesNotContain("property=\"timeZoneId\"");
        int lastName = text.indexOf("property=\"lastName\"");
        int username = text.indexOf("property=\"username\"");
        int firstName = text.indexOf("property=\"firstName\"");
        int phone = text.indexOf("property=\"phone\"");
        assertThat(lastName).isGreaterThanOrEqualTo(0);
        assertThat(username).isGreaterThan(lastName);
        assertThat(firstName).isGreaterThan(username);
        assertThat(phone).isGreaterThan(firstName);
    }

    @Test
    void mainViewHeaderHasNoPortalPills() throws Exception {
        byte[] xml = getClass().getResourceAsStream("/io/uitrainer/platform/view/main/main-view.xml")
                .readAllBytes();
        String text = new String(xml, StandardCharsets.UTF_8);
        assertThat(text).doesNotContain("headerPills");
        assertThat(text).doesNotContain("Портал ученика");
        assertThat(text).doesNotContain("Открытые курсы");
    }
}
