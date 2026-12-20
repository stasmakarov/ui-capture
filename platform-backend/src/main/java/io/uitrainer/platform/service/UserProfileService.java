package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.security.CurrentAuthentication;
import io.uitrainer.platform.entity.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.regex.Pattern;

/** Профиль и смена пароля строго текущего пользователя. */
@Service
public class UserProfileService {

    public static final int MIN_PASSWORD_LENGTH = 6;
    public static final int PHONE_MAX_LENGTH = 64;

    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");

    private final CurrentAuthentication currentAuthentication;
    private final DataManager dataManager;
    private final PasswordEncoder passwordEncoder;

    public UserProfileService(CurrentAuthentication currentAuthentication, DataManager dataManager,
                              PasswordEncoder passwordEncoder) {
        this.currentAuthentication = currentAuthentication;
        this.dataManager = dataManager;
        this.passwordEncoder = passwordEncoder;
    }

    /** Текущий пользователь из БД, включая поля профиля. */
    public User currentUser() {
        UserDetails details = currentAuthentication.getUser();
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
    public User updateProfile(String firstName, String lastName, String email, String phone) {
        User user = currentUser();
        String normalizedEmail = blankToNull(email);
        if (normalizedEmail != null && !EMAIL.matcher(normalizedEmail).matches()) {
            throw new ValidationException("Укажите корректный email");
        }
        String normalizedPhone = blankToNull(phone);
        if (normalizedPhone != null && normalizedPhone.length() > PHONE_MAX_LENGTH) {
            throw new ValidationException("Телефон не должен быть длиннее 64 символов");
        }
        user.setFirstName(blankToNull(firstName));
        user.setLastName(blankToNull(lastName));
        user.setEmail(normalizedEmail);
        user.setPhone(normalizedPhone);
        return dataManager.unconstrained().save(user);
    }

    @Transactional
    public void changePassword(String currentPassword, String newPassword, String confirmPassword) {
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
