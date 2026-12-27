package io.uitrainer.platform.view.lesson;

import com.vaadin.flow.component.html.Span;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.LessonStatus;

import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;

/** Подписи статусов и даты для экранов. */
public final class StatusBadges {
    private static final DateTimeFormatter FORMAT = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm");

    private StatusBadges() {
    }

    public static String label(LessonStatus status) {
        if (status == null) return "—";
        return switch (status) {
            case DRAFT -> "Черновик";
            case REVIEW -> "На проверке";
            case PUBLISHED -> "Опубликован";
            case ARCHIVED -> "В архиве";
        };
    }

    public static String action(LessonStatus from, LessonStatus to) {
        return switch (to) {
            case REVIEW -> "Отправить на проверку";
            case PUBLISHED -> "Опубликовать";
            case DRAFT -> from == LessonStatus.REVIEW ? "Вернуть на доработку"
                    : from == LessonStatus.PUBLISHED ? "Снять с публикации" : "В черновик";
            case ARCHIVED -> "В архив";
        };
    }

    public static Span badge(LessonStatus status) {
        Span span = new Span(label(status));
        String theme = switch (status == null ? LessonStatus.DRAFT : status) {
            case DRAFT -> "badge";
            case REVIEW -> "badge contrast";
            case PUBLISHED -> "badge success";
            case ARCHIVED -> "badge error";
        };
        span.getElement().setAttribute("theme", theme);
        span.addClassName("uic-status-badge");
        span.addClassName("uic-status-" + (status == null ? "none" : status.getId().toLowerCase()));
        return span;
    }

    public static Span revisionBadge(CourseRevisionStatus status) {
        String label = switch (status == null ? CourseRevisionStatus.DRAFT : status) {
            case DRAFT -> "Черновик";
            case REVIEW -> "На проверке";
            case PUBLISHED -> "Опубликована";
            case ARCHIVED -> "В архиве";
        };
        Span span = new Span(label);
        String theme = switch (status == null ? CourseRevisionStatus.DRAFT : status) {
            case DRAFT -> "badge";
            case REVIEW -> "badge contrast";
            case PUBLISHED -> "badge success";
            case ARCHIVED -> "badge error";
        };
        span.getElement().setAttribute("theme", theme);
        span.addClassName("uic-status-badge");
        span.addClassName("uic-status-" + (status == null ? "draft" : status.getId().toLowerCase()));
        return span;
    }

    public static String courseLabel(CourseStatus status) {
        if (status == null) {
            return "Черновик";
        }
        return switch (status) {
            case DRAFT -> "Черновик";
            case REVIEW -> "На проверке";
            case PUBLISHED -> "Опубликован";
            case ARCHIVED -> "Архив";
        };
    }

    public static Span courseBadge(CourseStatus status) {
        CourseStatus current = status == null ? CourseStatus.DRAFT : status;
        Span span = new Span(courseLabel(current));
        String theme = switch (current) {
            case DRAFT -> "badge";
            case REVIEW -> "badge contrast";
            case PUBLISHED -> "badge success";
            case ARCHIVED -> "badge error";
        };
        span.getElement().setAttribute("theme", theme);
        span.addClassName("uic-status-badge");
        span.addClassName("uic-status-" + current.getId().toLowerCase());
        return span;
    }

    public static Span groupBadge(io.uitrainer.platform.entity.GroupStatus status) {
        io.uitrainer.platform.entity.GroupStatus current = status == null
                ? io.uitrainer.platform.entity.GroupStatus.CREATED : status;
        String label = switch (current) {
            case CREATED -> "Создана";
            case ACTIVE -> "Активна";
            case CLOSED -> "Закрыта";
        };
        Span span = new Span(label);
        String theme = switch (current) {
            case CREATED -> "badge";
            case ACTIVE -> "badge success";
            case CLOSED -> "badge error";
        };
        span.getElement().setAttribute("theme", theme);
        span.addClassName("uic-status-badge");
        span.addClassName("uic-status-" + current.getId().toLowerCase());
        return span;
    }

    public static String date(OffsetDateTime value) {
        return value == null ? "" : value.atZoneSameInstant(ZoneId.systemDefault()).format(FORMAT);
    }
}
