package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.StudyGroupInvite;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.RegistrationRateLimiter;
import io.uitrainer.platform.service.StudyGroupInviteService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@DirtiesContext(classMode = DirtiesContext.ClassMode.BEFORE_CLASS)
class StudyGroupInviteApiTest {

    private static final String REDIRECT = "http://localhost:5174/callback";
    private static final String CLIENT_ID = "student-portal";

    @Autowired MockMvc mvc;
    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;
    @Autowired GroupLifecycleService groupLifecycle;
    @Autowired StudyGroupInviteService invites;
    @Autowired RegistrationRateLimiter rateLimiter;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
        rateLimiter.reset();
    }

    @Test
    void publicPreviewAndAuthenticatedJoin() throws Exception {
        StudyGroup group = activeGroup("api-invite");
        StudyGroupInvite invite = auth.withUser("trainer", () -> invites.create(group.getId(), null, null));

        mvc.perform(get("/api/v1/public/invites/" + invite.getCode().toLowerCase()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.valid").value(true))
                .andExpect(jsonPath("$.groupName").value(group.getName()))
                .andExpect(jsonPath("$.courseCount").value(1));

        mvc.perform(post("/api/v1/me/invites/" + invite.getCode() + "/join"))
                .andExpect(status().isUnauthorized());

        String token = obtainTokens("student", "student").accessToken;
        mvc.perform(post("/api/v1/me/invites/" + invite.getCode() + "/join")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.groupId").value(group.getId().toString()))
                .andExpect(jsonPath("$.created").value(true));

        mvc.perform(post("/api/v1/me/invites/" + invite.getCode() + "/join")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alreadyMember").value(true))
                .andExpect(jsonPath("$.created").value(false));
    }

    @Test
    void registerWithInviteJoinsGroup() throws Exception {
        StudyGroup group = activeGroup("api-reg");
        StudyGroupInvite invite = auth.withUser("trainer", () -> invites.create(group.getId(), null, null));
        String email = "api-inv-" + UUID.randomUUID().toString().substring(0, 8) + "@example.ru";
        mvc.perform(post("/api/v1/public/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"firstName":"Иван","lastName":"Петров","email":"%s","password":"secret1","inviteCode":"%s"}
                                """.formatted(email, invite.getCode())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.groupJoined").value(true))
                .andExpect(jsonPath("$.groupName").value(group.getName()));
    }

    @Test
    void revokedInvitePreviewIsSafe() throws Exception {
        StudyGroup group = activeGroup("api-rev");
        StudyGroupInvite invite = auth.withUser("trainer", () -> invites.create(group.getId(), null, null));
        auth.withUser("trainer", () -> invites.revoke(group.getId()));
        mvc.perform(get("/api/v1/public/invites/" + invite.getCode()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.valid").value(false))
                .andExpect(jsonPath("$.reason").value("REVOKED"))
                .andExpect(jsonPath("$.groupName").value(group.getName()));
    }

    private StudyGroup activeGroup(String prefix) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("apiinv"));
            course.setTitle("Курс " + prefix);
            course.setOwner(user("trainer"));
            course.setStatus(CourseStatus.PUBLISHED);
            course.setContainsSensitiveData(false);
            course = dataManager.save(course);

            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName(prefix + "-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(user("trainer"));
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            group = dataManager.save(group);

            GroupCourse line = dataManager.create(GroupCourse.class);
            line.setGroup(group);
            line.setCourse(course);
            line.setSortOrder(1);
            dataManager.save(line);
            return groupLifecycle.activate(group.getId());
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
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
        org.assertj.core.api.Assertions.assertThat(login.getResponse().getStatus()).isIn(302, 200);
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
        org.assertj.core.api.Assertions.assertThat(location)
                .as("authorize redirect: %s body=%s", location, authorize.getResponse().getContentAsString())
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
        return new TokenPair(json.path("access_token").asText());
    }

    private static String queryParam(String location, String name) {
        URI uri = URI.create(location);
        String query = uri.getRawQuery();
        for (String part : query.split("&")) {
            String[] kv = part.split("=", 2);
            if (kv.length == 2 && name.equals(URLDecoder.decode(kv[0], StandardCharsets.UTF_8))) {
                return URLDecoder.decode(kv[1], StandardCharsets.UTF_8);
            }
        }
        throw new IllegalStateException("Нет параметра " + name);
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
