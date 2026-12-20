package io.uitrainer.platform.entity;

import io.jmix.core.DeletePolicy;
import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.entity.annotation.OnDeleteInverse;
import io.jmix.core.metamodel.annotation.DependsOnProperties;
import io.jmix.core.metamodel.annotation.InstanceName;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.*;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

@JmixEntity
@Table(name = "UIC_GROUP_COURSE", indexes = {
        @Index(name = "IDX_UIC_GROUP_COURSE_GROUP", columnList = "GROUP_ID"),
        @Index(name = "IDX_UIC_GROUP_COURSE_COURSE", columnList = "COURSE_ID"),
        @Index(name = "UQ_UIC_GROUP_COURSE", columnList = "GROUP_ID, COURSE_ID", unique = true),
        @Index(name = "IDX_UIC_GROUP_COURSE_ORDER", columnList = "GROUP_ID, SORT_ORDER")
})
@Entity(name = "uic_GroupCourse")
public class GroupCourse {
    @JmixGeneratedValue
    @Column(name = "ID", nullable = false)
    @Id
    private UUID id;

    @Version
    @Column(name = "VERSION", nullable = false)
    private Integer version;

    @JoinColumn(name = "GROUP_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private StudyGroup group;

    @OnDeleteInverse(DeletePolicy.DENY)
    @JoinColumn(name = "COURSE_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private Course course;

    /**
     * Закреплённая опубликованная ревизия. {@code null} — совместимость с назначениями до ревизий:
     * берётся последняя опубликованная ревизия курса, иначе живой состав {@code Course.lessons}.
     */
    @OnDeleteInverse(DeletePolicy.DENY)
    @JoinColumn(name = "COURSE_REVISION_ID")
    @ManyToOne(fetch = FetchType.LAZY)
    private CourseRevision courseRevision;

    @Column(name = "SORT_ORDER", nullable = false)
    private Integer sortOrder = 0;

    @Column(name = "DUE_DATE")
    private LocalDate dueDate;

    /** Курс открывается ученикам группы не раньше этого момента. {@code null} — доступен сразу. */
    @Column(name = "AVAILABLE_FROM")
    private OffsetDateTime availableFrom;

    @Min(0)
    @Max(100)
    @Column(name = "PASS_SCORE_OVERRIDE")
    private Integer passScoreOverride;

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public StudyGroup getGroup() { return group; }
    public void setGroup(StudyGroup group) { this.group = group; }
    public Course getCourse() { return course; }
    public void setCourse(Course course) { this.course = course; }
    public CourseRevision getCourseRevision() { return courseRevision; }
    public void setCourseRevision(CourseRevision courseRevision) { this.courseRevision = courseRevision; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
    public LocalDate getDueDate() { return dueDate; }
    public void setDueDate(LocalDate dueDate) { this.dueDate = dueDate; }
    public OffsetDateTime getAvailableFrom() { return availableFrom; }
    public void setAvailableFrom(OffsetDateTime availableFrom) { this.availableFrom = availableFrom; }
    public Integer getPassScoreOverride() { return passScoreOverride; }
    public void setPassScoreOverride(Integer passScoreOverride) { this.passScoreOverride = passScoreOverride; }

    @InstanceName
    @DependsOnProperties({"course", "sortOrder"})
    public String getInstanceName() {
        String title = course == null ? "" : course.getTitle();
        return sortOrder + ". " + title;
    }
}
