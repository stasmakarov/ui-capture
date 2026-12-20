package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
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
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AvailableFromApiTest {

    private static final String REDIRECT = "http://localhost:5174/callback";
    private static final String CLIENT_ID = "student-portal";

    @Autowired MockMvc mvc;
    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lifecycle;
    @Autowired GroupLifecycleService groupLifecycle;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void upcomingCourseIsListedAndStartIsForbidden() throws Exception {
        OffsetDateTime opens = OffsetDateTime.now().plusDays(5).withNano(0);
        Fixture fx = assignedLesson("avail-future", opens);
        String token = obtainTokens("student", "student");
        String expected = "Курс откроется " + DateTimeFormatter.ofPattern("dd.MM.yyyy").format(opens);

        mvc.perform(get("/api/v1/me/courses").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.courseId=='" + fx.course.getId() + "')].availableFrom").isNotEmpty());

        mvc.perform(get("/api/v1/me/courses/" + fx.course.getId())
                        .param("groupId", fx.group.getId().toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.availableFrom").isNotEmpty())
                .andExpect(jsonPath("$.lessons[0].availableFrom").isNotEmpty());

        Map<String, Object> start = new LinkedHashMap<>();
        start.put("lessonVersionId", fx.versionId);
        start.put("groupId", fx.group.getId());
        start.put("mode", "TEST");
        start.put("renderMode", "DOM");
        start.put("clientId", UUID.randomUUID());
        mvc.perform(post("/api/v1/attempts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsBytes(start)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value(expected));
    }

    @Test
    void courseOpensWhenAvailableFromHasPassed() throws Exception {
        Fixture fx = assignedLesson("avail-open", OffsetDateTime.now().minusHours(1));
        String token = obtainTokens("student", "student");
        Map<String, Object> start = new LinkedHashMap<>();
        start.put("lessonVersionId", fx.versionId);
        start.put("groupId", fx.group.getId());
        start.put("mode", "SHOW");
        start.put("renderMode", "DOM");
        start.put("clientId", UUID.randomUUID());
        mvc.perform(post("/api/v1/attempts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsBytes(start)))
                .andExpect(status().isCreated());
    }

    private Fixture assignedLesson(String prefix, OffsetDateTime availableFrom) {
        Course course = course("Курс " + prefix);
        UUID lessonId = publishLesson(course, prefix);
        StudyGroup group = groupWithStudent(prefix, course, availableFrom);
        return new Fixture(course, group, lessonId, publishedVersionId(lessonId));
    }

    private StudyGroup groupWithStudent(String name, Course course, OffsetDateTime availableFrom) {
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
            line.setAvailableFrom(availableFrom);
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
            course.setCode(TestPackages.uniqueId("avl"));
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

    private String obtainTokens(String username, String password) throws Exception {
        Pkce pkce = Pkce.generate();
        MockHttpSession session = new MockHttpSession();
        mvc.perform(get("/as-login").session(session)).andExpect(status().isOk());
        mvc.perform(post("/as-login")
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("username", username)
                        .param("password", password));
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
        return json.path("access_token").asText();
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

    private record Fixture(Course course, StudyGroup group, UUID lessonId, UUID versionId) {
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
