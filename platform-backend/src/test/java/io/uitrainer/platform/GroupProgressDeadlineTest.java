package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupCourseProgress;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.GroupProgressService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.LessonProgressService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class GroupProgressDeadlineTest {

    @Autowired
    LessonImportService importService;
    @Autowired
    LessonLifecycleService lifecycle;
    @Autowired
    LessonProgressService lessonProgress;
    @Autowired
    GroupProgressService groupProgress;
    @Autowired
    GroupLifecycleService groupLifecycle;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void pastDueDateMarksUnfinishedCourseOverdue() {
        Course course = course("Срок прошёл");
        UUID lessonId = publishLesson(course, "due-open");
        StudyGroup group = groupWithDueDate("due-open", course, LocalDate.now().minusDays(1));

        groupProgress.recalculate(group, student(), course);
        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.OVERDUE);
        assertThat(stored(group, course).getStatus()).isEqualTo(CourseProgressStatus.OVERDUE);

        auth.withUser("student", () -> {
            lessonProgress.startLesson(lessonId);
            return null;
        });
        groupProgress.recalculate(group, student(), course);
        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.OVERDUE);
        assertThat(stored(group, course).getStatus()).isEqualTo(CourseProgressStatus.OVERDUE);
    }

    @Test
    void dueDateTodayIsNotOverdue() {
        Course course = course("Срок сегодня");
        publishLesson(course, "due-today");
        StudyGroup group = groupWithDueDate("due-today", course, LocalDate.now());

        groupProgress.recalculate(group, student(), course);
        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.NOT_STARTED);
    }

    @Test
    void completedCourseStaysCompletedAfterDueDate() {
        Course course = course("Уже пройден");
        UUID lessonId = publishLesson(course, "due-done");
        StudyGroup group = groupWithDueDate("due-done", course, LocalDate.now().plusDays(3));

        auth.withUser("student", () -> {
            lessonProgress.completeLesson(lessonId);
            return null;
        });
        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.COMPLETED);

        setDueDate(group, course, LocalDate.now().minusDays(2));
        groupProgress.recalculate(group, student(), course);

        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.COMPLETED);
        assertThat(stored(group, course).getStatus()).isEqualTo(CourseProgressStatus.COMPLETED);
    }

    @Test
    void completingAfterOverdueRestoresCompleted() {
        Course course = course("Догнал срок");
        UUID lessonId = publishLesson(course, "due-catch");
        StudyGroup group = groupWithDueDate("due-catch", course, LocalDate.now().minusDays(1));
        groupProgress.recalculate(group, student(), course);
        assertThat(stored(group, course).getStatus()).isEqualTo(CourseProgressStatus.OVERDUE);

        auth.withUser("student", () -> {
            lessonProgress.completeLesson(lessonId);
            return null;
        });

        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.COMPLETED);
        assertThat(stored(group, course).getStatus()).isEqualTo(CourseProgressStatus.COMPLETED);
    }

    private GroupCourseProgress stored(StudyGroup group, Course course) {
        return dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s and p.course.id = :c")
                .parameter("g", group.getId())
                .parameter("s", student().getId())
                .parameter("c", course.getId())
                .one();
    }

    private void setDueDate(StudyGroup group, Course course, LocalDate dueDate) {
        auth.withUser("trainer", () -> {
            GroupCourse line = dataManager.load(GroupCourse.class)
                    .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                    .parameter("g", group.getId())
                    .parameter("c", course.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                            .add("group", FetchPlan.BASE)
                            .add("course", FetchPlan.BASE))
                    .one();
            line.setDueDate(dueDate);
            dataManager.save(line);
            return null;
        });
    }

    private StudyGroup groupWithDueDate(String name, Course course, LocalDate dueDate) {
        return auth.withUser("trainer", () -> {
            User owner = user("trainer");
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName(name + "-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(owner);
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            group = dataManager.save(group);
            GroupCourse line = dataManager.create(GroupCourse.class);
            line.setGroup(group);
            line.setCourse(course);
            line.setSortOrder(1);
            line.setDueDate(dueDate);
            dataManager.save(line);
            GroupMember member = dataManager.create(GroupMember.class);
            member.setGroup(group);
            member.setStudent(student());
            dataManager.save(member);
            return groupLifecycle.activate(group.getId());
        });
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("due"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setStatus(io.uitrainer.platform.entity.CourseStatus.PUBLISHED);
            return dataManager.save(course);
        });
    }

    private UUID publishLesson(Course course, String prefix) {
        return auth.withUser("trainer", () -> {
            UUID id = importService.importPackage(
                    TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test").lesson().getId();
            lifecycle.transition(id, LessonStatus.PUBLISHED, null);
            return id;
        });
    }

    private User student() {
        return user("student");
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
