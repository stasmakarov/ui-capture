package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.GroupProgressService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.StudentPortalService;
import io.uitrainer.platform.service.TrainerReportService;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class CourseRevisionServiceTest {

    @Autowired
    CourseRevisionService revisions;
    @Autowired
    LessonImportService importService;
    @Autowired
    LessonLifecycleService lifecycle;
    @Autowired
    GroupLifecycleService groupLifecycle;
    @Autowired
    GroupProgressService groupProgress;
    @Autowired
    StudentPortalService portal;
    @Autowired
    TrainerReportService reports;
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
    void snapshotDraftPublishAndImmutability() {
        Course course = course("Ревизии ЖЦ");
        UUID first = publishLesson(course, "rev-a");
        UUID second = publishLesson(course, "rev-b");

        CourseRevision draft = auth.withUser("trainer", () -> revisions.createDraftFromCourse(course));
        assertThat(draft.getStatus()).isEqualTo(CourseRevisionStatus.DRAFT);
        assertThat(draft.getRevisionNumber()).isEqualTo(1);
        assertThat(draft.getLessons()).hasSize(2);

        CourseRevisionLesson extra = draft.getLessons().get(0);
        auth.withUser("trainer", () -> revisions.updateDraftLesson(extra, 2, true, 90));
        CourseRevision edited = reload(draft.getId());
        assertThat(edited.getLessons().stream().map(CourseRevisionLesson::getPassScoreOverride))
                .contains(90);

        CourseRevision published = auth.withUser("trainer", () -> revisions.publishRevision(draft, "Первая публикация"));
        assertThat(published.getStatus()).isEqualTo(CourseRevisionStatus.PUBLISHED);
        assertThat(published.getPublishedAt()).isNotNull();
        assertThat(published.getNotes()).isEqualTo("Первая публикация");

        LessonVersion version = publishedVersion(first);
        assertThatThrownBy(() -> auth.withUser("trainer", () ->
                revisions.addDraftLesson(published, version, 3, true, null)))
                .isInstanceOf(ConflictException.class);
        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            CourseRevisionLesson row = reload(published.getId()).getLessons().get(0);
            dataManager.save(row);
            return null;
        })).isInstanceOf(RuntimeException.class);

        CourseRevision next = auth.withUser("trainer", () -> revisions.createDraftFromRevision(published));
        assertThat(next.getRevisionNumber()).isEqualTo(2);
        assertThat(next.getStatus()).isEqualTo(CourseRevisionStatus.DRAFT);
        assertThat(next.getLessons()).hasSize(2);

        CourseRevision empty = auth.withUser("trainer", () -> revisions.createDraftFromCourse(course("Пустой курс")));
        assertThatThrownBy(() -> auth.withUser("trainer", () -> revisions.publishRevision(empty, null)))
                .isInstanceOf(ValidationException.class);

        assertThat(second).isNotNull();
    }

    @Test
    void pinnedGroupKeepsRevisionOneAfterRevisionTwoIsPublished() {
        Course course = course("Закреплённая ревизия");
        UUID lessonA = publishLesson(course, "pin-a");
        CourseRevision rev1 = publishSnapshot(course, "v1");
        StudyGroup group = groupPinnedAfterPublish(course);
        GroupCourse line = groupCourse(group, course);
        assertThat(line.getCourseRevision()).isNotNull();
        assertThat(line.getCourseRevision().getId()).isEqualTo(rev1.getId());

        UUID lessonB = publishLesson(course, "pin-b");
        CourseRevision rev2 = publishSnapshot(course, "v2");
        assertThat(rev2.getRevisionNumber()).isEqualTo(2);
        assertThat(rev2.getLessons()).hasSize(2);

        GroupCourse pinned = groupCourse(group, course);
        List<CourseRevisionService.EffectiveLesson> effective = revisions.resolveEffectiveLessons(pinned);
        assertThat(effective).extracting(item -> item.lesson().getId()).containsExactly(lessonA);
        assertThat(effective).extracting(item -> item.lesson().getId()).doesNotContain(lessonB);

        Map<String, Object> portalCourse = auth.withUser("student", () -> portal.myCourse(course.getId(), group.getId()));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> lessons = (List<Map<String, Object>>) portalCourse.get("lessons");
        assertThat(lessons).hasSize(1);
        assertThat(lessons.get(0).get("lessonId")).isEqualTo(lessonA);
        assertThat(portalCourse.get("totalLessons")).isEqualTo(1);

        assertThat(groupProgress.snapshot(group, student()).published(course.getId())).isEqualTo(1);
        assertThat(groupProgress.status(group, student(), course)).isEqualTo(CourseProgressStatus.NOT_STARTED);

        TrainerReportService.CourseReport report = auth.withUser("trainer",
                () -> reports.buildReport(group.getId(), course.getId()));
        assertThat(report.lessons()).hasSize(1);
        assertThat(report.lessons().get(0).lessonId()).isEqualTo(lessonA);
        assertThat(report.students().get(0).totalLessons()).isEqualTo(1);
    }

    @Test
    void nullCourseRevisionFallsBackToLivePublishedLessons() {
        Course course = course("Без закрепления");
        UUID lessonA = publishLesson(course, "fb-a");
        StudyGroup group = groupWithoutRevision(course);
        GroupCourse line = groupCourse(group, course);
        assertThat(line.getCourseRevision()).isNull();

        List<CourseRevisionService.EffectiveLesson> before = revisions.resolveEffectiveLessons(line);
        assertThat(before).extracting(item -> item.lesson().getId()).containsExactly(lessonA);

        UUID lessonB = publishLesson(course, "fb-b");
        GroupCourse stillOpen = groupCourse(group, course);
        assertThat(stillOpen.getCourseRevision()).isNull();
        assertThat(revisions.resolveEffectiveLessons(stillOpen))
                .extracting(item -> item.lesson().getId())
                .containsExactly(lessonA, lessonB);

        Map<String, Object> portalCourse = auth.withUser("student", () -> portal.myCourse(course.getId(), group.getId()));
        assertThat(portalCourse.get("totalLessons")).isEqualTo(2);
        assertThat(groupProgress.snapshot(group, student()).published(course.getId())).isEqualTo(2);

        TrainerReportService.CourseReport report = auth.withUser("trainer",
                () -> reports.buildReport(group.getId(), course.getId()));
        assertThat(report.lessons()).extracting(TrainerReportService.LessonColumn::lessonId)
                .containsExactly(lessonA, lessonB);
    }

    @Test
    void archiveRejectedWhilePinned() {
        Course course = course("Архив ревизии");
        publishLesson(course, "arc-a");
        CourseRevision rev1 = publishSnapshot(course, "archive-me");
        groupPinnedAfterPublish(course);
        assertThatThrownBy(() -> auth.withUser("trainer", () -> revisions.archiveRevision(rev1)))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("закреплена");
    }

    private CourseRevision publishSnapshot(Course course, String notes) {
        return auth.withUser("trainer", () -> {
            CourseRevision draft = revisions.createDraftFromCourse(course);
            return revisions.publishRevision(draft, notes);
        });
    }

    private StudyGroup groupPinnedAfterPublish(Course course) {
        return auth.withUser("trainer", () -> {
            StudyGroup group = saveGroup("pin", course);
            GroupMember member = dataManager.create(GroupMember.class);
            member.setGroup(group);
            member.setStudent(student());
            dataManager.save(member);
            return groupLifecycle.activate(group.getId());
        });
    }

    private StudyGroup groupWithoutRevision(Course course) {
        return auth.withUser("trainer", () -> {
            StudyGroup group = saveGroup("fallback", course);
            GroupMember member = dataManager.create(GroupMember.class);
            member.setGroup(group);
            member.setStudent(student());
            dataManager.save(member);
            return groupLifecycle.activate(group.getId());
        });
    }

    private StudyGroup saveGroup(String name, Course course) {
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
        dataManager.save(line);
        return group;
    }

    private GroupCourse groupCourse(StudyGroup group, Course course) {
        return dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", group.getId())
                .parameter("c", course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", FetchPlan.BASE)
                        .add("courseRevision", FetchPlan.BASE))
                .one();
    }

    private CourseRevision reload(UUID id) {
        return dataManager.unconstrained().load(CourseRevision.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lessons", lp -> lp.addFetchPlan(FetchPlan.BASE)
                                .add("lessonVersion", FetchPlan.BASE)))
                .one();
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("rev"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setContainsSensitiveData(false);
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

    private LessonVersion publishedVersion(UUID lessonId) {
        return dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .one()
                .getPublishedVersion();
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
