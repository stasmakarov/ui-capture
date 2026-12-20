package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.MigrationDecision;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.service.CourseRevisionService;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.GroupRevisionMigrationService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.TrainerReportService;
import io.uitrainer.platform.service.UserProvisioning;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Сквозной сценарий портала и закрепления ревизий через {@code /api/v1/**} (MockMvc + JWT PKCE).
 * Перевод группы на новую ревизию выполняется тем же сервисом, что и мастер Vaadin
 * {@link io.uitrainer.platform.view.group.GroupRevisionMigrationView}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PortalRevisionMigrationApiTest {

    private static final String REDIRECT = "http://localhost:5174/callback";
    private static final String CLIENT_ID = "student-portal";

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
    GroupLifecycleService groupLifecycle;
    @Autowired
    CourseRevisionService revisions;
    @Autowired
    GroupRevisionMigrationService migrations;
    @Autowired
    TrainerReportService reports;
    @Autowired
    UserProvisioning users;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void revisionPinningMigrationAndPortalApiLifecycle() throws Exception {
        User student1 = student("api-stu1", "Первый", "Ученик");
        User student2 = student("api-stu2", "Второй", "Ученик");

        Course course = course("API ревизии и миграция");
        UUID lessonA = publishLesson(course, "api-lesson-a");
        UUID lessonB = publishLesson(course, "api-lesson-b");
        CourseRevision rev1 = publishSnapshot(course, "Ревизия 1");
        StudyGroup group = group(course, student1, student2);
        assertThat(groupCourse(group, course).getCourseRevision().getId()).isEqualTo(rev1.getId());

        UUID versionA1 = publishedVersionId(lessonA);
        UUID versionB1 = publishedVersionId(lessonB);
        String token1 = obtainTokens(student1.getUsername(), student1.getUsername()).accessToken;
        String token2 = obtainTokens(student2.getUsername(), student2.getUsername()).accessToken;

        finishLessonViaApi(token1, versionA1, group.getId());
        finishLessonViaApi(token1, versionB1, group.getId());
        finishLessonViaApi(token2, versionA1, group.getId());
        finishLessonViaApi(token2, versionB1, group.getId());

        assertCourseViaApi(token1, course.getId(), group.getId(), 1, 2, 2, "COMPLETED");
        assertCourseViaApi(token2, course.getId(), group.getId(), 1, 2, 2, "COMPLETED");

        republishLesson(lessonA, "api-lesson-a-v2");
        UUID versionA2 = publishedVersionId(lessonA);
        assertThat(versionA2).isNotEqualTo(versionA1);
        UUID lessonC = publishLesson(course, "api-lesson-c");
        CourseRevision rev2 = publishSnapshotFromCurrentLessons(course, "Ревизия 2");
        assertThat(rev2.getRevisionNumber()).isEqualTo(2);

        assertCourseViaApi(token1, course.getId(), group.getId(), 1, 2, 2, "COMPLETED");
        assertCourseViaApi(token2, course.getId(), group.getId(), 1, 2, 2, "COMPLETED");
        assertLessonCountViaApi(token1, course.getId(), group.getId(), 2);
        assertThat(lessonCompletedViaApi(token1, course.getId(), group.getId(), lessonC)).isFalse();

        GroupCourse line = groupCourse(group, course);
        Map<UUID, MigrationDecision> defaults = Map.of(lessonA, MigrationDecision.CREDIT);
        Map<GroupRevisionMigrationService.StudentLessonKey, MigrationDecision> overrides = Map.of(
                new GroupRevisionMigrationService.StudentLessonKey(student2.getId(), lessonA),
                MigrationDecision.RETAKE);
        auth.withUser("trainer", () -> migrations.migrateGroupCourse(line, rev2, defaults, overrides, "api-e2e"));

        assertThat(groupCourse(group, course).getCourseRevision().getId()).isEqualTo(rev2.getId());

        assertCourseViaApi(token1, course.getId(), group.getId(), 2, 3, 2, "IN_PROGRESS");
        assertThat(lessonCompletedViaApi(token1, course.getId(), group.getId(), lessonA)).isTrue();
        assertThat(lessonCompletedViaApi(token1, course.getId(), group.getId(), lessonB)).isTrue();
        assertThat(lessonCompletedViaApi(token1, course.getId(), group.getId(), lessonC)).isFalse();

        assertCourseViaApi(token2, course.getId(), group.getId(), 2, 3, 1, "IN_PROGRESS");
        assertThat(lessonCompletedViaApi(token2, course.getId(), group.getId(), lessonA)).isFalse();
        assertThat(lessonCompletedViaApi(token2, course.getId(), group.getId(), lessonB)).isTrue();
        assertThat(lessonCompletedViaApi(token2, course.getId(), group.getId(), lessonC)).isFalse();

        finishLessonViaApi(token2, versionA2, group.getId());
        assertCourseViaApi(token2, course.getId(), group.getId(), 2, 3, 2, "IN_PROGRESS");
        assertThat(lessonCompletedViaApi(token2, course.getId(), group.getId(), lessonA)).isTrue();

        TrainerReportService.CourseReport report = auth.withUser("trainer",
                () -> reports.buildReport(group.getId(), course.getId()));
        assertThat(cell(report, student1.getUsername(), lessonA).status())
                .isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);
        assertThat(cell(report, student1.getUsername(), lessonB).status())
                .isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);
        assertThat(cell(report, student1.getUsername(), lessonC).status())
                .isEqualTo(TrainerReportService.LessonReportStatus.NOT_STARTED);
        assertThat(cell(report, student2.getUsername(), lessonA).status())
                .isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);
        assertThat(cell(report, student2.getUsername(), lessonB).status())
                .isEqualTo(TrainerReportService.LessonReportStatus.COMPLETED);

        byte[] csv = reports.exportCsv(report);
        String text = new String(csv, StandardCharsets.UTF_8);
        assertThat(text).contains(student2.getUsername());
        for (TrainerReportService.LessonColumn lesson : report.lessons()) {
            assertThat(text).contains(lesson.title() + ": статус");
        }
        assertThat(text).contains("Пройден");
        assertThat(text).contains("Проблемные шаги");
    }

    private void assertCourseViaApi(String token, UUID courseId, UUID groupId, int revisionNumber,
                                    int totalLessons, int completedLessons, String status) throws Exception {
        mvc.perform(get("/api/v1/me/courses/" + courseId)
                        .param("groupId", groupId.toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courseRevisionNumber").value(revisionNumber))
                .andExpect(jsonPath("$.totalLessons").value(totalLessons))
                .andExpect(jsonPath("$.completedLessons").value(completedLessons))
                .andExpect(jsonPath("$.status").value(status));
    }

    private void assertLessonCountViaApi(String token, UUID courseId, UUID groupId, int count) throws Exception {
        MvcResult result = mvc.perform(get("/api/v1/me/courses/" + courseId)
                        .param("groupId", groupId.toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode lessons = mapper.readTree(result.getResponse().getContentAsByteArray()).get("lessons");
        assertThat(lessons).hasSize(count);
    }

    private boolean lessonCompletedViaApi(String token, UUID courseId, UUID groupId, UUID lessonId) throws Exception {
        MvcResult result = mvc.perform(get("/api/v1/me/courses/" + courseId)
                        .param("groupId", groupId.toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode lessons = mapper.readTree(result.getResponse().getContentAsByteArray()).get("lessons");
        for (JsonNode lesson : lessons) {
            if (lessonId.toString().equals(lesson.path("lessonId").asText())) {
                return lesson.path("completed").asBoolean();
            }
        }
        return false;
    }

    private void finishLessonViaApi(String token, UUID lessonVersionId, UUID groupId) throws Exception {
        Map<String, Object> startBody = new LinkedHashMap<>();
        startBody.put("lessonVersionId", lessonVersionId);
        startBody.put("groupId", groupId);
        startBody.put("mode", AttemptMode.TEST.getId());
        startBody.put("renderMode", RenderMode.DOM.getId());
        startBody.put("clientId", UUID.randomUUID());

        MvcResult created = mvc.perform(post("/api/v1/attempts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsBytes(startBody)))
                .andExpect(status().isCreated())
                .andReturn();
        String attemptId = mapper.readTree(created.getResponse().getContentAsByteArray()).get("attemptId").asText();

        String steps = """
                {"steps":[
                  {"stepId":"step-1","stepIndex":0,"correct":true,"firstTry":true,"wrongCount":0,"wrongTargetCount":0,"wrongValueCount":0,"hintShown":false,"timeMs":100},
                  {"stepId":"step-2","stepIndex":1,"correct":true,"firstTry":true,"wrongCount":0,"wrongTargetCount":0,"wrongValueCount":0,"hintShown":false,"timeMs":120},
                  {"stepId":"step-3","stepIndex":2,"correct":true,"firstTry":true,"wrongCount":0,"wrongTargetCount":0,"wrongValueCount":0,"hintShown":false,"timeMs":90}
                ]}
                """;
        mvc.perform(post("/api/v1/attempts/" + attemptId + "/step-results")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(steps))
                .andExpect(status().isOk());

        mvc.perform(post("/api/v1/attempts/" + attemptId + "/finish")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"durationMs\":1500}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.passed").value(true))
                .andExpect(jsonPath("$.score").value(100));
    }

    private CourseRevision publishSnapshotFromCurrentLessons(Course course, String notes) {
        return auth.withUser("trainer", () -> {
            CourseRevision draft = revisions.createDraftFromCourse(course);
            return revisions.publishRevision(draft, notes);
        });
    }

    private CourseRevision publishSnapshot(Course course, String notes) {
        return publishSnapshotFromCurrentLessons(course, notes);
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

    private StudyGroup group(Course course, User... members) {
        return auth.withUser("trainer", () -> {
            User owner = user("trainer");
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName("api-mig-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(owner);
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            group = dataManager.save(group);
            GroupCourse line = dataManager.create(GroupCourse.class);
            line.setGroup(group);
            line.setCourse(course);
            line.setSortOrder(1);
            dataManager.save(line);
            for (User member : members) {
                GroupMember memberRow = dataManager.create(GroupMember.class);
                memberRow.setGroup(group);
                memberRow.setStudent(member);
                dataManager.save(memberRow);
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
                        .add("courseRevision", FetchPlan.BASE))
                .one();
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("api"));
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

    private UUID publishedVersionId(UUID lessonId) {
        return dataManager.unconstrained().load(Lesson.class).id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .one()
                .getPublishedVersion()
                .getId();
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

    private TokenPair obtainTokens(String username, String password) throws Exception {
        Pkce pkce = Pkce.generate();
        MockHttpSession session = new MockHttpSession();
        mvc.perform(get("/as-login").session(session)).andExpect(status().isOk());
        MvcResult login = mvc.perform(post("/as-login")
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("username", username)
                        .param("password", password))
                .andReturn();
        assertThat(login.getResponse().getStatus()).isIn(302, 200);
        MvcResult authorize = mvc.perform(get("/oauth2/authorize")
                        .session(session)
                        .queryParam("response_type", "code")
                        .queryParam("client_id", CLIENT_ID)
                        .queryParam("redirect_uri", REDIRECT)
                        .queryParam("scope", "portal")
                        .queryParam("state", "xyz")
                        .queryParam("code_challenge", pkce.challenge)
                        .queryParam("code_challenge_method", "S256"))
                .andReturn();
        String location = authorize.getResponse().getRedirectedUrl();
        assertThat(location).contains("code=");
        String code = queryParam(location, "code");
        MvcResult token = mvc.perform(post("/oauth2/token")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("grant_type", "authorization_code")
                        .param("code", code)
                        .param("redirect_uri", REDIRECT)
                        .param("client_id", CLIENT_ID)
                        .param("code_verifier", pkce.verifier))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = mapper.readTree(token.getResponse().getContentAsByteArray());
        return new TokenPair(json.path("access_token").asText());
    }

    private static String queryParam(String location, String name) {
        URI uri = URI.create(location);
        String query = uri.getRawQuery();
        if (query == null) {
            throw new IllegalStateException("Нет query в " + location);
        }
        for (String part : query.split("&")) {
            String[] kv = part.split("=", 2);
            if (kv.length == 2 && name.equals(URLDecoder.decode(kv[0], StandardCharsets.UTF_8))) {
                return URLDecoder.decode(kv[1], StandardCharsets.UTF_8);
            }
        }
        throw new IllegalStateException("Нет параметра " + name + " в " + location);
    }

    private record TokenPair(String accessToken) {
    }

    private record Pkce(String verifier, String challenge) {
        static Pkce generate() throws Exception {
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            String verifier = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
            return new Pkce(verifier, challenge);
        }
    }
}