package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CoursePublishPlan;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.CourseLifecycleService;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.PublicCatalogService;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class CourseLifecycleServiceTest {

    @Autowired CourseLifecycleService lifecycle;
    @Autowired CourseRevisionService revisions;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lessonLifecycle;
    @Autowired PublicCatalogService publicCatalog;
    @Autowired SystemAuthenticator auth;
    @Autowired DataManager dataManager;
    @Autowired DemoDataInitializer demoData;
    @Autowired MockMvc mvc;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void publishRequiresPublishedLesson() {
        Course course = course("Без уроков");
        assertThatThrownBy(() -> auth.withUser("trainer", () -> lifecycle.publish(course)))
                .isInstanceOf(ValidationException.class)
                .hasMessage(CourseLifecycleService.PUBLISH_NEEDS_LESSON);
    }

    @Test
    void publishCreatesAndPublishesRevision() {
        Course course = course("Публикация курса");
        publishLesson(course, "life-a");

        Course published = auth.withUser("trainer", () -> lifecycle.publish(course));
        assertThat(published.getStatus()).isEqualTo(CourseStatus.PUBLISHED);

        CourseRevision latest = revisions.latestPublished(course.getId());
        assertThat(latest).isNotNull();
        assertThat(latest.getStatus()).isEqualTo(CourseRevisionStatus.PUBLISHED);
        assertThat(revisions.lessonCount(latest.getId())).isEqualTo(1);
        assertThat(lifecycle.hasUnpublishedLessonChanges(published)).isFalse();
    }

    @Test
    void publishUpdateCreatesNewRevisionWhenLessonsChanged() {
        Course course = course("Обновление курса");
        publishLesson(course, "upd-a");
        auth.withUser("trainer", () -> lifecycle.publish(course));
        CourseRevision first = revisions.latestPublished(course.getId());

        publishLesson(course, "upd-b");
        Course reloaded = reload(course.getId());
        assertThat(lifecycle.hasUnpublishedLessonChanges(reloaded)).isTrue();

        auth.withUser("trainer", () -> lifecycle.publishUpdate(reloaded));
        CourseRevision second = revisions.latestPublished(course.getId());
        assertThat(second.getRevisionNumber()).isEqualTo(first.getRevisionNumber() + 1);
        assertThat(revisions.lessonCount(second.getId())).isEqualTo(2);
        assertThat(lifecycle.hasUnpublishedLessonChanges(reload(course.getId()))).isFalse();
    }

    @Test
    void unpublishKeepsPinnedGroupAndHidesPublicCatalog() throws Exception {
        Course course = publicCourse("Снятие публикации");
        publishLesson(course, "unpub-a");
        auth.withUser("trainer", () -> lifecycle.publish(reload(course.getId())));
        StudyGroup group = assign(reload(course.getId()));
        GroupCourse line = groupCourse(group, course);
        assertThat(line.getCourseRevision()).isNotNull();

        Course draft = auth.withUser("trainer", () -> lifecycle.unpublish(reload(course.getId())));
        assertThat(draft.getStatus()).isEqualTo(CourseStatus.DRAFT);
        assertThat(groupCourse(group, course).getCourseRevision().getId())
                .isEqualTo(line.getCourseRevision().getId());
        assertThat(revisions.resolveEffectiveLessons(groupCourse(group, course))).isNotEmpty();

        mvc.perform(get("/api/v1/public/courses/" + course.getId()))
                .andExpect(status().isNotFound());
        assertThatThrownBy(() -> assign(reload(course.getId())))
                .isInstanceOf(ConflictException.class);
    }

    @Test
    void publishWithPartialDraftSelectionPublishesOnlyChosenLessons() {
        Course course = course("Частичная публикация черновиков");
        UUID first = draftLesson(course, "sel-a");
        UUID second = draftLesson(course, "sel-b");
        CoursePublishPlan plan = auth.withUser("trainer", () -> lifecycle.publishPlan(reload(course.getId())));
        assertThat(plan.draftLessons()).extracting(CoursePublishPlan.LessonItem::id).containsExactlyInAnyOrder(first, second);
        assertThat(plan.needsConfirmationDialog()).isTrue();

        Course published = auth.withUser("trainer", () -> lifecycle.publish(reload(course.getId()), List.of(first), List.of()));
        assertThat(published.getStatus()).isEqualTo(CourseStatus.PUBLISHED);
        assertThat(lesson(first).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(lesson(second).getStatus()).isEqualTo(LessonStatus.DRAFT);
        CourseRevision latest = revisions.latestPublished(course.getId());
        assertThat(revisions.lessonCount(latest.getId())).isEqualTo(1);
        assertThat(revisionLessonIds(latest.getId())).containsExactly(first);
    }

    @Test
    void publishRequiresExplicitConfirmationForNewerLessonVersion() {
        Course course = course("Новая версия урока");
        String externalId = TestPackages.uniqueId("ver-a");
        UUID lessonId = auth.withUser("trainer", () -> {
            UUID id = importService.importPackage(TestPackages.validZip(externalId, "Версия 1"), course.getId(), "test")
                    .lesson().getId();
            lessonLifecycle.transition(id, LessonStatus.PUBLISHED, null);
            return id;
        });
        auth.withUser("trainer", () -> lifecycle.publish(reload(course.getId())));
        CourseRevision first = revisions.latestPublished(course.getId());
        UUID publishedV1 = lesson(lessonId).getPublishedVersion().getId();

        auth.withUser("trainer", () -> importService.importPackage(TestPackages.validZip(externalId, "Версия 2"), course.getId(), "test"));
        assertThat(lifecycle.publishPlan(reload(course.getId())).newerVersions())
                .extracting(CoursePublishPlan.LessonItem::id)
                .containsExactly(lessonId);
        assertThat(lifecycle.canPublishUpdate(reload(course.getId()))).isTrue();

        assertThatThrownBy(() -> auth.withUser("trainer", () -> lifecycle.publishUpdate(reload(course.getId()), List.of(), List.of())))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("совпадают");
        assertThat(lesson(lessonId).getPublishedVersion().getId()).isEqualTo(publishedV1);
        assertThat(revisions.latestPublished(course.getId()).getId()).isEqualTo(first.getId());

        auth.withUser("trainer", () -> lifecycle.publishUpdate(reload(course.getId()), List.of(), List.of(lessonId)));
        Lesson updated = lesson(lessonId);
        assertThat(updated.getPublishedVersion().getVersionNo()).isEqualTo(2);
        CourseRevision second = revisions.latestPublished(course.getId());
        assertThat(second.getRevisionNumber()).isEqualTo(first.getRevisionNumber() + 1);
        assertThat(revisionVersionIds(second.getId())).containsExactly(updated.getPublishedVersion().getId());
        assertThat(revisionVersionIds(first.getId())).containsExactly(publishedV1);
    }

    @Test
    void publishSkipsReviewAndLessonsWithoutPackage() {
        Course course = course("Пропуск проверки и пустых");
        UUID publishedId = publishLesson(course, "skip-pub");
        UUID reviewId = draftLesson(course, "skip-rev");
        auth.withUser("trainer", () -> lessonLifecycle.transition(reviewId, LessonStatus.REVIEW, null));
        UUID emptyId = emptyLesson(course, "skip-empty");

        CoursePublishPlan plan = auth.withUser("trainer", () -> lifecycle.publishPlan(reload(course.getId())));
        assertThat(plan.skippedInReview()).extracting(CoursePublishPlan.LessonItem::id).containsExactly(reviewId);
        assertThat(plan.skippedWithoutPackage()).extracting(CoursePublishPlan.LessonItem::id).containsExactly(emptyId);
        assertThat(plan.draftLessons()).isEmpty();

        Course published = auth.withUser("trainer", () -> lifecycle.publish(
                reload(course.getId()), List.of(reviewId, emptyId), List.of()));
        assertThat(published.getStatus()).isEqualTo(CourseStatus.PUBLISHED);
        assertThat(lesson(reviewId).getStatus()).isEqualTo(LessonStatus.REVIEW);
        assertThat(lesson(emptyId).getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(lesson(publishedId).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(revisions.lessonCount(revisions.latestPublished(course.getId()).getId())).isEqualTo(1);
    }

    @Test
    void publishFailsWhenNoPublishedLessonsRemainAndRollsBack() {
        Course course = course("Ноль опубликованных");
        UUID draftId = draftLesson(course, "zero-draft");
        UUID emptyId = emptyLesson(course, "zero-empty");

        assertThatThrownBy(() -> auth.withUser("trainer", () -> lifecycle.publish(reload(course.getId()), List.of(), List.of())))
                .isInstanceOf(ValidationException.class)
                .hasMessage(CourseLifecycleService.PUBLISH_NEEDS_LESSON);
        assertThat(reload(course.getId()).getStatus()).isEqualTo(CourseStatus.DRAFT);
        assertThat(lesson(draftId).getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(lesson(emptyId).getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(revisions.latestPublished(course.getId())).isNull();
    }

    @Test
    void publishUpdatePublishesSelectedDraftsAndKeepsUnselected() {
        Course course = course("Обновление с черновиком");
        UUID first = publishLesson(course, "upd-keep");
        auth.withUser("trainer", () -> lifecycle.publish(reload(course.getId())));
        UUID draftId = draftLesson(course, "upd-new");
        assertThat(lifecycle.canPublishUpdate(reload(course.getId()))).isTrue();

        auth.withUser("trainer", () -> lifecycle.publishUpdate(reload(course.getId()), List.of(draftId), List.of()));
        assertThat(lesson(draftId).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        CourseRevision latest = revisions.latestPublished(course.getId());
        assertThat(revisions.lessonCount(latest.getId())).isEqualTo(2);
        assertThat(revisionLessonIds(latest.getId())).containsExactlyInAnyOrder(first, draftId);
        assertThat(lifecycle.canPublishUpdate(reload(course.getId()))).isFalse();
    }

    @Test
    void unpublishKeepsLessonStatusesAndPinnedGroup() throws Exception {
        Course course = publicCourse("Мягкое снятие курса");
        UUID lessonId = publishLesson(course, "soft-a");
        auth.withUser("trainer", () -> lifecycle.publish(reload(course.getId())));
        StudyGroup group = assign(reload(course.getId()));
        GroupCourse line = groupCourse(group, course);

        Course draft = auth.withUser("trainer", () -> lifecycle.unpublish(reload(course.getId())));
        assertThat(draft.getStatus()).isEqualTo(CourseStatus.DRAFT);
        assertThat(lesson(lessonId).getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(lesson(lessonId).getPublishedVersion()).isNotNull();
        assertThat(groupCourse(group, course).getCourseRevision().getId())
                .isEqualTo(line.getCourseRevision().getId());
        assertThat(revisions.resolveEffectiveLessons(groupCourse(group, course))).isNotEmpty();
    }

    @Test
    void archiveIsReadOnlyAndRestoreReturnsDraft() {
        Course course = course("Архив курса");
        publishLesson(course, "arc-c");
        auth.withUser("trainer", () -> lifecycle.publish(course));

        Course archived = auth.withUser("trainer", () -> lifecycle.archive(reload(course.getId())));
        assertThat(archived.getStatus()).isEqualTo(CourseStatus.ARCHIVED);
        assertThat(lifecycle.isReadOnly(archived)).isTrue();

        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            Course stored = reload(course.getId());
            stored.setTitle("Нельзя править");
            return dataManager.save(stored);
        })).isInstanceOf(ConflictException.class);

        Course restored = auth.withUser("trainer", () -> lifecycle.restoreToDraft(reload(course.getId())));
        assertThat(restored.getStatus()).isEqualTo(CourseStatus.DRAFT);
        assertThat(lifecycle.isReadOnly(restored)).isFalse();
    }

    @Test
    void publicApiHidesDraftAndArchivedCourses() throws Exception {
        Course draft = publicCourse("Черновик в каталоге");
        publishLesson(draft, "pub-draft-st");
        Course published = publicCourse("Опубликован в каталоге");
        publishLesson(published, "pub-open-st");
        auth.withUser("trainer", () -> lifecycle.publish(reload(published.getId())));
        Course archived = publicCourse("Архив в каталоге");
        publishLesson(archived, "pub-arc-st");
        auth.withUser("trainer", () -> lifecycle.publish(reload(archived.getId())));
        auth.withUser("trainer", () -> lifecycle.archive(reload(archived.getId())));

        mvc.perform(get("/api/v1/public/courses"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].courseId", hasItem(published.getId().toString())))
                .andExpect(jsonPath("$[*].courseId", not(hasItem(draft.getId().toString()))))
                .andExpect(jsonPath("$[*].courseId", not(hasItem(archived.getId().toString()))));
        mvc.perform(get("/api/v1/public/courses/" + draft.getId())).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/public/courses/" + archived.getId())).andExpect(status().isNotFound());

        List<Map<String, Object>> listed = publicCatalog.listCourses();
        assertThat(listed).extracting(row -> row.get("courseId")).contains(published.getId());
        assertThat(listed).extracting(row -> row.get("courseId")).doesNotContain(draft.getId(), archived.getId());
    }

    private Course publicCourse(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("life"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setContainsSensitiveData(false);
            course.setPublicAccess(true);
            return dataManager.save(course);
        });
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("life"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            course.setContainsSensitiveData(false);
            return dataManager.save(course);
        });
    }

    private UUID publishLesson(Course course, String prefix) {
        return auth.withUser("trainer", () -> {
            UUID id = importService.importPackage(
                    TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test").lesson().getId();
            lessonLifecycle.transition(id, LessonStatus.PUBLISHED, null);
            return id;
        });
    }

    private UUID draftLesson(Course course, String prefix) {
        return auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test").lesson().getId());
    }

    private UUID emptyLesson(Course course, String prefix) {
        return auth.withUser("trainer", () -> {
            Lesson lesson = dataManager.create(Lesson.class);
            lesson.setExternalId(TestPackages.uniqueId(prefix));
            lesson.setTitle(prefix);
            lesson.setAuthor(user("trainer"));
            lesson.setCourse(course);
            lesson.setStatus(LessonStatus.DRAFT);
            lesson.setSortOrder(99);
            return dataManager.save(lesson).getId();
        });
    }

    private Lesson lesson(UUID id) {
        return dataManager.unconstrained().load(Lesson.class).id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE)
                        .add("currentVersion", FetchPlan.BASE))
                .one();
    }

    private List<UUID> revisionLessonIds(UUID revisionId) {
        return revisionLessons(revisionId).stream()
                .map(row -> row.getLessonVersion().getLesson().getId())
                .toList();
    }

    private List<UUID> revisionVersionIds(UUID revisionId) {
        return revisionLessons(revisionId).stream()
                .map(row -> row.getLessonVersion().getId())
                .toList();
    }

    private List<CourseRevisionLesson> revisionLessons(UUID revisionId) {
        return dataManager.unconstrained().load(CourseRevisionLesson.class)
                .query("select l from uic_CourseRevisionLesson l where l.courseRevision.id = :r order by l.sortOrder")
                .parameter("r", revisionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lessonVersion", vp -> vp.addFetchPlan(FetchPlan.BASE).add("lesson", FetchPlan.BASE)))
                .list();
    }

    private StudyGroup assign(Course course) {
        return auth.withUser("trainer", () -> {
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName("life-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(user("trainer"));
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            group = dataManager.save(group);
            GroupCourse line = dataManager.create(GroupCourse.class);
            line.setGroup(group);
            line.setCourse(course);
            line.setSortOrder(1);
            dataManager.save(line);
            return group;
        });
    }

    private GroupCourse groupCourse(StudyGroup group, Course course) {
        return dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", group.getId())
                .parameter("c", course.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("courseRevision", FetchPlan.BASE))
                .one();
    }

    private Course reload(UUID id) {
        return dataManager.unconstrained().load(Course.class).id(id).one();
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
