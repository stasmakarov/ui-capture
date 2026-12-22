package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.*;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.CourseLifecycleService;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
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
class LessonLifecycleTest {

    @Autowired
    LessonImportService importService;
    @Autowired
    LessonLifecycleService lifecycle;
    @Autowired
    CourseLifecycleService courseLifecycle;
    @Autowired
    CourseRevisionService revisions;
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

    private UUID importAs(String username, String id) {
        return auth.withUser(username, () -> importService.importPackage(TestPackages.validZip(id, "ЖЦ " + id), null, "test").lesson().getId());
    }

    private Lesson move(String username, UUID lessonId, LessonStatus to, String comment) {
        return auth.withUser(username, () -> lifecycle.transition(lessonId, to, comment));
    }

    private List<LifecycleTransition> journal(UUID lessonId) {
        return auth.withSystem(() -> dataManager.load(LifecycleTransition.class)
                .query("select t from uic_LifecycleTransition t where t.lesson.id = :l order by t.at, t.createdDate").parameter("l", lessonId).list());
    }

    @Test
    void trainerPublishesDraftWithoutReview() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-direct"));
        Lesson published = move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        assertThat(published.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(published.getPublishedVersion()).isNotNull();
        assertThat(published.getPublishedVersion().getId()).isEqualTo(published.getCurrentVersion().getId());

        List<LifecycleTransition> entries = journal(lessonId);
        assertThat(entries).extracting(LifecycleTransition::getToStatus)
                .containsExactly(LessonStatus.DRAFT, LessonStatus.PUBLISHED);
        assertThat(entries.get(1).getFromStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(entries.get(1).getActor()).isEqualTo("trainer");
        assertThat(entries.get(1).getComment()).isNull();
    }

    @Test
    void republishKeepsPublishedUntilCurrentVersionIsPublished() {
        String externalId = TestPackages.uniqueId("lc-repub");
        UUID lessonId = importAs("trainer", externalId);
        Lesson first = move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        assertThat(first.getPublishedVersion().getVersionNo()).isEqualTo(1);
        String oldTitle = first.getTitle();

        auth.withUser("trainer", () -> importService.importPackage(TestPackages.validZip(externalId, "Версия 2"), null, "test"));
        Lesson loaded = auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("currentVersion", "_base").add("publishedVersion", "_base")).one());
        assertThat(loaded.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(loaded.getPublishedVersion().getVersionNo()).isEqualTo(1);
        assertThat(loaded.getCurrentVersion().getVersionNo()).isEqualTo(2);
        assertThat(loaded.getTitle()).isEqualTo(oldTitle);
        assertThat(journal(lessonId).get(journal(lessonId).size() - 1).getComment())
                .contains("Загружена версия 2, не опубликована");

        Lesson published = auth.withUser("trainer", () -> lifecycle.publishCurrentVersion(lessonId));
        assertThat(published.getPublishedVersion().getVersionNo()).isEqualTo(2);
        assertThat(published.getTitle()).isEqualTo("Версия 2");
        assertThat(journal(lessonId).get(journal(lessonId).size() - 1).getComment())
                .contains("Опубликована версия 2");
    }

