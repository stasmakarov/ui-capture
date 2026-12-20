package io.uitrainer.platform.entity;

import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.*;

import java.time.OffsetDateTime;
import java.util.UUID;

/** Итог шага попытки. Введённые учеником значения не хранятся. */
@JmixEntity
@Table(name = "UIC_STEP_RESULT", indexes = {
        @Index(name = "IDX_UIC_STEP_RESULT_ATTEMPT", columnList = "ATTEMPT_ID"),
        @Index(name = "UQ_UIC_STEP_RESULT_ATTEMPT_STEP", columnList = "ATTEMPT_ID, STEP_ID", unique = true)
})
@Entity(name = "uic_StepResult")
public class StepResult {
    @JmixGeneratedValue
    @Column(name = "ID", nullable = false)
    @Id
    private UUID id;

    @Version
    @Column(name = "VERSION", nullable = false)
    private Integer version;

    @JoinColumn(name = "ATTEMPT_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private Attempt attempt;

    @Column(name = "STEP_ID", nullable = false, length = 128)
    private String stepId;

    @Column(name = "STEP_INDEX")
    private Integer stepIndex;

    @Column(name = "CORRECT")
    private Boolean correct;

    @Column(name = "FIRST_TRY")
    private Boolean firstTry;

    @Column(name = "WRONG_COUNT")
    private Integer wrongCount;

    @Column(name = "WRONG_TARGET_COUNT")
    private Integer wrongTargetCount;

    @Column(name = "WRONG_VALUE_COUNT")
    private Integer wrongValueCount;

    @Column(name = "HINT_SHOWN")
    private Boolean hintShown;

    @Column(name = "TIME_MS")
    private Long timeMs;

    @Column(name = "COMPLETED_AT")
    private OffsetDateTime completedAt;

    /** Вес шага в оценке. {@code null} считается как 1. */
    @Column(name = "WEIGHT")
    private Double weight;

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public Attempt getAttempt() { return attempt; }
    public void setAttempt(Attempt attempt) { this.attempt = attempt; }
    public String getStepId() { return stepId; }
    public void setStepId(String stepId) { this.stepId = stepId; }
    public Integer getStepIndex() { return stepIndex; }
    public void setStepIndex(Integer stepIndex) { this.stepIndex = stepIndex; }
    public Boolean getCorrect() { return correct; }
    public void setCorrect(Boolean correct) { this.correct = correct; }
    public Boolean getFirstTry() { return firstTry; }
    public void setFirstTry(Boolean firstTry) { this.firstTry = firstTry; }
    public Integer getWrongCount() { return wrongCount; }
    public void setWrongCount(Integer wrongCount) { this.wrongCount = wrongCount; }
    public Integer getWrongTargetCount() { return wrongTargetCount; }
    public void setWrongTargetCount(Integer wrongTargetCount) { this.wrongTargetCount = wrongTargetCount; }
    public Integer getWrongValueCount() { return wrongValueCount; }
    public void setWrongValueCount(Integer wrongValueCount) { this.wrongValueCount = wrongValueCount; }
    public Boolean getHintShown() { return hintShown; }
    public void setHintShown(Boolean hintShown) { this.hintShown = hintShown; }
    public Long getTimeMs() { return timeMs; }
    public void setTimeMs(Long timeMs) { this.timeMs = timeMs; }
    public OffsetDateTime getCompletedAt() { return completedAt; }
    public void setCompletedAt(OffsetDateTime completedAt) { this.completedAt = completedAt; }
    public Double getWeight() { return weight; }
    public void setWeight(Double weight) { this.weight = weight; }
}
