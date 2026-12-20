package io.uitrainer.platform.service;

import java.util.Locale;
import java.util.regex.Pattern;

/** Нормализация и проверка email для логина новых пользователей. */
public final class Emails {

    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");

    private Emails() {
    }

    public static String normalize(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    public static boolean isValid(String email) {
        String normalized = normalize(email);
        return !normalized.isEmpty() && EMAIL.matcher(normalized).matches();
    }

    public static String requireValid(String email) {
        String normalized = normalize(email);
        if (normalized.isEmpty() || normalized.chars().anyMatch(Character::isWhitespace)
                || !EMAIL.matcher(normalized).matches()) {
            throw new IllegalArgumentException("Укажите корректный email");
        }
        return normalized;
    }
}
