package io.uitrainer.platform.service;

import org.springframework.lang.Nullable;

import java.time.OffsetDateTime;

/** Пакет итога шага с клиента. Введённые учеником значения сюда не входят. */
public record StepResultPayload(
        String stepId,
        @Nullable Integer stepIndex,
        @Nullable Boolean correct,
        @Nullable Boolean firstTry,
        @Nullable Integer wrongCount,
        @Nullable Integer wrongTargetCount,
        @Nullable Integer wrongValueCount,
        @Nullable Boolean hintShown,
        @Nullable Long timeMs,
        @Nullable OffsetDateTime completedAt,
        @Nullable Double weight
) {
    public StepResultPayload(
            String stepId,
            @Nullable Integer stepIndex,
            @Nullable Boolean correct,
            @Nullable Boolean firstTry,
            @Nullable Integer wrongCount,
            @Nullable Integer wrongTargetCount,
            @Nullable Integer wrongValueCount,
            @Nullable Boolean hintShown,
            @Nullable Long timeMs,
            @Nullable OffsetDateTime completedAt
    ) {
        this(stepId, stepIndex, correct, firstTry, wrongCount, wrongTargetCount, wrongValueCount,
                hintShown, timeMs, completedAt, null);
    }
}
