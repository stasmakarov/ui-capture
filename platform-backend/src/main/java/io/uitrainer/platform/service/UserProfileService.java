package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.security.CurrentAuthentication;
import io.jmix.core.usersubstitution.CurrentUserSubstitution;
import io.uitrainer.platform.entity.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Профиль и смена пароля строго текущего пользователя. */
@Service
public class UserProfileService {

    public static final int MIN_PASSWORD_LENGTH = 6;
    public static final int PHONE_MAX_LENGTH = 64;

    private final CurrentAuthentication currentAuthentication;
    private final CurrentUserSubstitution substitution;
    private final DataManager dataManager;
    private final PasswordEncoder passwordEncoder;

    public UserProfileService(CurrentAuthentication currentAuthentication, CurrentUserSubstitution substitution,
                              DataManager dataManager, PasswordEncoder passwordEncoder) {
        this.currentAuthentication = currentAuthentication;
        this.substitution = substitution;
        this.dataManager = dataManager;
        this.passwordEncoder = passwordEncoder;
    }

    /** Текущий пользователь из БД, включая поля профиля. */
    public User currentUser() {
        UserDetails details = substitution.getEffectiveUser();
        if (details == null) {
            details = currentAuthentication.getUser();
        }
        if (details == null || details.getUsername() == null || details.getUsername().isBlank()) {
            throw new AccessException("Текущий пользователь не найден");
        }
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", details.getUsername())
                .optional()
                .orElseThrow(() -> new AccessException("Текущий пользователь не найден"));
    }

    @Transactional
    public User updateProfile(String firstName, String lastName, String phone) {
        User user = currentUser();
        String normalizedPhone = blankToNull(phone);
        if (normalizedPhone != null && normalizedPhone.length() > PHONE_MAX_LENGTH) {
            throw new ValidationException("Телефон не должен быть длиннее 64 символов");
        }
        user.setFirstName(blankToNull(firstName));
        user.setLastName(blankToNull(lastName));
        user.setPhone(normalizedPhone);
        return dataManager.unconstrained().save(user);
    }

    @Transactional
    public void changePassword(String currentPassword, String newPassword, String confirmPassword) {
        if (isSubstituted()) {
            throw new AccessException("Смена пароля недоступна в режиме замещения");
        }
        if (isBlank(currentPassword)) {
            throw new ValidationException("Укажите текущий пароль");
        }
        if (isBlank(newPassword)) {
            throw new ValidationException("Укажите новый пароль");
        }
        if (newPassword.length() < MIN_PASSWORD_LENGTH) {
            throw new ValidationException("Новый пароль должен быть не короче 6 символов");
        }
        if (!newPassword.equals(confirmPassword == null ? "" : confirmPassword)) {
            throw new ValidationException("Новый пароль и подтверждение не совпадают");
        }
        User user = currentUser();
        String stored = user.getPassword();
        if (stored == null || !passwordEncoder.matches(currentPassword, stored)) {
            throw new ValidationException("Текущий пароль указан неверно");
        }
        user.setPassword(passwordEncoder.encode(newPassword));
        dataManager.unconstrained().save(user);
    }

    private boolean isSubstituted() {
        UserDetails authenticated = substitution.getAuthenticatedUser();
        UserDetails effective = substitution.getEffectiveUser();
        if (authenticated == null || effective == null) {
            return false;
        }
        String authenticatedName = authenticated.getUsername();
        String effectiveName = effective.getUsername();
        return authenticatedName != null && effectiveName != null && !authenticatedName.equals(effectiveName);
    }

    private static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
