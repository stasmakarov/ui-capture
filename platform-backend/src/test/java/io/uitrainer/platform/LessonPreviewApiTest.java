package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseCoauthor;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.LessonPreviewService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class LessonPreviewApiTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    DataManager dataManager;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    LessonImportService importService;
    @Autowired
    LessonLifecycleService lifecycle;
    @Autowired
    LessonPreviewService preview;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void tokenTtlIsThirtyMinutesAndExpiredTokenIsRejected() {
        Lesson lesson = importDraft("ttl");
        LessonPreviewService.IssuedPreview issued = auth.withUser("trainer",
                () -> preview.issue(lesson.getId(), lesson.getCurrentVersion().getId()));
        long now = Instant.now().getEpochSecond();
        assertThat(issued.exp()).isBetween(now + 29 * 60, now + 31 * 60);
        assertThat(preview.ttl()).isEqualTo(LessonPreviewService.DEFAULT_TTL);

        LessonPreviewService.IssuedPreview expired = auth.withUser("trainer",
                () -> preview.issue(lesson.getId(), lesson.getCurrentVersion().getId(), Instant.now().minusSeconds(5)));
        assertThatThrownBy(() -> preview.require(expired.token()))
                .isInstanceOf(AccessException.class)
                .hasMessageContaining("истёк");
    }

    @Test
    void studentsCannotIssuePreviewTokens() {
        Lesson lesson = importDraft("student-deny");
        assertThatThrownBy(() -> auth.withUser("student",
                () -> preview.issue(lesson.getId(), lesson.getCurrentVersion().getId())))
                .isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> auth.withUser("trainer2",
                () -> preview.issue(lesson.getId(), lesson.getCurrentVersion().getId())))
                .isInstanceOf(AccessException.class);
    }

    @Test
    void adminOwnerCoauthorAndReviewerCanIssueTokens() {
        Course course = saveCourse("trainer", "Курс превью");
        Lesson lesson = importInto(course, "roles");
        auth.withUser("trainer", () -> {
            CourseCoauthor row = dataManager.create(CourseCoauthor.class);
            row.setCourse(course);
            row.setTrainer(user("trainer2"));
            return dataManager.save(row);
        });

        assertThat(auth.withUser("admin", () -> preview.issue(lesson.getId(), currentVersionId(lesson))).token()).isNotBlank();
        assertThat(auth.withUser("trainer", () -> preview.issue(lesson.getId(), currentVersionId(lesson))).token()).isNotBlank();
        assertThat(auth.withUser("trainer2", () -> preview.issue(lesson.getId(), currentVersionId(lesson))).token()).isNotBlank();
        assertThat(auth.withUser("reviewer", () -> preview.issue(lesson.getId(), currentVersionId(lesson))).token()).isNotBlank();
    }

    @Test
    void servesDraftReviewAndArchivedPackagesAndSwitchesVersions() throws Exception {
        Course course = saveCourse("trainer", "Пакеты превью");
        String externalId = TestPackages.uniqueId("prev-ver");
        Lesson lesson = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(externalId, "Версия 1"), course.getId(), "test").lesson());
        UUID v1 = currentVersionId(reload(lesson.getId()));

        String draftToken = auth.withUser("trainer", () -> preview.issue(lesson.getId(), v1).token());
        mvc.perform(get("/api/preview/" + draftToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.initialVersionId").value(v1.toString()))
                .andExpect(jsonPath("$.versions[0].versionNo").value(1));
        mvc.perform(get("/api/preview/" + draftToken + "/versions/" + v1 + "/lesson.json"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Версия 1"));
        mvc.perform(get("/api/preview/" + draftToken + "/versions/" + v1 + "/files/screens/screen-1.html"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/preview/" + draftToken + "/versions/" + v1 + "/files/original/screen-1.png"))
                .andExpect(status().isOk());

        auth.withUser("trainer", () -> lifecycle.transition(lesson.getId(), LessonStatus.REVIEW, null));
        String reviewToken = auth.withUser("reviewer",
                () -> preview.issue(lesson.getId(), currentVersionId(reload(lesson.getId()))).token());
        mvc.perform(get("/api/preview/" + reviewToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REVIEW"));

        auth.withUser("reviewer", () -> lifecycle.transition(lesson.getId(), LessonStatus.PUBLISHED, null));
        auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(externalId, "Версия 2"), course.getId(), "test"));
        Lesson published = reload(lesson.getId());
        UUID v2 = published.getCurrentVersion().getId();
        String switchToken = auth.withUser("trainer", () -> preview.issue(published.getId(), v1).token());
        MvcResult meta = mvc.perform(get("/api/preview/" + switchToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.versions.length()").value(2))
                .andReturn();
        JsonNode versions = mapper.readTree(meta.getResponse().getContentAsByteArray()).get("versions");
        assertThat(versions.get(0).get("id").asText()).isEqualTo(v1.toString());
        assertThat(versions.get(1).get("id").asText()).isEqualTo(v2.toString());
        mvc.perform(get("/api/preview/" + switchToken + "/versions/" + v2 + "/content"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Версия 2"));

        auth.withUser("trainer", () -> lifecycle.transition(lesson.getId(), LessonStatus.ARCHIVED, null));
        String archivedToken = auth.withUser("admin",
                () -> preview.issue(lesson.getId(), v2).token());
        mvc.perform(get("/api/preview/" + archivedToken + "/versions/" + v2 + "/lesson.json"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Версия 2"));
        mvc.perform(get("/api/preview/" + archivedToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ARCHIVED"));
    }

    @Test
    void previewDoesNotCreateAttempts() throws Exception {
        Lesson lesson = importDraft("no-attempt");
        UUID versionId = currentVersionId(lesson);
        long attemptsBefore = count(Attempt.class, "select count(a) from uic_Attempt a");
        long lessonAttemptsBefore = count(LessonAttempt.class, "select count(a) from uic_LessonAttempt a");
        String token = auth.withUser("trainer", () -> preview.issue(lesson.getId(), versionId).token());
        mvc.perform(get("/api/preview/" + token)).andExpect(status().isOk());
        mvc.perform(get("/api/preview/" + token + "/versions/" + versionId + "/content")).andExpect(status().isOk());
        mvc.perform(get("/api/preview/" + token + "/versions/" + versionId + "/files/original/screen-1.png"))
                .andExpect(status().isOk());
        assertThat(count(Attempt.class, "select count(a) from uic_Attempt a")).isEqualTo(attemptsBefore);
        assertThat(count(LessonAttempt.class, "select count(a) from uic_LessonAttempt a")).isEqualTo(lessonAttemptsBefore);
    }

    @Test
    void previewApiAllowsPortalCors() throws Exception {
        mvc.perform(options("/api/preview/dummy")
                        .header(HttpHeaders.ORIGIN, "http://localhost:5174")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:5174"));
    }

    @Test
    void invalidTokenIsRejected() throws Exception {
        mvc.perform(get("/api/preview/not-a-token"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("Токен предпросмотра недействителен"));
    }

    private Lesson importDraft(String prefix) {
        Course course = saveCourse("trainer", "Черновик " + prefix);
        return importInto(course, prefix);
    }

    private Lesson importInto(Course course, String prefix) {
        Lesson imported = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId(prefix), "Урок " + prefix),
                course.getId(), "test").lesson());
        return reload(imported.getId());
    }

    private Lesson reload(UUID lessonId) {
        return dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan("_base")
                        .add("currentVersion", "_base")
                        .add("publishedVersion", "_base")
                        .add("course", "_base")
                        .add("author", "_base"))
                .one();
    }

    private UUID currentVersionId(Lesson lesson) {
        LessonVersion version = lesson.getCurrentVersion();
        return version == null ? null : version.getId();
    }

    private Course saveCourse(String ownerUsername, String title) {
        return auth.withUser(ownerUsername, () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("prv"));
            course.setTitle(title);
            course.setOwner(user(ownerUsername));
            course.setSharing(CourseSharing.NONE);
            course.setStatus(CourseStatus.DRAFT);
            course.setContainsSensitiveData(false);
            return dataManager.save(course);
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }

    private long count(Class<?> type, String query) {
        Long value = dataManager.unconstrained().loadValue(query, Long.class).one();
        return value == null ? 0 : value;
    }
}
