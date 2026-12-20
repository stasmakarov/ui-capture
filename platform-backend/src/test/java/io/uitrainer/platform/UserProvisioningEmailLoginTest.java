package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.security.TrainerRole;
import io.uitrainer.platform.service.UserProvisioning;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class UserProvisioningEmailLoginTest {

    @Autowired
    UserProvisioning provisioning;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void createUserByEmailNormalizesAndUsesEmailAsLogin() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        User created = auth.withSystem(() -> provisioning.createUserByEmail(
                "  Anna." + suffix + "@Example.COM  ",
                "Анна", "Иванова", "secret-pass", StudentRole.CODE, " +7 900 111-22-33 "));

        String expected = "anna." + suffix + "@example.com";
        assertThat(created.getUsername()).isEqualTo(expected);
        assertThat(created.getEmail()).isEqualTo(expected);
        assertThat(created.getPhone()).isEqualTo("+7 900 111-22-33");
        assertThat(created.getFirstName()).isEqualTo("Анна");
        assertThat(auth.withSystem(() -> provisioning.resourceRoles(expected))).contains(StudentRole.CODE);

        User stored = load(expected);
        assertThat(stored.getUsername()).isEqualTo(expected);
        assertThat(stored.getEmail()).isEqualTo(expected);
    }

    @Test
    void createUserByEmailRejectsInvalidEmail() {
        assertThatThrownBy(() -> auth.withSystem(() -> provisioning.createUserByEmail(
                "not-an-email", "Анна", "Иванова", "secret", StudentRole.CODE)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Укажите корректный email");
        assertThatThrownBy(() -> auth.withSystem(() -> provisioning.createUserByEmail(
                "anna ivanova@example.com", "Анна", "Иванова", "secret", StudentRole.CODE)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Укажите корректный email");
        assertThatThrownBy(() -> auth.withSystem(() -> provisioning.createUserByEmail(
                "  ", "Анна", "Иванова", "secret", StudentRole.CODE)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Укажите корректный email");
    }

    @Test
    void createUserByEmailRejectsDuplicateUsernameOrEmailIgnoringCase() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String email = "dup." + suffix + "@example.com";
        auth.withSystem(() -> provisioning.createUserByEmail(email, "Анна", "Иванова", "secret", TrainerRole.CODE));

        assertThatThrownBy(() -> auth.withSystem(() -> provisioning.createUserByEmail(
                email.toUpperCase(), "Пётр", "Петров", "secret", StudentRole.CODE)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Пользователь с таким email уже есть");

        String legacyLogin = "legacy-" + suffix;
        String legacyEmail = "legacy." + suffix + "@example.com";
        auth.withSystem(() -> {
            User legacy = provisioning.createUser(legacyLogin, "Олег", "Сидоров", legacyLogin, StudentRole.CODE);
            legacy.setEmail(legacyEmail);
            dataManager.save(legacy);
            return null;
        });
        assertThatThrownBy(() -> auth.withSystem(() -> provisioning.createUserByEmail(
                "LEGACY." + suffix + "@EXAMPLE.COM", "Олег", "Сидоров", "secret", StudentRole.CODE)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Пользователь с таким email уже есть");
        assertThat(load("student").getEmail()).isNull();
    }

    @Test
    void legacyCreateUserStillAcceptsNonEmailLogins() {
        String login = "legacy-" + UUID.randomUUID().toString().substring(0, 8);
        User created = auth.withSystem(() -> provisioning.createUser(
                login, "Тренер", "Тестов", login, TrainerRole.CODE));
        assertThat(created.getUsername()).isEqualTo(login);
        assertThat(created.getEmail()).isNull();
        assertThat(auth.withSystem(() -> provisioning.resourceRoles(login))).contains(TrainerRole.CODE);
        assertThat(load("trainer").getUsername()).isEqualTo("trainer");
        assertThat(load("admin").getUsername()).isEqualTo("admin");
    }

    private User load(String username) {
        return auth.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one());
    }
}
