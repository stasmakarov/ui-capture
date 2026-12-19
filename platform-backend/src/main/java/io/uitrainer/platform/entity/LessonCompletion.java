package io.uitrainer.platform.entity;

import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.*;

import java.time.OffsetDateTime;
import java.util.UUID;

@JmixEntity
@Table(name = "UIC_LESSON_COMPLETION", indexes = {
        @Index(name = "IDX_UIC_LESSON_COMPLETION_STUDENT", columnList = "STUDENT_ID"),
        @Index(name = "IDX_UIC_LESSON_COMPLETION_LESSON", columnList = "LESSON_ID"),
        @Index(name = "UQ_UIC_LESSON_COMPLETION_STUDENT_LESSON", columnList = "STUDENT_ID, LESSON_ID", unique = true)
})
@Entity(name = "uic_LessonCompletion")
public class LessonCompletion {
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

    /** Версия, с которой зачёт перенесён при миграции ревизии. */
    @JoinColumn(name = "CREDITED_FROM_VERSION_ID")
    @ManyToOne(fetch = FetchType.LAZY)
    private LessonVersion creditedFromVersion;

    @JoinColumn(name = "ATTEMPT_ID")
    @ManyToOne(fetch = FetchType.LAZY)
    private Attempt attempt;

    @Column(name = "SOURCE", nullable = false, length = 20)
    private String source;

    @Column(name = "SCORE")
    private Integer score;

    @Column(name = "COMPLETED_AT", nullable = false)
    private OffsetDateTime completedAt;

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
    public LessonVersion getCreditedFromVersion() { return creditedFromVersion; }
    public void setCreditedFromVersion(LessonVersion creditedFromVersion) { this.creditedFromVersion = creditedFromVersion; }
    public Attempt getAttempt() { return attempt; }
    public void setAttempt(Attempt attempt) { this.attempt = attempt; }
    public CompletionSource getSource() { return source == null ? null : CompletionSource.fromId(source); }
    public void setSource(CompletionSource source) { this.source = source == null ? null : source.getId(); }
    public Integer getScore() { return score; }
    public void setScore(Integer score) { this.score = score; }
    public OffsetDateTime getCompletedAt() { return completedAt; }
    public void setCompletedAt(OffsetDateTime completedAt) { this.completedAt = completedAt; }
}
