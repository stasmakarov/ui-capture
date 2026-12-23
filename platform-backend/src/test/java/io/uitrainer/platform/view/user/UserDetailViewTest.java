package io.uitrainer.platform.view.user;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.router.QueryParameters;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = UserDetailViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class UserDetailViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    DataManager dataManager;
    @Autowired
    SystemAuthenticator auth;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void teacherCardIsNotDirtyAfterOpen() {
        User trainer = user("trainer");
        viewNavigators.detailView(UiTestUtils.getCurrentView(), User.class)
                .editEntity(trainer)
                .withQueryParameters(QueryParameters.of("role", "teacher"))
                .navigate();
        UserDetailView view = UiTestUtils.getCurrentView();
        assertThat(view.isEditedEntityDirty()).isFalse();
    }

    @Test
    void teacherQuerySetsTitleAndHidesDuplicateEmail() {
        User trainer = user("trainer");
        viewNavigators.detailView(UiTestUtils.getCurrentView(), User.class)
                .editEntity(trainer)
                .withQueryParameters(QueryParameters.of("role", "teacher"))
                .navigate();
        UserDetailView view = UiTestUtils.getCurrentView();
        assertThat(view.getPageTitle()).isEqualTo("Преподаватель");
        assertForm(view);
    }

    @Test
    void studentQuerySetsTitle() {
        User student = user("student");
        viewNavigators.detailView(UiTestUtils.getCurrentView(), User.class)
                .editEntity(student)
                .withQueryParameters(QueryParameters.of("role", "student"))
                .navigate();
        UserDetailView view = UiTestUtils.getCurrentView();
        assertThat(view.getPageTitle()).isEqualTo("Студент");
        assertForm(view);
    }

    @Test
    void defaultTitleIsUser() {
        User admin = user("admin");
        viewNavigators.detailView(UiTestUtils.getCurrentView(), User.class)
                .editEntity(admin)
                .navigate();
        UserDetailView view = UiTestUtils.getCurrentView();
        assertThat(view.getPageTitle()).isEqualTo("Пользователь");
        assertForm(view);
    }

    @Test
    void savingEmailLoginCopiesUsernameIntoEmail() {
        String login = "card.user." + java.util.UUID.randomUUID().toString().substring(0, 8) + "@example.com";
        User created = auth.withSystem(() -> {
            User user = dataManager.create(User.class);
            user.setUsername(login);
            user.setFirstName("Карта");
            user.setLastName("Тестова");
            user.setEmail("old@example.com");
            user.setActive(true);
            return dataManager.save(user);
        });
        viewNavigators.detailView(UiTestUtils.getCurrentView(), User.class)
                .editEntity(created)
                .withQueryParameters(QueryParameters.of("role", "teacher"))
                .navigate();
        UserDetailView view = UiTestUtils.getCurrentView();
        view.getEditedEntity().setPhone("+7000");
        view.save();
        User reloaded = dataManager.load(User.class).id(created.getId()).one();
        assertThat(reloaded.getEmail()).isEqualTo(login);
        assertThat(reloaded.getPhone()).isEqualTo("+7000");
    }

    private void assertForm(UserDetailView view) {
        assertThat(find(view, "lastNameField")).isInstanceOf(TextField.class);
        assertThat(find(view, "firstNameField")).isInstanceOf(TextField.class);
        assertThat(find(view, "usernameField")).isInstanceOf(TextField.class);
        assertThat(((TextField) find(view, "usernameField")).getLabel()).isEqualTo("Логин (email)");
        assertThat(find(view, "phoneField")).isInstanceOf(TextField.class);
        assertThat(find(view, "activeField")).isInstanceOf(Checkbox.class);
        assertThat(find(view, "emailField")).isNull();
        assertThat(find(view, "timeZoneField")).isNull();
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }

    private static Component find(Component root, String id) {
        if (id.equals(root.getId().orElse(null))) {
            return root;
        }
        return root.getChildren()
                .map(child -> find(child, id))
                .filter(component -> component != null)
                .findFirst()
                .orElse(null);
    }

    public static class AdminAuthenticator implements UiTestAuthenticator {
        @Override
        public void setupAuthentication(ApplicationContext context) {
            context.getBean(DemoDataInitializer.class).init();
            context.getBean(SystemAuthenticator.class).begin("admin");
        }

        @Override
        public void removeAuthentication(ApplicationContext context) {
            context.getBean(SystemAuthenticator.class).end();
        }
    }
}
