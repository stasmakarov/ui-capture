package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LifecycleTransition;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.CourseLifecycleService;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.FourEyesReview;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.PlatformSettingsService;
import org.junit.jupiter.api.AfterEach;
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
class FourEyesReviewTest {

    @Autowired
    LessonImportService importService;
    @Autowired
    LessonLifecycleService lifecycle;
    @Autowired
    CourseLifecycleService courseLifecycle;
    @Autowired
    CourseRevisionService revisions;
    @Autowired
    PlatformSettingsService settings;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
        auth.withSystem(() -> settings.setRequireFourEyesReview(false));
    }

    @AfterEach
    void resetSetting() {
        auth.withSystem(() -> settings.setRequireFourEyesReview(false));
    }

    @Test
    void defaultAllowsAuthorSelfPublishAndRecordsSelfApproved() {
        assertThat(settings.requireFourEyesReview()).isFalse();
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("fe-off"));
        Lesson published = move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        assertThat(published.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        LifecycleTransition last = lastTransition(lessonId);
        assertThat(last.getActor()).isEqualTo("trainer");
        assertThat(last.getSelfApproved()).isTrue();
    }

    @Test
    void defaultAllowsAuthorToApproveOwnReview() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("fe-off-review"));
        move("trainer", lessonId, LessonStatus.REVIEW, null);
        Lesson published = move("trainer", lessonId, LessonStatus.PUBLISHED, "Самоутверждение");
        assertThat(published.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        LifecycleTransition last = lastTransition(lessonId);
        assertThat(last.getActor()).isEqualTo("trainer");
        assertThat(last.getSelfApproved()).isTrue();
        assertThat(last.getFromStatus()).isEqualTo(LessonStatus.REVIEW);
    }

    @Test
    void fourEyesBlocksAuthorDirectPublishAndSelfApprove() {
        enableFourEyes();
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("fe-on"));
        assertThatThrownBy(() -> move("trainer", lessonId, LessonStatus.PUBLISHED, null))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        assertThat(auth.withUser("trainer", () -> lifecycle.availableTransitions(load(lessonId))))
                .containsExactly(LessonStatus.REVIEW);

        move("trainer", lessonId, LessonStatus.REVIEW, null);
        assertThatThrownBy(() -> move("trainer", lessonId, LessonStatus.PUBLISHED, null))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        assertThat(load(lessonId).getStatus()).isEqualTo(LessonStatus.REVIEW);
    }

    @Test
    void fourEyesAllowsReviewerDirectorAndAdminToPublishSomeoneElsesReview() {
        enableFourEyes();
        UUID reviewerLesson = submit("trainer", "fe-rev");
        Lesson byReviewer = move("reviewer", reviewerLesson, LessonStatus.PUBLISHED, "Проверено");
        assertThat(byReviewer.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        LifecycleTransition reviewerLog = lastTransition(reviewerLesson);
        assertThat(reviewerLog.getActor()).isEqualTo("reviewer");
        assertThat(reviewerLog.getSelfApproved()).isFalse();

        UUID directorLesson = submit("trainer", "fe-dir");
        Lesson byDirector = move("director", directorLesson, LessonStatus.PUBLISHED, null);
        assertThat(byDirector.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        LifecycleTransition directorLog = lastTransition(directorLesson);
        assertThat(directorLog.getActor()).isEqualTo("director");
        assertThat(directorLog.getSelfApproved()).isFalse();

        UUID adminLesson = submit("trainer", "fe-adm");
        Lesson byAdmin = move("admin", adminLesson, LessonStatus.PUBLISHED, null);
        assertThat(byAdmin.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        LifecycleTransition adminLog = lastTransition(adminLesson);
        assertThat(adminLog.getActor()).isEqualTo("admin");
        assertThat(adminLog.getSelfApproved()).isFalse();
    }

    @Test
    void fourEyesBlocksAdminWhoAuthoredTheDraft() {
        enableFourEyes();
        UUID lessonId = importAs("admin", TestPackages.uniqueId("fe-admin-author"));
        assertThatThrownBy(() -> move("admin", lessonId, LessonStatus.PUBLISHED, null))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        move("admin", lessonId, LessonStatus.REVIEW, null);
        assertThatThrownBy(() -> move("admin", lessonId, LessonStatus.PUBLISHED, null))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        Lesson published = move("reviewer", lessonId, LessonStatus.PUBLISHED, null);
        assertThat(published.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(lastTransition(lessonId).getSelfApproved()).isFalse();
    }

    @Test
    void fourEyesBlocksAuthorFromPublishingNewerVersion() {
        enableFourEyes();
        String externalId = TestPackages.uniqueId("fe-ver");
        UUID lessonId = importAs("trainer", externalId);
        move("trainer", lessonId, LessonStatus.REVIEW, null);
        move("reviewer", lessonId, LessonStatus.PUBLISHED, null);
        auth.withUser("trainer", () -> importService.importPackage(TestPackages.validZip(externalId, "Версия 2"), null, "test"));
        assertThatThrownBy(() -> auth.withUser("trainer", () -> lifecycle.publishCurrentVersion(lessonId)))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        Lesson published = auth.withUser("reviewer", () -> lifecycle.publishCurrentVersion(lessonId));
        assertThat(published.getPublishedVersion().getVersionNo()).isEqualTo(2);
        assertThat(lastTransition(lessonId).getActor()).isEqualTo("reviewer");
        assertThat(lastTransition(lessonId).getSelfApproved()).isFalse();
    }

    @Test
    void fourEyesBlocksCourseAuthorAndAllowsAnotherReviewer() {
        enableFourEyes();
        Course course = courseWithPublishedLesson("fe-course");
        assertThatThrownBy(() -> auth.withUser("trainer", () -> courseLifecycle.publish(reloadCourse(course.getId()))))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);

        Course submitted = auth.withUser("trainer", () -> courseLifecycle.submitForReview(reloadCourse(course.getId())));
        assertThat(submitted.getStatus()).isEqualTo(CourseStatus.REVIEW);
        assertThat(submitted.getSubmittedBy()).isEqualTo("trainer");
        assertThatThrownBy(() -> auth.withUser("trainer", () -> courseLifecycle.publish(reloadCourse(course.getId()))))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);

        Course published = auth.withUser("reviewer", () -> courseLifecycle.publish(reloadCourse(course.getId())));
        assertThat(published.getStatus()).isEqualTo(CourseStatus.PUBLISHED);
    }

    @Test
    void fourEyesBlocksRevisionAuthorAndAllowsDirector() {
        enableFourEyes();
        Course course = courseWithPublishedLesson("fe-revn");
        auth.withUser("trainer", () -> courseLifecycle.submitForReview(reloadCourse(course.getId())));
        auth.withUser("director", () -> courseLifecycle.publish(reloadCourse(course.getId())));

        CourseRevision draft = auth.withUser("trainer", () -> revisions.createDraftFromCourse(reloadCourse(course.getId())));
        assertThatThrownBy(() -> auth.withUser("trainer", () -> revisions.publishRevision(draft, null)))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        CourseRevision inReview = auth.withUser("trainer", () -> revisions.submitRevisionForReview(draft));
        assertThat(inReview.getStatus()).isEqualTo(CourseRevisionStatus.REVIEW);
        assertThatThrownBy(() -> auth.withUser("trainer", () -> revisions.publishRevision(inReview, null)))
                .isInstanceOf(AccessException.class)
                .hasMessage(FourEyesReview.BLOCKED);
        CourseRevision published = auth.withUser("director", () -> revisions.publishRevision(inReview, null));
        assertThat(published.getStatus()).isEqualTo(CourseRevisionStatus.PUBLISHED);
    }

    @Test
    void defaultCoursePublishByAuthorStillWorks() {
        Course course = courseWithPublishedLesson("fe-course-off");
        Course published = auth.withUser("trainer", () -> courseLifecycle.publish(reloadCourse(course.getId())));
        assertThat(published.getStatus()).isEqualTo(CourseStatus.PUBLISHED);
        CourseRevision draft = auth.withUser("trainer", () -> revisions.createDraftFromCourse(reloadCourse(course.getId())));
        CourseRevision revision = auth.withUser("trainer", () -> revisions.publishRevision(draft, null));
        assertThat(revision.getStatus()).isEqualTo(CourseRevisionStatus.PUBLISHED);
    }

    private void enableFourEyes() {
        auth.withSystem(() -> settings.setRequireFourEyesReview(true));
        assertThat(settings.requireFourEyesReview()).isTrue();
    }

    private UUID importAs(String username, String id) {
        return auth.withUser(username, () -> importService.importPackage(TestPackages.validZip(id, "ЖЦ " + id), null, "test").lesson().getId());
    }

    private UUID submit(String username, String prefix) {
        UUID lessonId = importAs(username, TestPackages.uniqueId(prefix));
        move(username, lessonId, LessonStatus.REVIEW, null);
        return lessonId;
    }

    private Lesson move(String username, UUID lessonId, LessonStatus to, String comment) {
        return auth.withUser(username, () -> lifecycle.transition(lessonId, to, comment));
    }

    private Lesson load(UUID lessonId) {
        return auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("author", "_base").add("currentVersion", "_base")
                        .add("course", "_base"))
                .one());
    }

    private LifecycleTransition lastTransition(UUID lessonId) {
        List<LifecycleTransition> entries = auth.withSystem(() -> dataManager.load(LifecycleTransition.class)
                .query("select t from uic_LifecycleTransition t where t.lesson.id = :l order by t.at, t.createdDate")
                .parameter("l", lessonId)
                .list());
        return entries.get(entries.size() - 1);
    }

    private Course courseWithPublishedLesson(String prefix) {
        Course course = auth.withUser("trainer", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId(prefix));
            created.setTitle(prefix);
            created.setOwner(user("trainer"));
            created.setContainsSensitiveData(false);
            return dataManager.save(created);
        });
        UUID lessonId = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test").lesson().getId());
        if (settings.requireFourEyesReview()) {
            move("trainer", lessonId, LessonStatus.REVIEW, null);
            move("reviewer", lessonId, LessonStatus.PUBLISHED, null);
        } else {
            move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        }
        return course;
    }

    private Course reloadCourse(UUID id) {
        return dataManager.unconstrained().load(Course.class).id(id)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base"))
                .one();
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
