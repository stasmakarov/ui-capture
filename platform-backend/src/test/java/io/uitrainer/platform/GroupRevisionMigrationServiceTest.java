package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.CompletionSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupRevisionMigration;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonChangeType;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.MigrationDecision;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AttemptService;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.GroupProgressService;
import io.uitrainer.platform.service.GroupRevisionMigrationService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.StepResultPayload;
import io.uitrainer.platform.service.StudentPortalService;
import io.uitrainer.platform.service.TrainerReportService;
import io.uitrainer.platform.service.UserProvisioning;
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
class GroupRevisionMigrationServiceTest {

    @Autowired
    GroupRevisionMigrationService migrations;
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
    AttemptService attempts;
    @Autowired
    UserProvisioning users;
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
    void diffClassifiesUnchangedUpdatedAddedAndRemoved() {
        Course course = course("Дифф ревизий");
        UUID keep = publishLesson(course, "diff-keep");
        UUID update = publishLesson(course, "diff-upd");
        UUID remove = publishLesson(course, "diff-rm");
        CourseRevision rev1 = publishSnapshot(course, "v1");
        User pupil = student("mig-diff", "Ира", "Дифф");
        StudyGroup group = group(course, pupil);
        finishTest(pupil, update, group);

        republishLesson(update, "diff-upd-v2");
        UUID added = publishLesson(course, "diff-add");
        archiveLesson(remove);
        CourseRevision rev2 = publishSnapshot(course, "v2");

        GroupCourse line = groupCourse(group, course);
        assertThat(line.getCourseRevision().getId()).isEqualTo(rev1.getId());

        GroupRevisionMigrationService.RevisionDiff diff = auth.withUser("trainer",
                () -> migrations.diffRevisions(line, rev2));
        assertThat(change(diff, keep)).isEqualTo(LessonChangeType.UNCHANGED);
        assertThat(change(diff, update)).isEqualTo(LessonChangeType.UPDATED);
        assertThat(change(diff, added)).isEqualTo(LessonChangeType.ADDED);
        assertThat(change(diff, remove)).isEqualTo(LessonChangeType.REMOVED);
        assertThat(lesson(diff, update).completedCount()).isEqualTo(1);
        assertThat(lesson(diff, added).completedCount()).isZero();
    }

