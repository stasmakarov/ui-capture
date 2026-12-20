package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.AttemptStatus;
import io.uitrainer.platform.entity.CompletionSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupCourseProgress;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StepResult;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AttemptService;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.GroupProgressService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.LessonProgressService;
import io.uitrainer.platform.service.StepResultPayload;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class AttemptServiceTest {

    @Autowired
    AttemptService attempts;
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
    void startAttemptIsIdempotentByClientId() {
        Fixture fx = assignedLesson("idem-start");
        UUID clientId = UUID.randomUUID();

        Attempt first = auth.withUser("student", () -> attempts.startAttempt(
                student(), fx.versionId, fx.group.getId(), AttemptMode.TEST, RenderMode.DOM, clientId));
        Attempt second = auth.withUser("student", () -> attempts.startAttempt(
                student(), fx.versionId, fx.group.getId(), AttemptMode.SHOW, RenderMode.SCREENSHOT, clientId));

        assertThat(second.getId()).isEqualTo(first.getId());
        assertThat(second.getMode()).isEqualTo(AttemptMode.TEST);
        Long count = dataManager.unconstrained().loadValue(
                        "select count(a) from uic_Attempt a where a.student.id = :s and a.clientId = :c", Long.class)
                .parameter("s", student().getId())
                .parameter("c", clientId)
                .one();
        assertThat(count).isEqualTo(1);

        LessonAttempt legacy = auth.withUser("student", () -> lessonProgress.findAttempt(student(), lesson(fx.lessonId)));
        assertThat(legacy).isNotNull();
        assertThat(legacy.getCompletedAt()).isNull();
        assertThat(groupProgress.status(fx.group, student(), fx.course)).isEqualTo(CourseProgressStatus.STARTED);
    }

    @Test
    void recordStepResultsUpsertsIdempotently() {
        Fixture fx = assignedLesson("idem-steps");
        Attempt attempt = start(fx, AttemptMode.TEST);

        List<StepResult> first = auth.withUser("student", () -> attempts.recordStepResults(student(), attempt.getId(), List.of(
                step("step-1", 0, true, true, 0),
                step("step-2", 1, false, false, 2)
        )));
        assertThat(first).hasSize(2);

        List<StepResult> second = auth.withUser("student", () -> attempts.recordStepResults(student(), attempt.getId(), List.of(
                step("step-2", 1, true, false, 2),
                step("step-3", 2, true, true, 0)
        )));
        assertThat(second).hasSize(3);
        StepResult updated = second.stream().filter(r -> "step-2".equals(r.getStepId())).findFirst().orElseThrow();
        assertThat(updated.getCorrect()).isTrue();
        assertThat(updated.getWrongCount()).isEqualTo(2);

        assertThatThrownBy(() -> auth.withUser("student", () -> attempts.recordStepResults(
                student(), attempt.getId(), List.of(step("step-1", 0, true, true, -1)))))
                .isInstanceOf(ValidationException.class);
    }

    @Test
    void finishAttemptScoresAndAppliesThresholdPrecedence() {
        Fixture systemDefault = assignedLesson("score-default");
        Attempt low = finishWithFirstTries(systemDefault, AttemptMode.TEST, 2);
        assertThat(low.getScore()).isEqualTo(67);
        assertThat(low.getPassScoreApplied()).isEqualTo(85);
        assertThat(low.getPassed()).isFalse();
        assertThat(completion(systemDefault.lessonId)).isNull();

        Fixture lessonDefault = assignedLessonWithThreshold("score-lesson", 60);
        Attempt lessonPass = finishWithFirstTries(lessonDefault, AttemptMode.TEST, 2);
        assertThat(lessonPass.getScore()).isEqualTo(67);
        assertThat(lessonPass.getPassScoreApplied()).isEqualTo(60);
        assertThat(lessonPass.getPassed()).isTrue();

        Fixture groupOverride = assignedLessonWithThreshold("score-group", 60);
        setPassScoreOverride(groupOverride, 90);
        Attempt groupFail = finishWithFirstTries(groupOverride, AttemptMode.TEST, 2);
        assertThat(groupFail.getPassScoreApplied()).isEqualTo(90);
        assertThat(groupFail.getPassed()).isFalse();

        setPassScoreOverride(groupOverride, 50);
        Attempt retry = start(groupOverride, AttemptMode.TEST);
        recordAllFirstTry(retry, 3);
        Attempt groupPass = auth.withUser("student", () -> attempts.finishAttempt(student(), retry.getId(), 1200L));
        assertThat(groupPass.getScore()).isEqualTo(100);
        assertThat(groupPass.getPassScoreApplied()).isEqualTo(50);
        assertThat(groupPass.getPassed()).isTrue();
    }

    @Test
    void showAndTryDoNotAutoCompleteWhileTestDoes() {
        Fixture showFx = assignedLesson("mode-show");
        Attempt show = finishWithFirstTries(showFx, AttemptMode.SHOW, 3);
        assertThat(show.getStatus()).isEqualTo(AttemptStatus.FINISHED);
        assertThat(show.getPassed()).isFalse();
        assertThat(show.getScore()).isEqualTo(100);
        assertThat(completion(showFx.lessonId)).isNull();
        LessonAttempt showLegacy = auth.withUser("student", () -> lessonProgress.findAttempt(student(), lesson(showFx.lessonId)));
        assertThat(showLegacy.getCompletedAt()).isNull();

        Fixture tryFx = assignedLesson("mode-try");
        Attempt tried = finishWithFirstTries(tryFx, AttemptMode.TRY, 3);
        assertThat(tried.getPassed()).isFalse();
        assertThat(completion(tryFx.lessonId)).isNull();

        Fixture testFx = assignedLesson("mode-test");
        Attempt test = finishWithFirstTries(testFx, AttemptMode.TEST, 3);
        assertThat(test.getPassed()).isTrue();
        assertThat(test.getScore()).isEqualTo(100);
        LessonCompletion completion = completion(testFx.lessonId);
        assertThat(completion).isNotNull();
        assertThat(completion.getSource()).isEqualTo(CompletionSource.ATTEMPT);
        assertThat(completion.getScore()).isEqualTo(100);
        LessonAttempt legacy = auth.withUser("student", () -> lessonProgress.findAttempt(student(), lesson(testFx.lessonId)));
        assertThat(legacy.getCompletedAt()).isNotNull();
        GroupCourseProgress progress = dataManager.unconstrained().load(GroupCourseProgress.class)
                .query("select p from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s and p.course.id = :c")
                .parameter("g", testFx.group.getId())
                .parameter("s", student().getId())
                .parameter("c", testFx.course.getId())
                .one();
        assertThat(progress.getStatus()).isEqualTo(CourseProgressStatus.COMPLETED);

        Attempt again = auth.withUser("student", () -> attempts.finishAttempt(student(), test.getId(), 1L));
        assertThat(again.getId()).isEqualTo(test.getId());
        assertThat(again.getDurationMs()).isEqualTo(test.getDurationMs());
    }

    @Test
    void laterBetterTestKeepsBestCompletionScore() {
        Fixture fx = assignedLessonWithThreshold("best-score", 50);
        Attempt first = finishWithFirstTries(fx, AttemptMode.TEST, 2);
        assertThat(first.getPassed()).isTrue();
        assertThat(completion(fx.lessonId).getScore()).isEqualTo(67);

        Attempt second = start(fx, AttemptMode.TEST);
        recordAllFirstTry(second, 3);
        Attempt better = auth.withUser("student", () -> attempts.finishAttempt(student(), second.getId(), 800L));
        assertThat(better.getScore()).isEqualTo(100);
        assertThat(completion(fx.lessonId).getScore()).isEqualTo(100);

        Attempt third = start(fx, AttemptMode.TEST);
        recordAllFirstTry(third, 2);
        auth.withUser("student", () -> attempts.finishAttempt(student(), third.getId(), 900L));
        assertThat(completion(fx.lessonId).getScore()).isEqualTo(100);
    }

    @Test
    void weightedScoreUsesStepWeightsAndDefaultsToUnweighted() {
        Fixture plain = assignedLesson("score-plain");
        Attempt unweighted = finishWithFirstTries(plain, AttemptMode.TEST, 2);
        assertThat(unweighted.getScore()).isEqualTo(67);

        Fixture weighted = assignedLesson("score-weight");
        Attempt attempt = start(weighted, AttemptMode.TEST);
        auth.withUser("student", () -> attempts.recordStepResults(student(), attempt.getId(), List.of(
                weightedStep("step-1", 0, true, true, 0, 1.0),
                weightedStep("step-2", 1, true, true, 0, 1.0),
                weightedStep("step-3", 2, false, false, 1, 2.0)
        )));
        Attempt finished = auth.withUser("student", () -> attempts.finishAttempt(student(), attempt.getId(), 900L));
        assertThat(finished.getScore()).isEqualTo(50);
        assertThat(finished.getPassed()).isFalse();
    }

    @Test
    void negativeWeightIsRejected() {
        Fixture fx = assignedLesson("score-neg-weight");
        Attempt attempt = start(fx, AttemptMode.TEST);
        assertThatThrownBy(() -> auth.withUser("student", () -> attempts.recordStepResults(
                student(), attempt.getId(), List.of(weightedStep("step-1", 0, true, true, 0, -1.0)))))
                .isInstanceOf(ValidationException.class);
    }

    @Test
    void unassignedLessonIsDenied() {
        Course course = course("Чужой курс");
        UUID lessonId = publishLesson(course, "denied", null);
        UUID versionId = publishedVersionId(lessonId);

        assertThatThrownBy(() -> auth.withUser("student", () -> attempts.startAttempt(
                student(), versionId, null, AttemptMode.TEST, RenderMode.DOM, UUID.randomUUID())))
                .isInstanceOf(AccessException.class);
    }

    @Test
    void importStoresPassThresholdFromLessonJson() {
        Course course = course("Порог из JSON");
        String externalId = TestPackages.uniqueId("thr");
        UUID lessonId = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.zipWithPassThreshold(externalId, "Порог", 72), course.getId(), "test").lesson().getId());
        LessonVersion version = dataManager.unconstrained().load(LessonVersion.class)
                .query("select v from uic_LessonVersion v where v.lesson.id = :l")
                .parameter("l", lessonId)
                .one();
        assertThat(version.getDefaultPassScore()).isEqualTo(72);

        UUID plain = publishLesson(course, "no-thr", null);
        assertThat(dataManager.unconstrained().load(LessonVersion.class).id(publishedVersionId(plain)).one()
                .getDefaultPassScore()).isNull();
    }

    private Attempt start(Fixture fx, AttemptMode mode) {
        return auth.withUser("student", () -> attempts.startAttempt(
                student(), fx.versionId, fx.group.getId(), mode, RenderMode.DOM, UUID.randomUUID()));
    }

    private Attempt finishWithFirstTries(Fixture fx, AttemptMode mode, int firstTries) {
        Attempt attempt = start(fx, mode);
        recordAllFirstTry(attempt, firstTries);
        return auth.withUser("student", () -> attempts.finishAttempt(student(), attempt.getId(), 1500L));
    }

    private void recordAllFirstTry(Attempt attempt, int firstTries) {
        auth.withUser("student", () -> attempts.recordStepResults(student(), attempt.getId(), List.of(
                step("step-1", 0, firstTries >= 1, firstTries >= 1, firstTries >= 1 ? 0 : 1),
                step("step-2", 1, firstTries >= 2, firstTries >= 2, firstTries >= 2 ? 0 : 1),
                step("step-3", 2, firstTries >= 3, firstTries >= 3, firstTries >= 3 ? 0 : 1)
        )));
    }

    private StepResultPayload step(String id, int index, boolean correct, boolean firstTry, int wrong) {
        return new StepResultPayload(id, index, correct, firstTry, wrong, wrong, 0, false, 100L, null);
    }

    private StepResultPayload weightedStep(String id, int index, boolean correct, boolean firstTry, int wrong, double weight) {
        return new StepResultPayload(id, index, correct, firstTry, wrong, wrong, 0, false, 100L, null, weight);
    }

    private LessonCompletion completion(UUID lessonId) {
        return dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id = :s and c.lesson.id = :l")
                .parameter("s", student().getId())
                .parameter("l", lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("attempt", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
    }

    private Fixture assignedLesson(String prefix) {
        return assignedLessonWithThreshold(prefix, null);
    }

    private Fixture assignedLessonWithThreshold(String prefix, Integer threshold) {
        Course course = course("Курс " + prefix);
        UUID lessonId = publishLesson(course, prefix, threshold);
        StudyGroup group = groupWithStudent(prefix, course);
        return new Fixture(course, group, lessonId, publishedVersionId(lessonId));
    }

    private void setPassScoreOverride(Fixture fx, int score) {
        auth.withUser("trainer", () -> {
            GroupCourse line = dataManager.load(GroupCourse.class)
                    .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                    .parameter("g", fx.group.getId())
                    .parameter("c", fx.course.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                            .add("group", FetchPlan.BASE)
                            .add("course", FetchPlan.BASE))
                    .one();
            line.setPassScoreOverride(score);
            dataManager.save(line);
            return null;
        });
    }

    private StudyGroup groupWithStudent(String name, Course course) {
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
            course.setCode(TestPackages.uniqueId("att"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setStatus(io.uitrainer.platform.entity.CourseStatus.PUBLISHED);
            return dataManager.save(course);
        });
    }

    private UUID publishLesson(Course course, String prefix, Integer threshold) {
        return auth.withUser("trainer", () -> {
            String id = TestPackages.uniqueId(prefix);
            byte[] zip = threshold == null
                    ? TestPackages.validZip(id, prefix)
                    : TestPackages.zipWithPassThreshold(id, prefix, threshold);
            UUID lessonId = importService.importPackage(zip, course.getId(), "test").lesson().getId();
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

    private Lesson lesson(UUID id) {
        return dataManager.unconstrained().load(Lesson.class).id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .one();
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

    private record Fixture(Course course, StudyGroup group, UUID lessonId, UUID versionId) {
    }
}
