package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PublicCatalogApiTest {

    @Autowired MockMvc mvc;
    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lifecycle;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void listsOnlyPublicPublishedCoursesWithoutAuth() throws Exception {
        Fixture open = publishedCourse("pub-open", true, false);
        Fixture second = publishedCourse("pub-open-2", true, false);
        Fixture closed = publishedCourse("pub-closed", false, false);
        Fixture draft = draftCourse("pub-draft", true);
        Fixture sensitive = publishedCourse("pub-secret", true, true);

        mvc.perform(get("/api/v1/public/courses"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].courseId", hasItem(open.course.getId().toString())))
                .andExpect(jsonPath("$[*].courseId", hasItem(second.course.getId().toString())))
                .andExpect(jsonPath("$[*].courseId", hasItem(sensitive.course.getId().toString())))
                .andExpect(jsonPath("$[*].courseId", not(hasItem(closed.course.getId().toString()))))
                .andExpect(jsonPath("$[*].courseId", not(hasItem(draft.course.getId().toString()))))
                .andExpect(jsonPath("$[*].owner").doesNotExist())
                .andExpect(jsonPath("$[*].email").doesNotExist());
    }

    @Test
    void publicCourseShowsOnlyPublishedLessonsWhenDraftsRemain() throws Exception {
        Course course = course("pub-mixed", true, false, true);
        UUID publishedId = auth.withUser("trainer", () -> {
            UUID created = importService.importPackage(
                    TestPackages.validZip(TestPackages.uniqueId("pub-mixed-a"), "pub-mixed-a"),
                    course.getId(), "test").lesson().getId();
            lifecycle.transition(created, LessonStatus.PUBLISHED, null);
            return created;
        });
        UUID draftId = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId("pub-mixed-b"), "pub-mixed-b"),
                course.getId(), "test").lesson().getId());

        mvc.perform(get("/api/v1/public/courses"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].courseId", hasItem(course.getId().toString())));
        mvc.perform(get("/api/v1/public/courses/" + course.getId()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalLessons").value(1))
                .andExpect(jsonPath("$.lessons[0].lessonId").value(publishedId.toString()))
                .andExpect(jsonPath("$.lessons.length()").value(1));
        mvc.perform(get("/api/v1/public/lessons/" + publishedId))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/public/lessons/" + draftId))
                .andExpect(status().isNotFound());
    }

    @Test
    void privateAndDraftCoursesAreHidden() throws Exception {
        Fixture closed = publishedCourse("pub-hide", false, false);
        Fixture draft = draftCourse("pub-draft-hide", true);

        mvc.perform(get("/api/v1/public/courses/" + closed.course.getId()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/public/courses/" + draft.course.getId()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/public/lessons/" + closed.lessonId))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/public/lessons/" + draft.lessonId))
                .andExpect(status().isNotFound());
    }

    @Test
    void publicLessonReturnsManifestAndSignedAssets() throws Exception {
        Fixture open = publishedCourse("pub-lesson", true, false);

        MvcResult course = mvc.perform(get("/api/v1/public/courses/" + open.course.getId()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.lessons[0].lessonId").value(open.lessonId.toString()))
                .andReturn();
        assertThat(course.getResponse().getContentAsString()).doesNotContain("student");

        MvcResult lesson = mvc.perform(get("/api/v1/public/lessons/" + open.lessonId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publishedVersionId").value(open.versionId.toString()))
                .andExpect(jsonPath("$.content.id").isNotEmpty())
                .andExpect(jsonPath("$.assetToken.sig").isNotEmpty())
                .andExpect(jsonPath("$.assets").isArray())
                .andReturn();
        String body = lesson.getResponse().getContentAsString();
        assertThat(body).contains("/api/v1/public/lesson-versions/" + open.versionId + "/files/");

        mvc.perform(get("/api/v1/public/lesson-versions/" + open.versionId + "/files/lesson.json"))
                .andExpect(status().isForbidden());
    }

    @Test
    void publicApiRejectsWrites() throws Exception {
        mvc.perform(post("/api/v1/public/courses").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/me"))
                .andExpect(status().isUnauthorized());
    }

    private Fixture publishedCourse(String prefix, boolean publicAccess, boolean sensitive) {
        Course course = course(prefix, publicAccess, sensitive, true);
        UUID lessonId = auth.withUser("trainer", () -> {
            String id = TestPackages.uniqueId(prefix);
            UUID created = importService.importPackage(TestPackages.validZip(id, prefix), course.getId(), "test")
                    .lesson().getId();
            lifecycle.transition(created, LessonStatus.PUBLISHED, null);
            return created;
        });
        return new Fixture(course, lessonId, publishedVersionId(lessonId));
    }

    private Fixture draftCourse(String prefix, boolean publicAccess) {
        Course course = course(prefix, publicAccess, false, false);
        UUID lessonId = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test").lesson().getId());
        return new Fixture(course, lessonId, null);
    }

    private Course course(String prefix, boolean publicAccess, boolean sensitive, boolean published) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("pub"));
            course.setTitle("Курс " + prefix);
            course.setOwner(user("trainer"));
            course.setPublicAccess(publicAccess);
            course.setContainsSensitiveData(sensitive);
            if (published) {
                course.setStatus(io.uitrainer.platform.entity.CourseStatus.PUBLISHED);
            }
            return dataManager.save(course);
        });
    }

    private UUID publishedVersionId(UUID lessonId) {
        return dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(io.jmix.core.FetchPlan.BASE).add("publishedVersion", io.jmix.core.FetchPlan.BASE))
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

    private record Fixture(Course course, UUID lessonId, UUID versionId) {
    }
}