    @Test
    void creditKeepsCompletionWhileRetakeRequiresNewAttempt() {
        Course course = course("Зачёт и пересдача");
        UUID creditedLesson = publishLesson(course, "mig-credit");
        UUID retakeLesson = publishLesson(course, "mig-retake");
        publishSnapshot(course, "v1");
        User credited = student("mig-credit-st", "Анна", "Зачёт");
        User retake = student("mig-retake-st", "Борис", "Пересдача");
        StudyGroup group = group(course, credited, retake);
        finishTest(credited, creditedLesson, group);
        finishTest(credited, retakeLesson, group);
        finishTest(retake, creditedLesson, group);
        finishTest(retake, retakeLesson, group);

        UUID oldCreditVersion = publishedVersionId(creditedLesson);
        UUID oldRetakeVersion = publishedVersionId(retakeLesson);
        republishLesson(creditedLesson, "mig-credit-v2");
        republishLesson(retakeLesson, "mig-retake-v2");
        CourseRevision rev2 = publishSnapshot(course, "v2");
        UUID newCreditVersion = publishedVersionId(creditedLesson);
        UUID newRetakeVersion = publishedVersionId(retakeLesson);

        GroupCourse line = groupCourse(group, course);
        Map<UUID, MigrationDecision> defaults = Map.of(
                creditedLesson, MigrationDecision.CREDIT,
                retakeLesson, MigrationDecision.RETAKE);
        GroupRevisionMigration audit = auth.withUser("trainer", () -> migrations.migrateGroupCourse(
                line, rev2, defaults, Map.of(), "trainer"));

        GroupCourse migrated = groupCourse(group, course);
        assertThat(migrated.getCourseRevision().getId()).isEqualTo(rev2.getId());

        LessonCompletion creditRow = completion(credited.getId(), creditedLesson);
        assertThat(creditRow.getLessonVersion().getId()).isEqualTo(newCreditVersion);
        assertThat(creditRow.getSource()).isEqualTo(CompletionSource.MIGRATION_CREDIT);
        assertThat(creditRow.getCreditedFromVersion().getId()).isEqualTo(oldCreditVersion);
        assertThat(creditRow.getScore()).isEqualTo(100);

        LessonCompletion retakeRow = completion(retake.getId(), retakeLesson);
        assertThat(retakeRow.getLessonVersion().getId()).isEqualTo(oldRetakeVersion);
        assertThat(retakeRow.getSource()).isEqualTo(CompletionSource.ATTEMPT);

        assertThat(portalCompleted(credited, course, group, creditedLesson)).isTrue();
        assertThat(portalCompleted(credited, course, group, retakeLesson)).isFalse();
        assertThat(portalCompleted(retake, course, group, creditedLesson)).isTrue();
        assertThat(portalCompleted(retake, course, group, retakeLesson)).isFalse();

        assertThat(groupProgress.snapshot(group, credited).status(course.getId()))
                .isEqualTo(CourseProgressStatus.STARTED);
        assertThat(groupProgress.snapshot(group, retake).status(course.getId()))
                .isEqualTo(CourseProgressStatus.STARTED);

        TrainerReportService.CourseReport report = auth.withUser("trainer",
                () -> reports.buildReport(group.getId(), course.getId()));
        assertThat(cell(report, credited.getUsername(), creditedLesson).status())
                .isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);
        assertThat(cell(report, credited.getUsername(), retakeLesson).status())
                .isNotEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);
        assertThat(cell(report, retake.getUsername(), retakeLesson).status())
                .isNotEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);

        assertThat(attemptsOf(retake.getId(), retakeLesson)).isNotEmpty();
        assertThat(audit.getMigratedBy()).isEqualTo("trainer");
        assertThat(audit.getToRevision().getId()).isEqualTo(rev2.getId());
        assertThat(audit.getSummaryJson()).contains("CREDIT").contains("RETAKE");
        assertThat(newRetakeVersion).isNotEqualTo(oldRetakeVersion);
    }

    @Test
    void studentOverrideFlipsLessonDefaultInBothDirections() {
        Course course = course("Исключения учеников");
        UUID lessonId = publishLesson(course, "mig-ovr");
        publishSnapshot(course, "v1");
        User first = student("mig-ovr-a", "Вера", "Первая");
        User second = student("mig-ovr-b", "Глеб", "Второй");
        StudyGroup group = group(course, first, second);
        finishTest(first, lessonId, group);
        finishTest(second, lessonId, group);
        republishLesson(lessonId, "mig-ovr-v2");
        CourseRevision rev2 = publishSnapshot(course, "v2");
        UUID newVersion = publishedVersionId(lessonId);

        GroupCourse line = groupCourse(group, course);
        Map<GroupRevisionMigrationService.StudentLessonKey, MigrationDecision> overrides = Map.of(
                new GroupRevisionMigrationService.StudentLessonKey(first.getId(), lessonId),
                MigrationDecision.RETAKE,
                new GroupRevisionMigrationService.StudentLessonKey(second.getId(), lessonId),
                MigrationDecision.CREDIT);

        GroupRevisionMigrationService.MigrationPreview preview = auth.withUser("trainer",
                () -> migrations.previewMigration(line, rev2, Map.of(lessonId, MigrationDecision.CREDIT), overrides));
        assertThat(preview.creditCount()).isEqualTo(1);
        assertThat(preview.retakeCount()).isEqualTo(1);

        auth.withUser("trainer", () -> migrations.migrateGroupCourse(
                line, rev2, Map.of(lessonId, MigrationDecision.CREDIT), overrides, "trainer"));

        assertThat(completion(first.getId(), lessonId).getLessonVersion().getId()).isNotEqualTo(newVersion);
        assertThat(completion(second.getId(), lessonId).getLessonVersion().getId()).isEqualTo(newVersion);
        assertThat(completion(second.getId(), lessonId).getSource()).isEqualTo(CompletionSource.MIGRATION_CREDIT);
        assertThat(portalCompleted(first, course, group, lessonId)).isFalse();
        assertThat(portalCompleted(second, course, group, lessonId)).isTrue();

        Course course2 = course("Исключение наоборот");
        UUID lesson2 = publishLesson(course2, "mig-ovr2");
        publishSnapshot(course2, "v1");
        User third = student("mig-ovr-c", "Дина", "Третья");
        User fourth = student("mig-ovr-d", "Егор", "Четвёртый");
        StudyGroup group2 = group(course2, third, fourth);
        finishTest(third, lesson2, group2);
        finishTest(fourth, lesson2, group2);
        republishLesson(lesson2, "mig-ovr2-v2");
        CourseRevision rev2b = publishSnapshot(course2, "v2");
        UUID newVersion2 = publishedVersionId(lesson2);
        GroupCourse line2 = groupCourse(group2, course2);
        Map<GroupRevisionMigrationService.StudentLessonKey, MigrationDecision> flip = Map.of(
                new GroupRevisionMigrationService.StudentLessonKey(third.getId(), lesson2),
                MigrationDecision.CREDIT);
        auth.withUser("trainer", () -> migrations.migrateGroupCourse(
                line2, rev2b, Map.of(lesson2, MigrationDecision.RETAKE), flip, "trainer"));
        assertThat(completion(third.getId(), lesson2).getLessonVersion().getId()).isEqualTo(newVersion2);
        assertThat(completion(fourth.getId(), lesson2).getLessonVersion().getId()).isNotEqualTo(newVersion2);
        assertThat(portalCompleted(third, course2, group2, lesson2)).isTrue();
        assertThat(portalCompleted(fourth, course2, group2, lesson2)).isFalse();
    }

    @Test
    void unpublishedTargetIsRejectedAndHistoryIsStored() {
        Course course = course("Отказ черновика");
        publishLesson(course, "mig-draft");
        CourseRevision published = publishSnapshot(course, "v1");
        User pupil = student();
        StudyGroup group = group(course, pupil);
        CourseRevision draft = auth.withUser("trainer", () -> revisions.createDraftFromRevision(published));
        GroupCourse line = groupCourse(group, course);

        assertThatThrownBy(() -> auth.withUser("trainer", () -> migrations.migrateGroupCourse(
                line, draft, Map.of(), Map.of(), "trainer")))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("опубликованную");

        Course other = course("Чужой курс");
        publishLesson(other, "mig-other");
        CourseRevision foreign = publishSnapshot(other, "other");
        assertThatThrownBy(() -> auth.withUser("trainer", () -> migrations.migrateGroupCourse(
                line, foreign, Map.of(), Map.of(), "trainer")))
                .isInstanceOf(ValidationException.class)
                .hasMessageContaining("другому курсу");

        republishLesson(lessonId(course), "mig-draft-v2");
        CourseRevision rev2 = publishSnapshot(course, "v2");
        auth.withUser("trainer", () -> migrations.migrateGroupCourse(
                groupCourse(group, course), rev2, Map.of(), Map.of(), "trainer"));
        List<GroupRevisionMigration> history = auth.withUser("trainer",
                () -> migrations.historyOf(groupCourse(group, course).getId()));
        assertThat(history).hasSize(1);
        assertThat(history.get(0).getFromRevision().getId()).isEqualTo(published.getId());
        assertThat(history.get(0).getToRevision().getId()).isEqualTo(rev2.getId());
        assertThat(history.get(0).getSummaryJson()).contains("perLessonDefaults");

        assertThat(auth.withUser("director", () -> migrations.historyOf(groupCourse(group, course).getId())))
                .hasSize(1);
        assertThatThrownBy(() -> auth.withUser("director", () -> migrations.migrateGroupCourse(
                groupCourse(group, course), published, Map.of(), Map.of(), "director")))
                .isInstanceOf(AccessException.class);
    }

    private LessonChangeType change(GroupRevisionMigrationService.RevisionDiff diff, UUID lessonId) {
        return lesson(diff, lessonId).changeType();
    }

    private GroupRevisionMigrationService.LessonDiff lesson(GroupRevisionMigrationService.RevisionDiff diff, UUID lessonId) {
        return diff.lessons().stream()
                .filter(row -> lessonId.equals(row.lessonId()))
                .findFirst()
                .orElseThrow();
    }

    private boolean portalCompleted(User student, Course course, StudyGroup group, UUID lessonId) {
        Map<String, Object> courseRow = auth.withUser(student.getUsername(),
                () -> portal.myCourse(course.getId(), group.getId()));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> lessons = (List<Map<String, Object>>) courseRow.get("lessons");
        return lessons.stream()
                .filter(row -> lessonId.equals(row.get("lessonId")))
                .map(row -> Boolean.TRUE.equals(row.get("completed")))
                .findFirst()
                .orElse(false);
    }

    private TrainerReportService.LessonCell cell(TrainerReportService.CourseReport report, String username, UUID lessonId) {
        TrainerReportService.StudentRow student = report.students().stream()
                .filter(row -> username.equals(row.username()))
                .findFirst()
                .orElseThrow();
        int index = 0;
        for (TrainerReportService.LessonColumn column : report.lessons()) {
            if (lessonId.equals(column.lessonId())) {
                return student.cells().get(index);
            }
            index++;
        }
        throw new AssertionError("lesson not in report");
    }

    private void finishTest(User student, UUID lessonId, StudyGroup group) {
        UUID versionId = publishedVersionId(lessonId);
        Attempt attempt = auth.withUser(student.getUsername(), () -> attempts.startAttempt(
                student, versionId, group.getId(), AttemptMode.TEST, RenderMode.DOM, UUID.randomUUID()));
        auth.withUser(student.getUsername(), () -> attempts.recordStepResults(student, attempt.getId(), List.of(
                step("step-1", 0),
                step("step-2", 1),
                step("step-3", 2)
        )));
        auth.withUser(student.getUsername(), () -> attempts.finishAttempt(student, attempt.getId(), 1200L));
    }

    private StepResultPayload step(String id, int index) {
        return new StepResultPayload(id, index, true, true, 0, 0, 0, false, 80L, null);
    }

    private CourseRevision publishSnapshot(Course course, String notes) {
        return auth.withUser("trainer", () -> {
            CourseRevision draft = revisions.createDraftFromCourse(course);
            return revisions.publishRevision(draft, notes);
        });
    }

    private void republishLesson(UUID lessonId, String title) {
        auth.withUser("trainer", () -> {
            Lesson lesson = dataManager.unconstrained().load(Lesson.class).id(lessonId)
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                    .one();
            importService.importPackage(TestPackages.validZip(lesson.getExternalId(), title),
                    lesson.getCourse() == null ? null : lesson.getCourse().getId(), "test");
            lifecycle.publishCurrentVersion(lessonId);
            return null;
        });
    }

    private void archiveLesson(UUID lessonId) {
        auth.withUser("trainer", () -> lifecycle.transition(lessonId, LessonStatus.ARCHIVED, null));
    }

    private StudyGroup group(Course course, User... members) {
        return auth.withUser("trainer", () -> {
            User owner = user("trainer");
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName("mig-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(owner);
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            group = dataManager.save(group);
            GroupCourse line = dataManager.create(GroupCourse.class);
            line.setGroup(group);
            line.setCourse(course);
            line.setSortOrder(1);
            dataManager.save(line);
            for (User memberUser : members) {
                GroupMember member = dataManager.create(GroupMember.class);
                member.setGroup(group);
                member.setStudent(memberUser);
                dataManager.save(member);
            }
            return groupLifecycle.activate(group.getId());
        });
    }

    private GroupCourse groupCourse(StudyGroup group, Course course) {
        return dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", group.getId())
                .parameter("c", course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", fp2 -> fp2.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                        .add("courseRevision", FetchPlan.BASE))
                .one();
    }

    private LessonCompletion completion(UUID studentId, UUID lessonId) {
        return dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id = :s and c.lesson.id = :l")
                .parameter("s", studentId)
                .parameter("l", lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lessonVersion", FetchPlan.BASE)
                        .add("creditedFromVersion", FetchPlan.BASE))
                .one();
    }

    private List<Attempt> attemptsOf(UUID studentId, UUID lessonId) {
        return dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id = :s and a.lesson.id = :l")
                .parameter("s", studentId)
                .parameter("l", lessonId)
                .list();
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("mig"));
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

    private UUID lessonId(Course course) {
        return dataManager.unconstrained().load(Lesson.class)
                .query("select l from uic_Lesson l where l.course.id = :c")
                .parameter("c", course.getId())
                .one()
                .getId();
    }

    private UUID publishedVersionId(UUID lessonId) {
        return dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .one()
                .getPublishedVersion()
                .getId();
    }

    private User student() {
        return user("student");
    }

    private User student(String username, String first, String last) {
        return auth.withSystem(() -> {
            try {
                return dataManager.unconstrained().load(User.class)
                        .query("select u from User u where u.username = :u")
                        .parameter("u", username)
                        .one();
            } catch (Exception ignored) {
                users.createUser(username, first, last, username, StudentRole.CODE);
                return dataManager.unconstrained().load(User.class)
                        .query("select u from User u where u.username = :u")
                        .parameter("u", username)
                        .one();
            }
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
