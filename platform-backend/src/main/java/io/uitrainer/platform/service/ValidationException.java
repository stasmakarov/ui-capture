package io.uitrainer.platform.service;

/** Ошибка проверки входных данных: 400 в REST, уведомление в UI. */
public class ValidationException extends RuntimeException {
    public ValidationException(String message) {
        super(message);
    }
}
