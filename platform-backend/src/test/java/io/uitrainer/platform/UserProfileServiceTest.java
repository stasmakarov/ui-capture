package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.core.usersubstitution.UserSubstitutionManager;
import io.jmix.securitydata.entity.UserSubstitutionEntity;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.UserProfileService;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class UserProfileServiceTest {

    @Autowired
    UserProfileService profiles;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    PasswordEncoder passwordEncoder;
    @Autowired
    UserSubstitutionManager substitutions;

    @BeforeEach
    void users() {
        demoData.init();
        restoreTrainer();
    }

    @AfterEach
    void restore() {
        restoreTrainer();
    }

    @Test
    void updateProfileChangesAllowedFieldsOfCurrentUser() {
        auth.withSystem(() -> {
            User trainer = load("trainer");
            trainer.setEmail("trainer@example.com");
            dataManager.save(trainer);
            return null;
        });
        User updated = auth.withUser("trainer", () ->
                profiles.updateProfile("Анна", "Смирнова", "+7 900 111-22-33"));

        assertThat(updated.getUsername()).isEqualTo("trainer");
        assertThat(updated.getFirstName()).isEqualTo("Анна");
        assertThat(updated.getLastName()).isEqualTo("Смирнова");
        assertThat(updated.getEmail()).isEqualTo("trainer@example.com");
        assertThat(updated.getPhone()).isEqualTo("+7 900 111-22-33");

        User stored = load("trainer");
        assertThat(stored.getFirstName()).isEqualTo("Анна");
        assertThat(stored.getLastName()).isEqualTo("Смирнова");
        assertThat(stored.getEmail()).isEqualTo("trainer@example.com");
        assertThat(stored.getPhone()).isEqualTo("+7 900 111-22-33");
        assertThat(stored.getUsername()).isEqualTo("trainer");
        assertThat(stored.getActive()).isTrue();
        assertThat(passwordEncoder.matches("trainer", stored.getPassword())).isTrue();

        User other = load("trainer2");
        assertThat(other.getFirstName()).isEqualTo("Тренер");
        assertThat(other.getLastName()).isEqualTo("Петров");
        assertThat(other.getPhone()).isNull();
    }

    @Test
    void changePasswordSucceedsWithCorrectCurrentPassword() {
        auth.withUser("trainer", () -> {
            profiles.changePassword("trainer", "new-secret", "new-secret");
            return null;
        });
        User stored = load("trainer");
        assertThat(passwordEncoder.matches("new-secret", stored.getPassword())).isTrue();
        assertThat(passwordEncoder.matches("trainer", stored.getPassword())).isFalse();
    }

    @Test
    void changePasswordRejectsWrongCurrentPassword() {
        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            profiles.changePassword("wrong-password", "new-secret", "new-secret");
            return null;
        }))
                .isInstanceOf(ValidationException.class)
                .hasMessage("Текущий пароль указан неверно");
        assertThat(passwordEncoder.matches("trainer", load("trainer").getPassword())).isTrue();
    }

    @Test
    void changePasswordRejectsMismatchedConfirmation() {
        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            profiles.changePassword("trainer", "new-secret", "other-secret");
            return null;
        }))
                .isInstanceOf(ValidationException.class)
                .hasMessage("Новый пароль и подтверждение не совпадают");
        assertThat(passwordEncoder.matches("trainer", load("trainer").getPassword())).isTrue();
    }

    @Test
    void changePasswordRejectedDuringSubstitution() {
        auth.withUser("admin", () -> {
            UserSubstitutionEntity row = dataManager.create(UserSubstitutionEntity.class);
            row.setUsername("admin");
            row.setSubstitutedUsername("trainer");
            return dataManager.save(row);
        });
        String adminHash = load("admin").getPassword();
        String trainerHash = load("trainer").getPassword();
        assertThatThrownBy(() -> auth.withUser("admin", () -> {
            substitutions.substituteUser("trainer");
            profiles.changePassword("trainer", "new-secret", "new-secret");
            return null;
        }))
                .isInstanceOf(AccessException.class)
                .hasMessage("Смена пароля недоступна в режиме замещения");
        assertThat(load("admin").getPassword()).isEqualTo(adminHash);
        assertThat(load("trainer").getPassword()).isEqualTo(trainerHash);
    }

    @Test
    void changePasswordRejectsShortNewPassword() {
        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            profiles.changePassword("trainer", "123", "123");
            return null;
        }))
                .isInstanceOf(ValidationException.class)
                .hasMessage("Новый пароль должен быть не короче 6 символов");
    }

    private void restoreTrainer() {
        auth.withSystem(() -> {
            User trainer = load("trainer");
            trainer.setFirstName("Тренер");
            trainer.setLastName("Иванова");
            trainer.setEmail(null);
            trainer.setPhone(null);
            trainer.setPassword(passwordEncoder.encode("trainer"));
            trainer.setActive(true);
            dataManager.save(trainer);
            return null;
        });
    }

    private User load(String username) {
        return auth.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one());
    }
}
