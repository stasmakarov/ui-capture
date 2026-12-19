package io.uitrainer.platform.entity;

import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.*;

import java.time.OffsetDateTime;
import java.util.UUID;

@JmixEntity
@Table(name = "UIC_ATTEMPT", indexes = {
        @Index(name = "IDX_UIC_ATTEMPT_STUDENT", columnList = "STUDENT_ID"),
        @Index(name = "IDX_UIC_ATTEMPT_LESSON", columnList = "LESSON_ID"),
        @Index(name = "IDX_UIC_ATTEMPT_VERSION", columnList = "LESSON_VERSION_ID"),
        @Index(name = "IDX_UIC_ATTEMPT_GROUP", columnList = "GROUP_ID"),
        @Index(name = "UQ_UIC_ATTEMPT_STUDENT_CLIENT", columnList = "STUDENT_ID, CLIENT_ID", unique = true)
})
@Entity(name = "uic_Attempt")
public class Attempt {
    @JmixGeneratedValue
    @Column(name = "ID", nullable = false)
    @Id
    private UUID id;

    @Version
    @Column(name = "VERSION", nullable = false)
    private Integer version;

    @JoinColumn(name = "STUDENT_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private User student;

    @JoinColumn(name = "LESSON_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private Lesson lesson;

    @JoinColumn(name = "LESSON_VERSION_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private LessonVersion lessonVersion;

    @JoinColumn(name = "GROUP_ID")
    @ManyToOne(fetch = FetchType.LAZY)
    private StudyGroup group;

    @Column(name = "MODE", nullable = false, length = 20)
    private String mode;

    @Column(name = "RENDER_MODE", nullable = false, length = 20)
    private String renderMode;

    @Column(name = "STATUS", nullable = false, length = 20)
    private String status = AttemptStatus.IN_PROGRESS.getId();

    @Column(name = "STARTED_AT", nullable = false)
    private OffsetDateTime startedAt;

    @Column(name = "FINISHED_AT")
    private OffsetDateTime finishedAt;

    @Column(name = "DURATION_MS")
    private Long durationMs;

    @Column(name = "MISTAKES")
    private Integer mistakes;

    @Column(name = "FIRST_TRY_CORRECT")
    private Integer firstTryCorrect;

    @Column(name = "STEP_COUNT")
    private Integer stepCount;

    @Column(name = "SCORE")
    private Integer score;

    @Column(name = "PASS_SCORE_APPLIED")
    private Integer passScoreApplied;

    @Column(name = "PASSED", nullable = false)
    private Boolean passed = false;

    @Column(name = "CLIENT_ID", nullable = false)
    private UUID clientId;

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public User getStudent() { return student; }
    public void setStudent(User student) { this.student = student; }
    public Lesson getLesson() { return lesson; }
    public void setLesson(Lesson lesson) { this.lesson = lesson; }
    public LessonVersion getLessonVersion() { return lessonVersion; }
    public void setLessonVersion(LessonVersion lessonVersion) { this.lessonVersion = lessonVersion; }
    public StudyGroup getGroup() { return group; }
    public void setGroup(StudyGroup group) { this.group = group; }
    public AttemptMode getMode() { return mode == null ? null : AttemptMode.fromId(mode); }
    public void setMode(AttemptMode mode) { this.mode = mode == null ? null : mode.getId(); }
    public RenderMode getRenderMode() { return renderMode == null ? null : RenderMode.fromId(renderMode); }
    public void setRenderMode(RenderMode renderMode) { this.renderMode = renderMode == null ? null : renderMode.getId(); }
    public AttemptStatus getStatus() { return status == null ? null : AttemptStatus.fromId(status); }
    public void setStatus(AttemptStatus status) { this.status = status == null ? null : status.getId(); }
    public OffsetDateTime getStartedAt() { return startedAt; }
    public void setStartedAt(OffsetDateTime startedAt) { this.startedAt = startedAt; }
    public OffsetDateTime getFinishedAt() { return finishedAt; }
    public void setFinishedAt(OffsetDateTime finishedAt) { this.finishedAt = finishedAt; }
    public Long getDurationMs() { return durationMs; }
    public void setDurationMs(Long durationMs) { this.durationMs = durationMs; }
    public Integer getMistakes() { return mistakes; }
    public void setMistakes(Integer mistakes) { this.mistakes = mistakes; }
    public Integer getFirstTryCorrect() { return firstTryCorrect; }
    public void setFirstTryCorrect(Integer firstTryCorrect) { this.firstTryCorrect = firstTryCorrect; }
    public Integer getStepCount() { return stepCount; }
    public void setStepCount(Integer stepCount) { this.stepCount = stepCount; }
    public Integer getScore() { return score; }
    public void setScore(Integer score) { this.score = score; }
    public Integer getPassScoreApplied() { return passScoreApplied; }
    public void setPassScoreApplied(Integer passScoreApplied) { this.passScoreApplied = passScoreApplied; }
    public Boolean getPassed() { return passed; }
    public void setPassed(Boolean passed) { this.passed = passed; }
    public UUID getClientId() { return clientId; }
    public void setClientId(UUID clientId) { this.clientId = clientId; }
}
