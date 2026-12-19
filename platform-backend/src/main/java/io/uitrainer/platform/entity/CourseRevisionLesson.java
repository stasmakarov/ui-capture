package io.uitrainer.platform.entity;

import io.jmix.core.DeletePolicy;
import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.entity.annotation.OnDeleteInverse;
import io.jmix.core.metamodel.annotation.DependsOnProperties;
import io.jmix.core.metamodel.annotation.InstanceName;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

import java.util.UUID;

@JmixEntity
@Table(name = "UIC_COURSE_REVISION_LESSON", indexes = {
        @Index(name = "IDX_UIC_CRL_REVISION", columnList = "COURSE_REVISION_ID"),
        @Index(name = "IDX_UIC_CRL_VERSION", columnList = "LESSON_VERSION_ID"),
        @Index(name = "UQ_UIC_CRL_REVISION_VERSION", columnList = "COURSE_REVISION_ID, LESSON_VERSION_ID", unique = true)
})
@Entity(name = "uic_CourseRevisionLesson")
public class CourseRevisionLesson {
    @JmixGeneratedValue
    @Column(name = "ID", nullable = false)
    @Id
    private UUID id;

    @Version
    @Column(name = "VERSION", nullable = false)
    private Integer version;

    @OnDeleteInverse(DeletePolicy.CASCADE)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "COURSE_REVISION_ID", nullable = false)
    private CourseRevision courseRevision;

    @OnDeleteInverse(DeletePolicy.DENY)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "LESSON_VERSION_ID", nullable = false)
    private LessonVersion lessonVersion;

    @Column(name = "SORT_ORDER", nullable = false)
    private Integer sortOrder = 1;

    @Column(name = "REQUIRED", nullable = false)
    private Boolean required = true;

    @Min(0)
    @Max(100)
    @Column(name = "PASS_SCORE_OVERRIDE")
    private Integer passScoreOverride;

    public UUID getId() {
        return id;
    }

    public void setId(UUID id) {
        this.id = id;
    }

    public Integer getVersion() {
        return version;
    }

    public void setVersion(Integer version) {
        this.version = version;
    }

    public CourseRevision getCourseRevision() {
        return courseRevision;
    }

    public void setCourseRevision(CourseRevision courseRevision) {
        this.courseRevision = courseRevision;
    }

    public LessonVersion getLessonVersion() {
        return lessonVersion;
    }

    public void setLessonVersion(LessonVersion lessonVersion) {
        this.lessonVersion = lessonVersion;
    }

    public Integer getSortOrder() {
        return sortOrder;
    }

    public void setSortOrder(Integer sortOrder) {
        this.sortOrder = sortOrder;
    }

    public Boolean getRequired() {
        return required;
    }

    public void setRequired(Boolean required) {
        this.required = required;
    }

    public Integer getPassScoreOverride() {
        return passScoreOverride;
    }

    public void setPassScoreOverride(Integer passScoreOverride) {
        this.passScoreOverride = passScoreOverride;
    }

    @InstanceName
    @DependsOnProperties({"lessonVersion", "sortOrder"})
    public String getInstanceName() {
        String title = "";
        if (lessonVersion != null) {
            if (lessonVersion.getTitle() != null && !lessonVersion.getTitle().isBlank()) {
                title = lessonVersion.getTitle();
            } else if (lessonVersion.getLesson() != null) {
                title = lessonVersion.getLesson().getTitle();
            }
        }
        return (sortOrder == null ? "" : sortOrder + ". ") + title;
    }
}
