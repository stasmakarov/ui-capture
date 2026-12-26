package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Список студентов, профиль и привязки к группам и курсам. */
@Service
public class StudentDirectoryService {

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final UserProvisioning provisioning;
    private final SelfEnrollmentService enrollments;

    public StudentDirectoryService(DataManager dataManager, CurrentUserAccess access,
                                   UserProvisioning provisioning, SelfEnrollmentService enrollments) {
        this.dataManager = dataManager;
        this.access = access;
        this.provisioning = provisioning;
        this.enrollments = enrollments;
    }

    public void requireStaff() {
        if (!access.isAdmin() && !access.isTrainer()) {
            throw new AccessException("Список студентов доступен преподавателю и администратору");
        }
    }

    public List<User> listStudents() {
        requireStaff();
        List<String> usernames = dataManager.unconstrained().loadValue(
                        "select distinct r.username from sec_RoleAssignmentEntity r "
                                + "where r.roleCode = :code and r.roleType = 'resource'", String.class)
                .parameter("code", StudentRole.CODE)
                .list();
        List<User> students = new ArrayList<>();
        for (String username : usernames) {
            User user = dataManager.unconstrained().load(User.class)
                    .query("select u from User u where u.username = :u")
                    .parameter("u", username)
                    .fetchPlan(fp -> fp.add("username").add("firstName").add("lastName").add("phone").add("active"))
                    .optional()
                    .orElse(null);
            if (user != null) {
                students.add(user);
            }
        }
        students.sort(Comparator.comparing(User::getDisplayName, String.CASE_INSENSITIVE_ORDER));
        return students;
    }

    public User requireStudent(UUID id) {
        requireStaff();
        if (id == null) {
            throw new ValidationException("Не задан студент");
        }
        User user = dataManager.unconstrained().load(User.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("username").add("firstName").add("lastName").add("phone").add("email").add("active"))
                .optional()
                .orElseThrow(() -> new AccessException("Студент не найден"));
        if (!hasStudentRole(user.getUsername())) {
            throw new AccessException("Пользователь не является студентом");
        }
        return user;
    }

    @Transactional
    public User updateProfile(UUID id, String firstName, String lastName, String phone, Boolean active) {
        User user = requireStudent(id);
        String normalizedPhone = blankToNull(phone);
        if (normalizedPhone != null && normalizedPhone.length() > UserProfileService.PHONE_MAX_LENGTH) {
            throw new ValidationException("Телефон не должен быть длиннее 64 символов");
        }
        user.setFirstName(blankToNull(firstName));
        user.setLastName(blankToNull(lastName));
        user.setPhone(normalizedPhone);
        if (access.isAdmin() && active != null) {
            user.setActive(active);
        }
        return dataManager.unconstrained().save(user);
    }

    public void setActive(String username, boolean active) {
        requireStaff();
        if (!access.isAdmin()) {
            throw new AccessException("Блокировать студента может только администратор");
        }
        provisioning.setActive(username, active);
    }

