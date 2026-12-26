package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AttemptService;
import io.uitrainer.platform.service.CsvExport;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.StepResultPayload;
import io.uitrainer.platform.service.TrainerReportService;
import io.uitrainer.platform.service.UserProvisioning;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class TrainerReportServiceTest {

    @Autowired
    TrainerReportService reports;
    @Autowired
    AttemptService attempts;
    @Autowired
    LessonImportService importService;
    @Autowired
    LessonLifecycleService lifecycle;
    @Autowired
    GroupLifecycleService groupLifecycle;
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
    void matrixCoversCompletedInProgressNotStartedAndOverdueWithBestScore() {
        Course openCourse = course("Матрица без срока");
        UUID firstLesson = publishLesson(openCourse, "mx-a");
        UUID secondLesson = publishLesson(openCourse, "mx-b");
        User done = student("rep-done", "Анна", "Готовая");
        User progress = student("rep-prog", "Борис", "Впроцессе");
        User idle = student("rep-idle", "Вера", "Новая");
        StudyGroup openGroup = group("rep-open", openCourse, null, done, progress, idle);

        finishTest(done, firstLesson, openGroup, 2);
        finishTest(done, firstLesson, openGroup, 3);
        finishTest(done, secondLesson, openGroup, 3);
        startOnly(progress, firstLesson, openGroup);

        TrainerReportService.CourseReport open = auth.withUser("trainer",
                () -> reports.buildReport(openGroup.getId(), openCourse.getId()));
        assertThat(open.lessons()).hasSize(2);
        assertThat(open.kpis().totalStudents()).isEqualTo(3);
        assertThat(open.kpis().completedCount()).isEqualTo(1);
        assertThat(open.kpis().overdueCount()).isZero();

        TrainerReportService.StudentRow doneRow = row(open, done.getUsername());
        assertThat(doneRow.courseStatus()).isEqualTo("COMPLETED");
        assertThat(doneRow.progressPercent()).isEqualTo(100);
        assertThat(doneRow.cells().get(0).status()).isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);
        assertThat(doneRow.cells().get(0).bestTestScore()).isEqualTo(100);
        assertThat(doneRow.cells().get(0).attemptsCount()).isEqualTo(2);
        assertThat(doneRow.cells().get(0).completedAt()).isNotNull();
        assertThat(doneRow.cells().get(1).status()).isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);

        TrainerReportService.StudentRow progressRow = row(open, progress.getUsername());
        assertThat(progressRow.courseStatus()).isEqualTo("IN_PROGRESS");
        assertThat(progressRow.cells().get(0).status()).isEqualTo(TrainerReportService.LessonReportStatus.IN_PROGRESS);
        assertThat(progressRow.cells().get(0).attemptsCount()).isEqualTo(1);
        assertThat(progressRow.cells().get(1).status()).isEqualTo(TrainerReportService.LessonReportStatus.NOT_STARTED);

        TrainerReportService.StudentRow idleRow = row(open, idle.getUsername());
        assertThat(idleRow.courseStatus()).isEqualTo("NOT_STARTED");
        assertThat(idleRow.cells()).allMatch(cell -> cell.status() == TrainerReportService.LessonReportStatus.NOT_STARTED);

        Course lateCourse = course("Матрица со сроком");
        UUID lateLesson = publishLesson(lateCourse, "mx-late");
        User late = student("rep-late", "Глеб", "Опоздал");
        User lateDone = student("rep-late-done", "Дина", "Успела");
        StudyGroup lateGroup = group("rep-late", lateCourse, LocalDate.now().minusDays(1), late, lateDone);
        startOnly(late, lateLesson, lateGroup);
        finishTest(lateDone, lateLesson, lateGroup, 3);

        TrainerReportService.CourseReport overdue = auth.withUser("trainer",
                () -> reports.buildReport(lateGroup.getId(), lateCourse.getId()));
        TrainerReportService.StudentRow lateRow = row(overdue, late.getUsername());
        assertThat(lateRow.overdue()).isTrue();
        assertThat(lateRow.courseStatus()).isEqualTo("OVERDUE");
        assertThat(lateRow.dueDate()).isEqualTo(LocalDate.now().minusDays(1));
        assertThat(lateRow.cells().get(0).status()).isEqualTo(TrainerReportService.LessonReportStatus.OVERDUE);
        TrainerReportService.StudentRow lateDoneRow = row(overdue, lateDone.getUsername());
        assertThat(lateDoneRow.courseStatus()).isEqualTo("COMPLETED");
        assertThat(lateDoneRow.overdue()).isFalse();
        assertThat(overdue.kpis().overdueCount()).isEqualTo(1);
        assertThat(overdue.kpis().completedCount()).isEqualTo(1);
    }

    @Test
    void hardestStepsSortByMistakeRateAndAverageDuration() {
        Course course = course("Трудные шаги");
        UUID lessonId = publishLesson(course, "hard-steps");
        User first = student("rep-hard-1", "Егор", "Первый");
        User second = student("rep-hard-2", "Жанна", "Вторая");
        StudyGroup group = group("rep-hard", course, null, first, second);

        Attempt a1 = start(first, lessonId, group);
        recordSteps(first, a1, List.of(
                step("step-1", 0, false, false, 2, 400L),
                step("step-2", 1, true, true, 0, 100L),
                step("step-3", 2, true, true, 0, 120L)
        ));
        auth.withUser(first.getUsername(), () -> attempts.finishAttempt(first, a1.getId(), 900L));

        Attempt a2 = start(second, lessonId, group);
        recordSteps(second, a2, List.of(
                step("step-1", 0, false, false, 1, 200L),
                step("step-2", 1, false, false, 3, 300L),
                step("step-3", 2, true, true, 0, 80L)
        ));
        auth.withUser(second.getUsername(), () -> attempts.finishAttempt(second, a2.getId(), 800L));

        TrainerReportService.CourseReport report = auth.withUser("trainer",
                () -> reports.buildReport(group.getId(), course.getId()));
        assertThat(report.hardestSteps()).isNotEmpty();
        TrainerReportService.HardestStep top = report.hardestSteps().get(0);
        assertThat(top.stepIndex()).isEqualTo(0);
        assertThat(top.attempts()).isEqualTo(2);
        assertThat(top.mistakeRate()).isEqualTo(100.0);
        assertThat(top.totalMistakes()).isEqualTo(3);
        assertThat(top.averageMistakes()).isEqualTo(1.5);
        assertThat(top.averageDurationMs()).isEqualTo(300.0);

        TrainerReportService.HardestStep secondStep = report.hardestSteps().get(1);
        assertThat(secondStep.stepIndex()).isEqualTo(1);
        assertThat(secondStep.mistakeRate()).isEqualTo(50.0);
        assertThat(secondStep.totalMistakes()).isEqualTo(3);
        assertThat(secondStep.averageDurationMs()).isEqualTo(200.0);

        TrainerReportService.HardestStep last = report.hardestSteps().get(2);
        assertThat(last.stepIndex()).isEqualTo(2);
        assertThat(last.mistakeRate()).isEqualTo(0.0);
        assertThat(report.hardestSteps()).extracting(TrainerReportService.HardestStep::mistakeRate)
                .isSortedAccordingTo((left, right) -> Double.compare(right, left));
    }

    @Test
    void csvExportUsesBomRussianHeadersQuotingAndFormulaNeutralization() {
        Course course = course("Курс, \"особый\"");
        UUID lessonId = publishLesson(course, "csv-lesson");
        User tricky = student("rep-csv", "=CMD", "Петров");
        StudyGroup group = group("rep-csv", course, LocalDate.now().plusDays(3), tricky);
        finishTest(tricky, lessonId, group, 3);

        TrainerReportService.CourseReport report = auth.withUser("trainer",
                () -> reports.buildReport(group.getId(), course.getId()));
        byte[] bytes = reports.exportCsv(report);
        assertThat(bytes[0]).isEqualTo((byte) 0xEF);
        assertThat(bytes[1]).isEqualTo((byte) 0xBB);
        assertThat(bytes[2]).isEqualTo((byte) 0xBF);
        String csv = new String(bytes, StandardCharsets.UTF_8);
        assertThat(csv).startsWith("\uFEFF");
        assertThat(csv).contains("Студент,Логин,Статус курса,Прогресс %,Срок,Просрочен");
        assertThat(csv).contains(": статус");
        assertThat(csv).contains("Проблемные шаги");
        assertThat(csv).contains("Доля ошибок %");
        assertThat(csv).contains("csv-lesson: статус");
        assertThat(csv).contains("'=CMD Петров");
        assertThat(CsvExport.escape("Курс, \"особый\"")).isEqualTo("\"Курс, \"\"особый\"\"\"");
        assertThat(CsvExport.escape("=1+1")).isEqualTo("'=1+1");
        assertThat(CsvExport.escape("+SUM(A1)")).isEqualTo("'+SUM(A1)");
        assertThat(CsvExport.escape("-2")).isEqualTo("'-2");
        assertThat(CsvExport.escape("@x")).isEqualTo("'@x");
        assertThat(CsvExport.escape("a,b")).isEqualTo("\"a,b\"");
        assertThat(CsvExport.escape("say \"hi\"")).isEqualTo("\"say \"\"hi\"\"\"");
    }

    @Test
    void trainerCannotOpenAnotherTeachersGroup() {
        Course course = course("Чужая группа");
        publishLesson(course, "foreign");
        User pupil = student("rep-foreign", "Зоя", "Чужая");
        StudyGroup group = group("rep-foreign", course, null, pupil);

        assertThatThrownBy(() -> auth.withUser("trainer2",
                () -> reports.buildReport(group.getId(), course.getId())))
                .isInstanceOf(AccessException.class);
        assertThat(auth.withUser("admin", () -> reports.buildReport(group.getId(), course.getId())).students())
                .isNotEmpty();
    }

    private TrainerReportService.StudentRow row(TrainerReportService.CourseReport report, String username) {
        return report.students().stream()
                .filter(item -> username.equals(item.username()))
                .findFirst()
                .orElseThrow();
    }

    private void finishTest(User student, UUID lessonId, StudyGroup group, int firstTries) {
        Attempt attempt = start(student, lessonId, group);
        recordSteps(student, attempt, List.of(
                step("step-1", 0, firstTries >= 1, firstTries >= 1, firstTries >= 1 ? 0 : 1, 100L),
                step("step-2", 1, firstTries >= 2, firstTries >= 2, firstTries >= 2 ? 0 : 1, 100L),
                step("step-3", 2, firstTries >= 3, firstTries >= 3, firstTries >= 3 ? 0 : 1, 100L)
        ));
        auth.withUser(student.getUsername(), () -> attempts.finishAttempt(student, attempt.getId(), 1500L));
    }

    private void startOnly(User student, UUID lessonId, StudyGroup group) {
        start(student, lessonId, group);
    }

    private Attempt start(User student, UUID lessonId, StudyGroup group) {
        UUID versionId = publishedVersionId(lessonId);
        return auth.withUser(student.getUsername(), () -> attempts.startAttempt(
                student, versionId, group.getId(), AttemptMode.TEST, RenderMode.DOM, UUID.randomUUID()));
    }

    private void recordSteps(User student, Attempt attempt, List<StepResultPayload> steps) {
        auth.withUser(student.getUsername(), () -> attempts.recordStepResults(student, attempt.getId(), steps));
    }

    private StepResultPayload step(String id, int index, boolean correct, boolean firstTry, int wrong, long timeMs) {
        return new StepResultPayload(id, index, correct, firstTry, wrong, wrong, 0, false, timeMs, null);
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

    private StudyGroup group(String name, Course course, LocalDate dueDate, User... members) {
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
            for (User memberUser : members) {
                GroupMember member = dataManager.create(GroupMember.class);
                member.setGroup(group);
                member.setStudent(memberUser);
                dataManager.save(member);
            }
            return groupLifecycle.activate(group.getId());
        });
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("rep"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setStatus(io.uitrainer.platform.entity.CourseStatus.PUBLISHED);
            return dataManager.save(course);
        });
    }

    private UUID publishLesson(Course course, String prefix) {
        return auth.withUser("trainer", () -> {
            String id = TestPackages.uniqueId(prefix);
            UUID lessonId = importService.importPackage(TestPackages.validZip(id, prefix), course.getId(), "test")
                    .lesson().getId();
            lifecycle.transition(lessonId, LessonStatus.PUBLISHED, null);
            return lessonId;
        });
    }

    private UUID publishedVersionId(UUID lessonId) {
        return dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .one()
                .getPublishedVersion()
                .getId();
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
