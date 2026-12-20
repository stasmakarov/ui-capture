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
import jakarta.persistence.Lob;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.OffsetDateTime;
import java.util.UUID;

@JmixEntity
@Table(name = "UIC_GROUP_REVISION_MIGRATION", indexes = {
        @Index(name = "IDX_UIC_GRM_GROUP_COURSE", columnList = "GROUP_COURSE_ID"),
        @Index(name = "IDX_UIC_GRM_TO_REVISION", columnList = "TO_REVISION_ID")
})
@Entity(name = "uic_GroupRevisionMigration")
public class GroupRevisionMigration {
    @JmixGeneratedValue
    @Column(name = "ID", nullable = false)
    @Id
    private UUID id;

    @Version
    @Column(name = "VERSION", nullable = false)
    private Integer version;

    @OnDeleteInverse(DeletePolicy.CASCADE)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "GROUP_COURSE_ID", nullable = false)
    private GroupCourse groupCourse;

    @OnDeleteInverse(DeletePolicy.DENY)
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "FROM_REVISION_ID")
    private CourseRevision fromRevision;

    @OnDeleteInverse(DeletePolicy.DENY)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "TO_REVISION_ID", nullable = false)
    private CourseRevision toRevision;

    @Column(name = "MIGRATED_BY", nullable = false)
    private String migratedBy;

    @Column(name = "MIGRATED_AT", nullable = false)
    private OffsetDateTime migratedAt;

    @Lob
    @Column(name = "SUMMARY_JSON")
    private String summaryJson;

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

    public GroupCourse getGroupCourse() {
        return groupCourse;
    }

    public void setGroupCourse(GroupCourse groupCourse) {
        this.groupCourse = groupCourse;
    }

    public CourseRevision getFromRevision() {
        return fromRevision;
    }

    public void setFromRevision(CourseRevision fromRevision) {
        this.fromRevision = fromRevision;
    }

    public CourseRevision getToRevision() {
        return toRevision;
    }

    public void setToRevision(CourseRevision toRevision) {
        this.toRevision = toRevision;
    }

    public String getMigratedBy() {
        return migratedBy;
    }

    public void setMigratedBy(String migratedBy) {
        this.migratedBy = migratedBy;
    }

    public OffsetDateTime getMigratedAt() {
        return migratedAt;
    }

    public void setMigratedAt(OffsetDateTime migratedAt) {
        this.migratedAt = migratedAt;
    }

    public String getSummaryJson() {
        return summaryJson;
    }

    public void setSummaryJson(String summaryJson) {
        this.summaryJson = summaryJson;
    }

    @InstanceName
    @DependsOnProperties({"migratedAt", "migratedBy"})
    public String getInstanceName() {
        String actor = migratedBy == null ? "" : migratedBy;
        return actor.isEmpty() ? "Миграция редакции" : "Миграция · " + actor;
    }
}