    public List<GroupMember> groupsOf(UUID studentId) {
        requireStudent(studentId);
        return dataManager.unconstrained().load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.student.id = :s order by m.group.name")
                .parameter("s", studentId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("group", g -> g.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                        .add("student", FetchPlan.BASE))
                .list()
                .stream()
                .filter(this::canSeeGroup)
                .toList();
    }

    public List<StudyGroup> availableGroups(UUID studentId) {
        requireStudent(studentId);
        Set<UUID> already = new HashSet<>();
        for (GroupMember member : groupsOf(studentId)) {
            if (member.getGroup() != null) {
                already.add(member.getGroup().getId());
            }
        }
        List<StudyGroup> groups = dataManager.unconstrained().load(StudyGroup.class)
                .query("select g from uic_StudyGroup g order by g.name")
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .list();
        List<StudyGroup> available = new ArrayList<>();
        for (StudyGroup group : groups) {
            if (!already.contains(group.getId()) && canEditGroup(group)) {
                available.add(group);
            }
        }
        return available;
    }

    @Transactional
    public void addToGroup(UUID studentId, UUID groupId) {
        User student = requireStudent(studentId);
        StudyGroup group = requireEditableGroup(groupId);
        boolean exists = dataManager.unconstrained().load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.student.id = :s and m.group.id = :g")
                .parameter("s", studentId)
                .parameter("g", groupId)
                .optional()
                .isPresent();
        if (exists) {
            throw new ConflictException("Студент уже состоит в этой группе");
        }
        GroupMember member = dataManager.unconstrained().create(GroupMember.class);
        member.setStudent(student);
        member.setGroup(group);
        dataManager.unconstrained().save(member);
    }

    @Transactional
    public void removeFromGroup(UUID memberId) {
        requireStaff();
        GroupMember member = dataManager.unconstrained().load(GroupMember.class)
                .id(memberId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("group", fp2 -> fp2.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                        .add("student", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Запись о группе не найдена"));
        if (!canEditGroup(member.getGroup())) {
            throw new AccessException("Недостаточно прав для изменения состава группы");
        }
        dataManager.unconstrained().remove(member);
    }

    public List<CourseRow> coursesOf(UUID studentId) {
        User student = requireStudent(studentId);
        List<CourseRow> rows = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        for (GroupMember member : groupsOf(studentId)) {
            StudyGroup group = member.getGroup();
            if (group == null) {
                continue;
            }
            List<GroupCourse> courses = dataManager.unconstrained().load(GroupCourse.class)
                    .query("select c from uic_GroupCourse c where c.group.id = :g order by c.sortOrder")
                    .parameter("g", group.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                    .list();
            for (GroupCourse groupCourse : courses) {
                Course course = groupCourse.getCourse();
                if (course == null) {
                    continue;
                }
                rows.add(new CourseRow(course.getId(), course.getTitle(), "Группа «" + group.getName() + "»",
                        null, false));
                seen.add(course.getId());
            }
        }
        for (SelfEnrollment enrollment : enrollments.enrollmentsOf(student)) {
            Course course = enrollment.getCourse();
            if (course == null) {
                continue;
            }
            rows.add(new CourseRow(course.getId(), course.getTitle(), "Самозапись",
                    enrollment.getId(), access.isAdmin()));
            seen.add(course.getId());
        }
        rows.sort(Comparator.comparing(CourseRow::title, String.CASE_INSENSITIVE_ORDER));
        return rows;
    }

    public List<Course> enrollableCourses(UUID studentId) {
        User student = requireStudent(studentId);
        if (!access.isAdmin()) {
            return List.of();
        }
        Set<UUID> enrolled = new HashSet<>();
        for (SelfEnrollment enrollment : enrollments.enrollmentsOf(student)) {
            if (enrollment.getCourse() != null) {
                enrolled.add(enrollment.getCourse().getId());
            }
        }
        List<Course> open = dataManager.unconstrained().load(Course.class)
                .query("select c from uic_Course c where c.publicAccess = true order by c.title")
                .fetchPlan(FetchPlan.BASE)
                .list();
        return open.stream().filter(course -> !enrolled.contains(course.getId())).toList();
    }

    @Transactional
    public void enroll(UUID studentId, UUID courseId) {
        User student = requireStudent(studentId);
        if (!access.isAdmin()) {
            throw new AccessException("Записать студента на курс может только администратор");
        }
        enrollments.enroll(student, courseId);
    }

    @Transactional
    public void unenroll(UUID enrollmentId) {
        requireStaff();
        if (!access.isAdmin()) {
            throw new AccessException("Отписать студента от курса может только администратор");
        }
        enrollments.unenroll(enrollmentId);
    }

    public boolean canEditGroups() {
        return access.isAdmin() || access.isTrainer();
    }

    private boolean hasStudentRole(String username) {
        return dataManager.unconstrained().load(RoleAssignmentEntity.class)
                .query("select r from sec_RoleAssignmentEntity r where r.username = :u and r.roleCode = :c and r.roleType = 'resource'")
                .parameter("u", username)
                .parameter("c", StudentRole.CODE)
                .optional()
                .isPresent();
    }

    private StudyGroup requireEditableGroup(UUID groupId) {
        StudyGroup group = dataManager.unconstrained().load(StudyGroup.class)
                .id(groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Группа не найдена"));
        if (!canEditGroup(group)) {
            throw new AccessException("Недостаточно прав для изменения состава группы");
        }
        return group;
    }

    private boolean canSeeGroup(GroupMember member) {
        if (access.isAdmin()) {
            return true;
        }
        return canEditGroup(member.getGroup()) || ownsGroup(member.getGroup());
    }

    private boolean canEditGroup(StudyGroup group) {
        if (group == null) {
            return false;
        }
        if (access.isAdmin()) {
            return true;
        }
        return access.isTrainer() && ownsGroup(group);
    }

    private boolean ownsGroup(StudyGroup group) {
        return group != null && group.getOwner() != null
                && access.username() != null
                && access.username().equals(group.getOwner().getUsername());
    }

    private static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    public record CourseRow(UUID courseId, String title, String source, UUID enrollmentId, boolean canUnenroll) {
    }
}
