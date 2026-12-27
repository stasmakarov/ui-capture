package io.uitrainer.platform.entity;

import io.jmix.core.DeletePolicy;
import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.entity.annotation.Listeners;
import io.jmix.core.entity.annotation.OnDelete;
import io.jmix.core.metamodel.annotation.Composition;
import io.jmix.core.metamodel.annotation.InstanceName;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.*;
import org.springframework.data.annotation.CreatedBy;
import org.springframework.data.annotation.CreatedDate;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@JmixEntity
@Listeners("uic_CourseDeleteListener")
@Table(name = "UIC_COURSE", indexes = {@Index(name = "IDX_UIC_COURSE_CODE", columnList = "CODE", unique = true)})
@Entity(name = "uic_Course")
public class Course {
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

    @InstanceName
    @Column(name = "TITLE", nullable = false)
    private String title;

    @Column(name = "CODE", nullable = false, unique = true)
    private String code;

    @Lob
    @Column(name = "DESCRIPTION")
    private String description;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "OWNER_ID")
    private User owner;

    @Column(name = "SHARING", nullable = false, length = 20)
    private String sharing = CourseSharing.NONE.getId();

    /**
     * {@code null} — «не задано» (курсы, созданные до появления признака).
     * При создании и сохранении через форму или API значение обязательно: {@code true} или {@code false}.
     */
    @Column(name = "CONTAINS_SENSITIVE_DATA")
    private Boolean containsSensitiveData;

    /** Публичный каталог {@code /free}: курс можно смотреть без входа. */
    @Column(name = "PUBLIC_ACCESS", nullable = false)
    private Boolean publicAccess = false;

    @Column(name = "STATUS", nullable = false, length = 20)
    private String status = CourseStatus.DRAFT.getId();

    @Column(name = "SUBMITTED_BY")
    private String submittedBy;

    @Composition
    @OnDelete(DeletePolicy.CASCADE)
    @OneToMany(mappedBy = "course")
    private List<CourseCoauthor> coauthors;

    @Composition
    @OnDelete(DeletePolicy.CASCADE)
    @OneToMany(mappedBy = "course")
    private List<CourseSharedWith> sharedWith;

    @Composition
    @OnDelete(DeletePolicy.DENY)
    @OrderBy("sortOrder")
    @OneToMany(mappedBy = "course")
    private List<Lesson> lessons;

    @Composition
    @OnDelete(DeletePolicy.CASCADE)
    @OrderBy("sortOrder")
    @OneToMany(mappedBy = "course")
    private List<CourseMaterial> materials;

    public List<Lesson> getLessons() { return lessons; }
    public void setLessons(List<Lesson> lessons) { this.lessons = lessons; }
    public List<CourseMaterial> getMaterials() { return materials; }
    public void setMaterials(List<CourseMaterial> materials) { this.materials = materials; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public User getOwner() { return owner; }
    public void setOwner(User owner) { this.owner = owner; }
    public CourseSharing getSharing() { return sharing == null ? null : CourseSharing.fromId(sharing); }
    public void setSharing(CourseSharing sharing) { this.sharing = sharing == null ? null : sharing.getId(); }
    public Boolean getContainsSensitiveData() { return containsSensitiveData; }
    public void setContainsSensitiveData(Boolean containsSensitiveData) { this.containsSensitiveData = containsSensitiveData; }
    public Boolean getPublicAccess() { return publicAccess; }
    public void setPublicAccess(Boolean publicAccess) { this.publicAccess = Boolean.TRUE.equals(publicAccess); }
    public CourseStatus getStatus() { return status == null ? null : CourseStatus.fromId(status); }
    public void setStatus(CourseStatus status) { this.status = status == null ? null : status.getId(); }
    public String getSubmittedBy() { return submittedBy; }
    public void setSubmittedBy(String submittedBy) { this.submittedBy = submittedBy; }
    public List<CourseCoauthor> getCoauthors() { return coauthors; }
    public void setCoauthors(List<CourseCoauthor> coauthors) { this.coauthors = coauthors; }
    public List<CourseSharedWith> getSharedWith() { return sharedWith; }
    public void setSharedWith(List<CourseSharedWith> sharedWith) { this.sharedWith = sharedWith; }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public OffsetDateTime getCreatedDate() { return createdDate; }
    public void setCreatedDate(OffsetDateTime createdDate) { this.createdDate = createdDate; }
}
