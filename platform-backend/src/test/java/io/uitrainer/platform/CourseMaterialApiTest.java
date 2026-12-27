package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.FileRef;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CourseMaterialService;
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

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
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
class CourseMaterialApiTest {

    private static final String REDIRECT = "http://localhost:5174/callback";
    private static final String CLIENT_ID = "student-portal";

    @Autowired MockMvc mvc;
    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;
    @Autowired CourseMaterialService materials;
    @Autowired FileStorageLocator fileStorageLocator;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lifecycle;
    @Autowired GroupLifecycleService groupLifecycle;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void publicCourseMaterialIsDownloadableAnonymouslyWithSafeHeaders() throws Exception {
        Course course = publishedCourse("mat-pub", true);
        CourseMaterial pdf = saveFile(course, "Памятка", "pamyatka.pdf", "application/pdf", "%PDF-1.4");
        saveLink(course, "НПА", "https://example.test/npa");

        mvc.perform(get("/api/v1/public/courses/" + course.getId()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.materials.length()").value(2))
                .andExpect(jsonPath("$.materials[0].title").value("Памятка"))
                .andExpect(jsonPath("$.materials[0].type").value("FILE"))
                .andExpect(jsonPath("$.materials[1].type").value("LINK"));

        mvc.perform(get("/api/public/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, org.hamcrest.Matchers.containsString("inline")))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, org.hamcrest.Matchers.containsString("filename*=")));

        CourseMaterial zip = saveFile(course, "Архив", "pack.zip", "application/zip", "PK");
        mvc.perform(get("/api/v1/public/courses/" + course.getId() + "/materials/" + zip.getId() + "/download"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, org.hamcrest.Matchers.containsString("attachment")));
    }

    @Test
    void privateCourseMaterialIsHiddenFromAnonymousAndUnenrolledStudent() throws Exception {
        Course course = publishedCourse("mat-priv", false);
        CourseMaterial pdf = saveFile(course, "Закрытый файл", "closed.pdf", "application/pdf", "%PDF");
        String studentToken = obtainTokens("student", "student").accessToken;
        String trainerToken = obtainTokens("trainer", "trainer").accessToken;

        mvc.perform(get("/api/public/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download"))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/portal/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/portal/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + studentToken))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/portal/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + trainerToken))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"));
    }

    @Test
    void enrolledStudentCanDownloadPrivateCourseMaterial() throws Exception {
        Course course = publishedCourse("mat-enrolled", false);
        CourseMaterial pdf = saveFile(course, "Для группы", "group.pdf", "application/pdf", "%PDF");
        StudyGroup group = groupWithStudent("mat-enrolled", course);
        String token = obtainTokens("student", "student").accessToken;

        mvc.perform(get("/api/v1/me/courses/" + course.getId())
                        .param("groupId", group.getId().toString())
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.materials[0].title").value("Для группы"))
                .andExpect(jsonPath("$.materials[0].downloadUrl").value(
                        "/api/portal/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download"));

        mvc.perform(get("/api/portal/courses/" + course.getId() + "/materials/" + pdf.getId() + "/download")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, org.hamcrest.Matchers.containsString("inline")));
    }

    private Course publishedCourse(String prefix, boolean publicAccess) {
        Course course = auth.withUser("trainer", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId(prefix));
            created.setTitle("Курс " + prefix);
            created.setOwner(user("trainer"));
            created.setPublicAccess(publicAccess);
            created.setContainsSensitiveData(false);
            created.setStatus(CourseStatus.PUBLISHED);
            return dataManager.save(created);
        });
        auth.withUser("trainer", () -> {
            UUID lessonId = importService.importPackage(
                    TestPackages.validZip(TestPackages.uniqueId(prefix), prefix), course.getId(), "test")
                    .lesson().getId();
            lifecycle.transition(lessonId, LessonStatus.PUBLISHED, null);
            return lessonId;
        });
        return course;
    }

    private CourseMaterial saveFile(Course course, String title, String fileName, String mime, String content) {
        return auth.withUser("trainer", () -> {
            FileRef ref = fileStorageLocator.getDefault()
                    .saveStream(fileName, new ByteArrayInputStream(content.getBytes(StandardCharsets.UTF_8)));
            CourseMaterial material = dataManager.create(CourseMaterial.class);
            material.setCourse(course);
            material.setType(CourseMaterialType.FILE);
            material.setTitle(title);
            material.setFileRef(ref);
            material.setFileName(fileName);
            material.setContentType(mime);
            return materials.save(material);
        });
    }

    private void saveLink(Course course, String title, String url) {
        auth.withUser("trainer", () -> {
            CourseMaterial material = dataManager.create(CourseMaterial.class);
            material.setCourse(course);
            material.setType(CourseMaterialType.LINK);
            material.setTitle(title);
            material.setExternalUrl(url);
            return materials.save(material);
        });
    }

    private StudyGroup groupWithStudent(String name, Course course) {
        return auth.withUser("trainer", () -> {
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName(name + "-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(user("trainer"));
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
            member.setStudent(user("student"));
            dataManager.save(member);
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
        mvc.perform(post("/as-login")
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("username", username)
                        .param("password", password))
                .andReturn();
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