    @Test
    void publishCurrentVersionDeniedWithoutNewVersionOrWrongRole() {
        String externalId = TestPackages.uniqueId("lc-pubcur");
        UUID lessonId = importAs("trainer", externalId);
        move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        assertThatThrownBy(() -> auth.withUser("trainer", () -> lifecycle.publishCurrentVersion(lessonId)))
                .isInstanceOf(IllegalStateException.class);
        auth.withUser("trainer", () -> importService.importPackage(TestPackages.validZip(externalId, "Версия 2"), null, "test"));
        assertThatThrownBy(() -> auth.withUser("trainer2", () -> lifecycle.publishCurrentVersion(lessonId)))
                .isInstanceOf(AccessException.class)
                .hasMessageContaining("Опубликовать новую версию может преподаватель — автор урока");
        assertThatThrownBy(() -> auth.withUser("reviewer", () -> lifecycle.publishCurrentVersion(lessonId)))
                .isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> auth.withUser("student", () -> lifecycle.publishCurrentVersion(lessonId)))
                .isInstanceOf(AccessException.class);
    }

    @Test
    void reimportOfDraftAndArchivedStillGoesToDraft() {
        String draftId = TestPackages.uniqueId("lc-draft-re");
        UUID lessonId = importAs("trainer", draftId);
        auth.withUser("trainer", () -> importService.importPackage(TestPackages.validZip(draftId, "Черновик 2"), null, "test"));
        Lesson draft = auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId).one());
        assertThat(draft.getStatus()).isEqualTo(LessonStatus.DRAFT);

        String archId = TestPackages.uniqueId("lc-arch-re");
        UUID archivedId = importAs("trainer", archId);
        move("trainer", archivedId, LessonStatus.PUBLISHED, null);
        move("trainer", archivedId, LessonStatus.ARCHIVED, null);
        auth.withUser("trainer", () -> importService.importPackage(TestPackages.validZip(archId, "Архив 2"), null, "test"));
        Lesson archived = auth.withSystem(() -> dataManager.load(Lesson.class).id(archivedId).one());
        assertThat(archived.getStatus()).isEqualTo(LessonStatus.DRAFT);
    }

    @Test
    void trainerSelfApprovesOwnLessonAndJournalRecordsEveryStep() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-self"));
        move("trainer", lessonId, LessonStatus.REVIEW, null);
        Lesson published = move("trainer", lessonId, LessonStatus.PUBLISHED, "Самоутверждение");
        assertThat(published.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(published.getPublishedVersion()).isNotNull();
        move("trainer", lessonId, LessonStatus.ARCHIVED, null);

        List<LifecycleTransition> entries = journal(lessonId);
        assertThat(entries).extracting(LifecycleTransition::getToStatus)
                .containsExactly(LessonStatus.DRAFT, LessonStatus.REVIEW, LessonStatus.PUBLISHED, LessonStatus.ARCHIVED);
        assertThat(entries).allSatisfy(t -> assertThat(t.getActor()).isEqualTo("trainer"));
        assertThat(entries.get(2).getFromStatus()).isEqualTo(LessonStatus.REVIEW);
        assertThat(entries.get(2).getComment()).isEqualTo("Самоутверждение");
    }

    @Test
    void reviewerReturnsToDraftOnlyWithComment() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-return"));
        move("trainer", lessonId, LessonStatus.REVIEW, null);
        assertThatThrownBy(() -> move("reviewer", lessonId, LessonStatus.DRAFT, "  "))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("комментарий");
        Lesson back = move("reviewer", lessonId, LessonStatus.DRAFT, "Поправьте подсказку шага 2");
        assertThat(back.getStatus()).isEqualTo(LessonStatus.DRAFT);
        LifecycleTransition last = journal(lessonId).get(journal(lessonId).size() - 1);
        assertThat(last.getActor()).isEqualTo("reviewer");
        assertThat(last.getComment()).isEqualTo("Поправьте подсказку шага 2");
        move("trainer", lessonId, LessonStatus.REVIEW, null);
        assertThat(move("reviewer", lessonId, LessonStatus.PUBLISHED, null).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
    }

    @Test
    void forbiddenEdgesAndRoles() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-deny"));
        assertThatThrownBy(() -> move("trainer", lessonId, LessonStatus.ARCHIVED, null))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> move("trainer2", lessonId, LessonStatus.PUBLISHED, null))
                .isInstanceOf(AccessException.class).hasMessageContaining("автор");
        assertThatThrownBy(() -> move("trainer2", lessonId, LessonStatus.REVIEW, null)).isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> move("student", lessonId, LessonStatus.PUBLISHED, null)).isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> move("student", lessonId, LessonStatus.REVIEW, null)).isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> move("reviewer", lessonId, LessonStatus.PUBLISHED, null)).isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> move("reviewer", lessonId, LessonStatus.REVIEW, null)).isInstanceOf(AccessException.class);
        assertThat(move("admin", lessonId, LessonStatus.PUBLISHED, null).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        UUID inReview = importAs("trainer", TestPackages.uniqueId("lc-deny-review"));
        move("trainer", inReview, LessonStatus.REVIEW, null);
        assertThatThrownBy(() -> move("trainer2", inReview, LessonStatus.PUBLISHED, null)).isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> move("student", inReview, LessonStatus.PUBLISHED, null)).isInstanceOf(AccessException.class);
        assertThat(move("admin", inReview, LessonStatus.PUBLISHED, null).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
    }

    @Test
    void availableTransitionsDependOnRole() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-available"));
        Lesson lesson = auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId).one());
        assertThat(auth.withUser("trainer", () -> lifecycle.availableTransitions(lesson)))
                .containsExactly(LessonStatus.PUBLISHED, LessonStatus.REVIEW);
        assertThat(auth.withUser("reviewer", () -> lifecycle.availableTransitions(lesson))).isEmpty();
        assertThat(auth.withUser("admin", () -> lifecycle.availableTransitions(lesson)))
                .containsExactly(LessonStatus.PUBLISHED, LessonStatus.REVIEW);
        move("trainer", lessonId, LessonStatus.REVIEW, null);
        assertThat(auth.withUser("trainer", () -> lifecycle.availableTransitions(lesson)))
                .containsExactly(LessonStatus.PUBLISHED, LessonStatus.DRAFT);
        assertThat(auth.withUser("reviewer", () -> lifecycle.availableTransitions(lesson)))
                .containsExactlyInAnyOrder(LessonStatus.PUBLISHED, LessonStatus.DRAFT);
        assertThat(auth.withUser("student", () -> lifecycle.availableTransitions(lesson))).isEmpty();
    }

    @Test
    void cannotChangeStatusOutsideLifecycleService() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-save"));
        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            Lesson lesson = dataManager.load(Lesson.class).id(lessonId).one();
            lesson.setStatus(LessonStatus.PUBLISHED);
            return dataManager.save(lesson);
        })).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("жизненный цикл");
        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            Lesson lesson = dataManager.load(Lesson.class).id(lessonId).one();
            lesson.setStatus(LessonStatus.ARCHIVED);
            return dataManager.save(lesson);
        })).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("не предусмотрен");
    }

    @Test
    void unpublishPublishedLessonKeepsPublishedVersionAndJournal() {
        Course course = course("Снятие урока");
        UUID lessonId = importInto(course, "unpub-keep");
        Lesson published = move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        UUID publishedVersionId = published.getPublishedVersion().getId();

        Lesson draft = move("trainer", lessonId, LessonStatus.DRAFT, null);
        assertThat(draft.getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(draft.getPublishedVersion()).isNotNull();
        assertThat(draft.getPublishedVersion().getId()).isEqualTo(publishedVersionId);

        List<LifecycleTransition> entries = journal(lessonId);
        LifecycleTransition last = entries.get(entries.size() - 1);
        assertThat(last.getFromStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(last.getToStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(last.getActor()).isEqualTo("trainer");
    }

    @Test
    void unpublishAllowedForAdminOwnerAndCoauthorDeniedForOthers() {
        Course course = course("Права снятия");
        addCoauthor(course, "trainer2");
        UUID ownerLesson = importInto(course, "unpub-owner");
        move("trainer", ownerLesson, LessonStatus.PUBLISHED, null);
        assertThat(move("trainer", ownerLesson, LessonStatus.DRAFT, null).getStatus()).isEqualTo(LessonStatus.DRAFT);

        UUID coauthorLesson = importInto(course, "unpub-coa");
        move("trainer", coauthorLesson, LessonStatus.PUBLISHED, null);
        assertThat(move("trainer2", coauthorLesson, LessonStatus.DRAFT, null).getStatus()).isEqualTo(LessonStatus.DRAFT);

        UUID adminLesson = importInto(course, "unpub-admin");
        move("trainer", adminLesson, LessonStatus.PUBLISHED, null);
        assertThat(move("admin", adminLesson, LessonStatus.DRAFT, null).getStatus()).isEqualTo(LessonStatus.DRAFT);

        UUID deniedLesson = importInto(course, "unpub-deny");
        move("trainer", deniedLesson, LessonStatus.PUBLISHED, null);
        assertThatThrownBy(() -> move("reviewer", deniedLesson, LessonStatus.DRAFT, null))
                .isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> move("student", deniedLesson, LessonStatus.DRAFT, null))
                .isInstanceOf(AccessException.class);

        UUID orphan = importAs("trainer", TestPackages.uniqueId("unpub-orphan"));
        move("trainer", orphan, LessonStatus.PUBLISHED, null);
        assertThatThrownBy(() -> move("trainer2", orphan, LessonStatus.DRAFT, null))
                .isInstanceOf(AccessException.class);
        assertThat(move("trainer", orphan, LessonStatus.DRAFT, null).getStatus()).isEqualTo(LessonStatus.DRAFT);
    }

    @Test
    void unpublishDeniedWhenCourseArchived() {
        Course course = course("Архив нельзя снимать");
        UUID lessonId = importInto(course, "unpub-arc");
        move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        auth.withUser("trainer", () -> courseLifecycle.publish(reloadCourse(course.getId())));
        auth.withUser("trainer", () -> courseLifecycle.archive(reloadCourse(course.getId())));

        assertThatThrownBy(() -> move("trainer", lessonId, LessonStatus.DRAFT, null))
                .isInstanceOf(AccessException.class)
                .hasMessageContaining("Архивный курс");
        Lesson stillPublished = auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("publishedVersion", "_base")).one());
        assertThat(stillPublished.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(stillPublished.getPublishedVersion()).isNotNull();
    }

    @Test
    void unpublishLeavesPinnedCourseRevisionLessonIntact() {
        Course course = course("Редакция после снятия");
        UUID lessonId = importInto(course, "unpub-rev");
        move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        auth.withUser("trainer", () -> courseLifecycle.publish(reloadCourse(course.getId())));
        CourseRevision revision = revisions.latestPublished(course.getId());
        List<CourseRevisionLesson> before = revisionLessons(revision.getId());
        assertThat(before).hasSize(1);
        UUID versionId = before.get(0).getLessonVersion().getId();

        move("trainer", lessonId, LessonStatus.DRAFT, null);

        List<CourseRevisionLesson> after = revisionLessons(revision.getId());
        assertThat(after).hasSize(1);
        assertThat(after.get(0).getId()).isEqualTo(before.get(0).getId());
        assertThat(after.get(0).getLessonVersion().getId()).isEqualTo(versionId);
        Lesson unpublished = auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("publishedVersion", "_base")).one());
        assertThat(unpublished.getPublishedVersion().getId()).isEqualTo(versionId);

        CourseRevision nextDraft = auth.withUser("trainer", () -> revisions.createDraftFromCourse(reloadCourse(course.getId())));
        assertThat(revisionLessons(nextDraft.getId())).isEmpty();
    }

    @Test
    void publishedLessonOffersUnpublishTransition() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-unpub-available"));
        move("trainer", lessonId, LessonStatus.PUBLISHED, null);
        Lesson lesson = auth.withSystem(() -> dataManager.load(Lesson.class).id(lessonId).one());
        assertThat(auth.withUser("trainer", () -> lifecycle.availableTransitions(lesson)))
                .containsExactly(LessonStatus.DRAFT, LessonStatus.ARCHIVED);
        assertThat(auth.withUser("reviewer", () -> lifecycle.availableTransitions(lesson)))
                .containsExactly(LessonStatus.ARCHIVED);
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("lc"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setContainsSensitiveData(false);
            return dataManager.save(course);
        });
    }

    private UUID importInto(Course course, String prefix) {
        return auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test").lesson().getId());
    }

    private void addCoauthor(Course course, String username) {
        auth.withUser("trainer", () -> {
            CourseCoauthor row = dataManager.create(CourseCoauthor.class);
            row.setCourse(course);
            row.setTrainer(user(username));
            return dataManager.save(row);
        });
    }

    private Course reloadCourse(UUID id) {
        return dataManager.unconstrained().load(Course.class).id(id).one();
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }

    private List<CourseRevisionLesson> revisionLessons(UUID revisionId) {
        return auth.withSystem(() -> dataManager.load(CourseRevisionLesson.class)
                .query("select l from uic_CourseRevisionLesson l where l.courseRevision.id = :r order by l.sortOrder")
                .parameter("r", revisionId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("lessonVersion", "_base"))
                .list());
    }

    @Test
    void lessonVersionIsImmutable() {
        UUID lessonId = importAs("trainer", TestPackages.uniqueId("lc-immutable"));
        LessonVersion version = auth.withSystem(() -> dataManager.load(LessonVersion.class)
                .query("select v from uic_LessonVersion v where v.lesson.id = :l").parameter("l", lessonId).one());
        version.setTitle("Подмена");
        assertThatThrownBy(() -> auth.withSystem(() -> dataManager.save(version)))
                .hasMessageContaining("неизменяема");
    }
}
