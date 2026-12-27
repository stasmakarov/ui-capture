package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.UUID;

/**
 * Видимость материалов курса совпадает с доступом к курсу в портале студента и публичном каталоге.
 */
@Service
public class CourseMaterialAccess {

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final CourseAccessService courseAccess;
    private final GroupProgressService groupProgress;
    private final SelfEnrollmentService selfEnrollments;

    public CourseMaterialAccess(DataManager dataManager, CurrentUserAccess access,
                                CourseAccessService courseAccess, GroupProgressService groupProgress,
                                SelfEnrollmentService selfEnrollments) {
        this.dataManager = dataManager;
        this.access = access;
        this.courseAccess = courseAccess;
        this.groupProgress = groupProgress;
        this.selfEnrollments = selfEnrollments;
    }

    public Course requirePublicCourse(UUID courseId) {
        Course course = loadCourse(courseId, true);
        if (!isPublicPublished(course)) {
            throw new AccessException("Курс не найден");
        }
        return course;
    }

    public Course requirePortalCourse(UUID courseId) {
        Course course = loadCourse(courseId, false);
        if (!canReadOnPortal(course)) {
            throw new AccessException("Курс не назначен");
        }
        return course;
    }

    public boolean canReadOnPortal(Course course) {
        if (course == null) {
            return false;
        }
        if (isPublicPublished(course)) {
            return true;
        }
        if (access.isAdmin() || access.isDirector() || access.isReviewer()) {
            return true;
        }
        if (courseAccess.canLead(course) || courseAccess.canEdit(course)) {
            return true;
        }
        if (!access.isStudent()) {
            return false;
        }
        User student = currentUserOrNull();
        if (student == null) {
            return false;
        }
        if (selfEnrollments.canAccessOpenCourse(student, course)) {
            return true;
        }
        return enrolledAndAccessible(student, course);
    }

    public boolean isPublicPublished(Course course) {
        return course != null
                && Boolean.TRUE.equals(course.getPublicAccess())
                && course.getStatus() == CourseStatus.PUBLISHED;
    }

    private boolean enrolledAndAccessible(User student, Course course) {
        List<GroupMember> members = dataManager.unconstrained().load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.student.id = :s and m.group.status = :st")
                .parameter("s", student.getId())
                .parameter("st", GroupStatus.ACTIVE.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("group", FetchPlan.BASE))
                .list();
        for (GroupMember member : members) {
            StudyGroup group = member.getGroup();
            if (group == null) {
                continue;
            }
            Long assigned = dataManager.unconstrained().loadValue(
                            "select count(gc) from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c",
                            Long.class)
                    .parameter("g", group.getId())
                    .parameter("c", course.getId())
                    .one();
            if (assigned == null || assigned == 0) {
                continue;
            }
            if (groupProgress.isCourseAccessible(group, student, course)) {
                return true;
            }
        }
        return false;
    }

    private Course loadCourse(UUID courseId, boolean notFoundMessage) {
        if (courseId == null) {
            throw new ValidationException("Не задан идентификатор курса");
        }
        return dataManager.unconstrained().load(Course.class)
                .id(courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElseThrow(() -> new AccessException(notFoundMessage ? "Курс не найден" : "Курс не назначен"));
    }

    private User currentUserOrNull() {
        try {
            String username = access.username();
            if (username == null || "anonymous".equals(username)) {
                return null;
            }
            return dataManager.unconstrained().load(User.class)
                    .query("select u from User u where u.username = :u")
                    .parameter("u", username)
                    .optional()
                    .orElse(null);
        } catch (RuntimeException e) {
            return null;
        }
    }
}
