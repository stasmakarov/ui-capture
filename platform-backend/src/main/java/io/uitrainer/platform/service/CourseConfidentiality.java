package io.uitrainer.platform.service;

import org.springframework.lang.Nullable;

/** Обязательный выбор признака конфиденциальности при создании и сохранении курса. */
public final class CourseConfidentiality {

    public static final String REQUIRED_MESSAGE =
            "Укажите, содержатся ли в курсе конфиденциальные данные";

    private CourseConfidentiality() {
    }

    public static boolean isChosen(@Nullable Boolean value) {
        return value != null;
    }

    public static void requireChosen(@Nullable Boolean value) {
        if (!isChosen(value)) {
            throw new ValidationException(REQUIRED_MESSAGE);
        }
    }
}
