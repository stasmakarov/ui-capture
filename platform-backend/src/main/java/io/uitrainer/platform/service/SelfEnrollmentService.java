package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.TimeSource;
import io.jmix.data.exception.UniqueConstraintViolationException;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.User;
import jakarta.persistence.PersistenceException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

@Service
public class SelfEnrollmentService {

    private final DataManager dataManager;
    private final TimeSource timeSource;
    private final CourseRevisionService courseRevisions;

    public SelfEnrollmentService(DataManager dataManager, TimeSource timeSource,
                                 CourseRevisionService courseRevisions) {
        this.dataManager = dataManager;
        this.timeSource = timeSource;
        this.courseRevisions = courseRevisions;
    }

    public Course requireOpenCourse(UUID courseId) {
        if (courseId == null) {
            throw new ValidationException("Не задан идентификатор курса");
        }
        Course course = dataManager.unconstrained().load(Course.class)
                .id(courseId)
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElseThrow(() -> new AccessException("Курс не найден"));
        if (course.getStatus() != CourseStatus.PUBLISHED || !Boolean.TRUE.equals(course.getPublicAccess())) {
            throw new AccessException("Курс недоступен для самозаписи");
        }
        return course;
    }

    public boolean isEnrolled(UUID studentId, UUID courseId) {
        if (studentId == null || courseId == null) {
            return false;
        }
        Long count = dataManager.unconstrained().loadValue(
                        "select count(e) from uic_SelfEnrollment e where e.student.id = :s and e.course.id = :c",
                        Long.class)
                .parameter("s", studentId)
                .parameter("c", courseId)
                .one();
        return count != null && count > 0;
    }

    public boolean canAccessOpenCourse(User student, Course course) {
        if (student == null || course == null || course.getId() == null) {
            return false;
        }
        if (course.getStatus() != CourseStatus.PUBLISHED || !Boolean.TRUE.equals(course.getPublicAccess())) {
            return false;
        }
        return isEnrolled(student.getId(), course.getId());
    }

    public boolean canOpenLesson(User student, Lesson lesson) {
        if (student == null || lesson == null || lesson.getCourse() == null) {
            return false;
        }
        Course course = lesson.getCourse();
        if (!canAccessOpenCourse(student, course)) {
            Course loaded = dataManager.unconstrained().load(Course.class)
                    .id(course.getId())
                    .fetchPlan(FetchPlan.BASE)
                    .optional()
                    .orElse(null);
            if (!canAccessOpenCourse(student, loaded)) {
                return false;
            }
            course = loaded;
        }
        for (CourseRevisionService.EffectiveLesson item : courseRevisions.resolvePublishedLessons(course.getId())) {
            if (item.lesson() != null && lesson.getId().equals(item.lesson().getId())) {
                return true;
            }
        }
        return false;
    }

    public List<SelfEnrollment> enrollmentsOf(User student) {
        return dataManager.unconstrained().load(SelfEnrollment.class)
                .query("select e from uic_SelfEnrollment e where e.student.id = :s order by e.enrolledAt desc")
                .parameter("s", student.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("student", FetchPlan.BASE))
                .list();
    }

    public SelfEnrollment find(User student, UUID courseId) {
        if (student == null || courseId == null) {
            return null;
        }
        return dataManager.unconstrained().load(SelfEnrollment.class)
                .query("select e from uic_SelfEnrollment e where e.student.id = :s and e.course.id = :c")
                .parameter("s", student.getId())
                .parameter("c", courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("student", FetchPlan.BASE))
                .optional()
                .orElse(null);
    }

    @Transactional
    public EnrollResult enroll(User student, UUID courseId) {
        if (student == null || student.getId() == null) {
            throw new ValidationException("Не задан студент");
        }
        Course course = requireOpenCourse(courseId);
        SelfEnrollment existing = find(student, course.getId());
        if (existing != null) {
            return new EnrollResult(existing, false);
        }
        SelfEnrollment row = dataManager.unconstrained().create(SelfEnrollment.class);
        row.setStudent(student);
        row.setCourse(course);
        row.setEnrolledAt(timeSource.now().toOffsetDateTime());
        try {
            SelfEnrollment saved = dataManager.unconstrained().save(row);
            return new EnrollResult(reload(saved.getId()), true);
        } catch (DataIntegrityViolationException | PersistenceException | UniqueConstraintViolationException ex) {
            SelfEnrollment raced = find(student, course.getId());
            if (raced != null) {
                return new EnrollResult(raced, false);
            }
            throw ex;
        }
    }

    @Transactional
    public void unenroll(UUID enrollmentId) {
        if (enrollmentId == null) {
            throw new ValidationException("Не задана запись");
        }
        SelfEnrollment row = dataManager.unconstrained().load(SelfEnrollment.class)
                .id(enrollmentId)
                .optional()
                .orElseThrow(() -> new AccessException("Запись не найдена"));
        dataManager.unconstrained().remove(row);
    }

    private SelfEnrollment reload(UUID id) {
        return dataManager.unconstrained().load(SelfEnrollment.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("student", FetchPlan.BASE))
                .one();
    }

    public record EnrollResult(SelfEnrollment enrollment, boolean created) {
    }
}
