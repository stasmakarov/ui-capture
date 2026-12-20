package io.uitrainer.platform.entity;

import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.metamodel.annotation.DependsOnProperties;
import io.jmix.core.metamodel.annotation.InstanceName;
import io.jmix.core.metamodel.annotation.JmixEntity;
import jakarta.persistence.*;

import java.time.OffsetDateTime;
import java.util.UUID;

@JmixEntity
@Table(name = "UIC_SELF_ENROLLMENT", indexes = {
        @Index(name = "IDX_UIC_SELF_ENROLLMENT_STUDENT", columnList = "STUDENT_ID"),
        @Index(name = "IDX_UIC_SELF_ENROLLMENT_COURSE", columnList = "COURSE_ID"),
        @Index(name = "UQ_UIC_SELF_ENROLLMENT_STUDENT_COURSE", columnList = "STUDENT_ID, COURSE_ID", unique = true)
})
@Entity(name = "uic_SelfEnrollment")
public class SelfEnrollment {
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

    @JoinColumn(name = "COURSE_ID", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    private Course course;

    @Column(name = "ENROLLED_AT", nullable = false)
    private OffsetDateTime enrolledAt;

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public User getStudent() { return student; }
    public void setStudent(User student) { this.student = student; }
    public Course getCourse() { return course; }
    public void setCourse(Course course) { this.course = course; }
    public OffsetDateTime getEnrolledAt() { return enrolledAt; }
    public void setEnrolledAt(OffsetDateTime enrolledAt) { this.enrolledAt = enrolledAt; }

    @InstanceName
    @DependsOnProperties({"student", "course"})
    public String getInstanceName() {
        String studentName = student == null ? "" : student.getDisplayName();
        String courseTitle = course == null ? "" : course.getTitle();
        return (studentName + " — " + courseTitle).trim();
    }
}
