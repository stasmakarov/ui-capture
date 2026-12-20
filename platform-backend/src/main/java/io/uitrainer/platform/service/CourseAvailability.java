package io.uitrainer.platform.service;

import io.uitrainer.platform.entity.GroupCourse;
import org.springframework.lang.Nullable;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;

/** Окно доступности назначения курса: {@code availableFrom} ещё не наступило. */
public final class CourseAvailability {

    public static final DateTimeFormatter OPEN_DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");

    private CourseAvailability() {
    }

    public static boolean isUpcoming(@Nullable OffsetDateTime availableFrom, OffsetDateTime now) {
        return availableFrom != null && now != null && now.isBefore(availableFrom);
    }

    public static boolean isUpcoming(@Nullable GroupCourse line, OffsetDateTime now) {
        return line != null && isUpcoming(line.getAvailableFrom(), now);
    }

    public static String opensMessage(OffsetDateTime availableFrom) {
        return "Курс откроется " + OPEN_DATE.format(availableFrom);
    }
}
