package io.uitrainer.platform.entity;

import io.jmix.core.DeletePolicy;
import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.entity.annotation.OnDelete;
import io.jmix.core.entity.annotation.OnDeleteInverse;
import io.jmix.core.metamodel.annotation.Composition;
import io.jmix.core.metamodel.annotation.DependsOnProperties;
import io.jmix.core.metamodel.annotation.InstanceName;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.Lob;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import org.springframework.data.annotation.CreatedBy;
import org.springframework.data.annotation.CreatedDate;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@JmixEntity
@Table(name = "UIC_COURSE_REVISION", indexes = {
        @Index(name = "IDX_COURSE_REVISION_COURSE_ID", columnList = "COURSE_ID"),
        @Index(name = "UQ_UIC_COURSE_REVISION_NO", columnList = "COURSE_ID, REVISION_NO", unique = true)
})
@Entity(name = "uic_CourseRevision")
public class CourseRevision {
    @JmixGeneratedValue
    @Column(name = "ID", nullable = false)
    @Id
    private UUID id;

    @Version
    @Column(name = "VERSION", nullable = false)
    private Integer version;

    @CreatedBy
    @Column(name = "CREATED_BY")
    private String createdBy;

    @CreatedDate
    @Column(name = "CREATED_DATE")
    private OffsetDateTime createdDate;

    @OnDeleteInverse(DeletePolicy.CASCADE)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "COURSE_ID", nullable = false)
    private Course course;

    @Column(name = "REVISION_NO", nullable = false)
    private Integer revisionNumber;

    @Column(name = "STATUS", nullable = false, length = 20)
    private String status = CourseRevisionStatus.DRAFT.getId();

    /** Необязательный changelog ревизии. Колонка CHANGE_NOTE сохранена от заглушки M2. */
    @Lob
    @Column(name = "CHANGE_NOTE")
    private String notes;

    @Column(name = "PUBLISHED_AT")
    private OffsetDateTime publishedAt;

    @Column(name = "SUBMITTED_BY")
    private String submittedBy;

    @Composition
    @OnDelete(DeletePolicy.CASCADE)
    @OrderBy("sortOrder")
    @OneToMany(mappedBy = "courseRevision")
    private List<CourseRevisionLesson> lessons;

    public Course getCourse() {
        return course;
    }

    public void setCourse(Course course) {
        this.course = course;
    }

    public Integer getRevisionNumber() {
        return revisionNumber;
    }

    public void setRevisionNumber(Integer revisionNumber) {
        this.revisionNumber = revisionNumber;
    }

    public CourseRevisionStatus getStatus() {
        return status == null ? null : CourseRevisionStatus.fromId(status);
    }

    public void setStatus(CourseRevisionStatus status) {
        this.status = status == null ? null : status.getId();
    }

    public String getNotes() {
        return notes;
    }

    public void setNotes(String notes) {
        this.notes = notes;
    }

    public OffsetDateTime getPublishedAt() {
        return publishedAt;
    }

    public void setPublishedAt(OffsetDateTime publishedAt) {
        this.publishedAt = publishedAt;
    }

    public String getSubmittedBy() {
        return submittedBy;
    }

    public void setSubmittedBy(String submittedBy) {
        this.submittedBy = submittedBy;
    }

    public List<CourseRevisionLesson> getLessons() {
        return lessons;
    }

    public void setLessons(List<CourseRevisionLesson> lessons) {
        this.lessons = lessons;
    }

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

    public String getCreatedBy() {
        return createdBy;
    }

    public void setCreatedBy(String createdBy) {
        this.createdBy = createdBy;
    }

    public OffsetDateTime getCreatedDate() {
        return createdDate;
    }

    public void setCreatedDate(OffsetDateTime createdDate) {
        this.createdDate = createdDate;
    }

    @InstanceName
    @DependsOnProperties({"revisionNumber", "status"})
    public String getInstanceName() {
        String label = revisionNumber == null ? "Редакция" : "v" + revisionNumber;
        CourseRevisionStatus current = getStatus();
        if (current == CourseRevisionStatus.DRAFT) {
            return label + " · черновик";
        }
        if (current == CourseRevisionStatus.REVIEW) {
            return label + " · на проверке";
        }
        if (current == CourseRevisionStatus.ARCHIVED) {
            return label + " · архив";
        }
        return label;
    }
}
