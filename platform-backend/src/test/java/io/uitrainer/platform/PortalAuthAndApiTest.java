package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AssetSignatureService;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonLifecycleService;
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
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PortalAuthAndApiTest {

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
    AssetSignatureService signatures;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void unauthenticatedMeIs401() throws Exception {
        mvc.perform(get("/api/v1/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void pkceIssuesJwtAndRefreshToken() throws Exception {
        TokenPair tokens = obtainTokens("student", "student");
        assertThat(tokens.accessToken).isNotBlank();
        assertThat(tokens.refreshToken).isNotBlank();
        assertThat(tokens.tokenType).isEqualToIgnoringCase("Bearer");
        assertThat(tokens.expiresIn).isBetween(1L, 15 * 60L + 5);

        mvc.perform(get("/api/v1/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + tokens.accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("student"))
                .andExpect(jsonPath("$.fullName").value("Ученик Сидоров"))
                .andExpect(jsonPath("$.roles").isArray());

        MvcResult refreshed = mvc.perform(post("/oauth2/token")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("grant_type", "refresh_token")
                        .param("refresh_token", tokens.refreshToken)
                        .param("client_id", CLIENT_ID))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.access_token").isNotEmpty())
                .andReturn();
        JsonNode body = mapper.readTree(refreshed.getResponse().getContentAsByteArray());
        mvc.perform(get("/api/v1/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + body.get("access_token").asText()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("student"));

        mvc.perform(get("/oauth2/jwks")).andExpect(status().isOk()).andExpect(jsonPath("$.keys").isArray());
        mvc.perform(get("/.well-known/openid-configuration"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.authorization_endpoint").exists())
                .andExpect(jsonPath("$.token_endpoint").exists())
                .andExpect(jsonPath("$.jwks_uri").exists());
    }

    @Test
    void listsAssignedCoursesAndRejectsForeignCourse() throws Exception {
        Fixture fx = assignedLesson("portal-course");
        Course foreign = course("Чужой курс");
        publishLesson(foreign, "foreign", null);
        String token = obtainTokens("student", "student").accessToken;

        mvc.perform(get("/api/v1/me/courses").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.courseId=='" + fx.course.getId() + "')].accessible").value(true))
                .andExpect(jsonPath("$[?(@.courseId=='" + fx.course.getId() + "')].status").value("NOT_STARTED"))
                .andExpect(jsonPath("$[?(@.courseId=='" + fx.course.getId() + "')].totalLessons").value(1));

        mvc.perform(get("/api/v1/me/courses/" + fx.course.getId())
                        .param("groupId", fx.group.getId().toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courseId").value(fx.course.getId().toString()))
                .andExpect(jsonPath("$.lessons[0].lessonId").value(fx.lessonId.toString()))
                .andExpect(jsonPath("$.lessons[0].publishedVersionId").value(fx.versionId.toString()))
                .andExpect(jsonPath("$.lessons[0].stepCount").value(3))
                .andExpect(jsonPath("$.lessons[0].completed").value(false));

        mvc.perform(get("/api/v1/me/courses/" + foreign.getId())
                        .param("groupId", fx.group.getId().toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isForbidden());
    }

    @Test
    void lessonContentSupportsEtagAndAssetToken() throws Exception {
        Fixture fx = assignedLesson("portal-content");
        String token = obtainTokens("student", "student").accessToken;

        MvcResult content = mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/content")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().exists(HttpHeaders.ETAG))
                .andExpect(header().exists("X-Asset-Token"))
                .andExpect(header().exists("X-Asset-Token-Exp"))
                .andReturn();
        String etag = content.getResponse().getHeader(HttpHeaders.ETAG);
        String sha = dataManager.unconstrained().load(LessonVersion.class).id(fx.versionId).one().getContentSha256();
        assertThat(etag).contains(sha);

        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/content")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified());

        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/asset-token")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.exp").isNumber())
                .andExpect(jsonPath("$.uid").value(student().getId().toString()));
    }

    @Test
    void signedFilesRejectExpiryTamperAndTraversal() throws Exception {
        Fixture fx = assignedLesson("portal-files");
        String token = obtainTokens("student", "student").accessToken;
        User student = student();

        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/files/screens/screen-1.html")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, org.hamcrest.Matchers.containsString("immutable")))
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, org.hamcrest.Matchers.containsString("text/html")));

        AssetSignatureService.SignedAsset signed = signatures.issue(fx.versionId, student.getId());
        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/files/original/screen-1.png")
                        .param("uid", signed.userId().toString())
                        .param("exp", Long.toString(signed.exp()))
                        .param("sig", signed.sig()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, org.hamcrest.Matchers.containsString("image/png")));

        long expired = Instant.now().getEpochSecond() - 30;
        String expiredSig = signatures.sign(fx.versionId, student.getId(), expired);
        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/files/original/screen-1.png")
                        .param("uid", student.getId().toString())
                        .param("exp", Long.toString(expired))
                        .param("sig", expiredSig))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/files/original/screen-1.png")
                        .param("uid", student.getId().toString())
                        .param("exp", Long.toString(signed.exp()))
                        .param("sig", signed.sig() + "tamper"))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/files/../secret.txt")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/lesson-versions/" + fx.versionId + "/files/screens\\screen-1.html")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isBadRequest());
    }

    @Test
    void attemptLifecycleIsIdempotentAndCompletesOnPassingTest() throws Exception {
        Fixture fx = assignedLesson("portal-attempt");
        String token = obtainTokens("student", "student").accessToken;
        UUID clientId = UUID.randomUUID();
        Map<String, Object> startBody = new LinkedHashMap<>();
        startBody.put("lessonVersionId", fx.versionId);
        startBody.put("groupId", fx.group.getId());
        startBody.put("mode", AttemptMode.TEST.getId());
        startBody.put("renderMode", RenderMode.DOM.getId());
        startBody.put("clientId", clientId);

        MvcResult created = mvc.perform(post("/api/v1/attempts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsBytes(startBody)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("IN_PROGRESS"))
                .andReturn();
        String attemptId = mapper.readTree(created.getResponse().getContentAsByteArray()).get("attemptId").asText();

        mvc.perform(post("/api/v1/attempts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsBytes(startBody)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attemptId").value(attemptId));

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
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recorded").value(3));
        mvc.perform(post("/api/v1/attempts/" + attemptId + "/step-results")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(steps))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recorded").value(3));

        mvc.perform(post("/api/v1/attempts/" + attemptId + "/finish")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"durationMs\":1500}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attemptId").value(attemptId))
                .andExpect(jsonPath("$.status").value("FINISHED"))
                .andExpect(jsonPath("$.mode").value("TEST"))
                .andExpect(jsonPath("$.score").value(100))
                .andExpect(jsonPath("$.passed").value(true))
                .andExpect(jsonPath("$.firstTryCorrect").value(3))
                .andExpect(jsonPath("$.stepCount").value(3));

        LessonCompletion completion = dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id = :s and c.lesson.id = :l")
                .parameter("s", student().getId())
                .parameter("l", fx.lessonId)
                .optional()
                .orElse(null);
        assertThat(completion).isNotNull();
        assertThat(completion.getScore()).isEqualTo(100);

        mvc.perform(get("/api/v1/me/progress").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.completedLessons").value(org.hamcrest.Matchers.greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.totalAttempts").value(org.hamcrest.Matchers.greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.recentAttempts").isArray());

        mvc.perform(get("/api/v1/me/courses/" + fx.course.getId())
                        .param("groupId", fx.group.getId().toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.lessons[0].completed").value(true))
                .andExpect(jsonPath("$.status").value(CourseProgressStatus.COMPLETED.getId()));
    }

    @Test
    void studioVersionEndpointStillPublic() throws Exception {
        mvc.perform(get("/api/version")).andExpect(status().isOk()).andExpect(jsonPath("$.platformVersion").exists());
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
        assertThat(location).as("authorize redirect: %s body=%s", location, authorize.getResponse().getContentAsString())
                .contains("code=");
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
        return new TokenPair(
                json.path("access_token").asText(),
                json.path("refresh_token").asText(null),
                json.path("token_type").asText(),
                json.path("expires_in").asLong());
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

    private Fixture assignedLesson(String prefix) {
        Course course = course("Курс " + prefix);
        UUID lessonId = publishLesson(course, prefix, null);
        StudyGroup group = groupWithStudent(prefix, course);
        return new Fixture(course, group, lessonId, publishedVersionId(lessonId));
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
            course.setCode(TestPackages.uniqueId("prt"));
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
                .fetchPlan(fp -> fp.addFetchPlan(io.jmix.core.FetchPlan.BASE).add("publishedVersion", io.jmix.core.FetchPlan.BASE))
                .one()
                .getPublishedVersion()
                .getId();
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

    private record TokenPair(String accessToken, String refreshToken, String tokenType, long expiresIn) {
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
