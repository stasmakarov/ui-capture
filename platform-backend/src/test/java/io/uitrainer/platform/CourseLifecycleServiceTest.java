package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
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
