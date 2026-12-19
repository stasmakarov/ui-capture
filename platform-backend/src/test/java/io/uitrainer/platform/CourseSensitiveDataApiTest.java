package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CourseConfidentiality;
import io.uitrainer.platform.service.StudioTokenService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class CourseSensitiveDataApiTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    StudioTokenService tokenService;
    @Autowired
    SystemAuthenticator systemAuthenticator;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    JdbcTemplate jdbc;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void migrationAddsNullableContainsSensitiveDataColumn() {
        String dataType = jdbc.queryForObject(
                "select data_type from information_schema.columns where table_name = 'uic_course' and column_name = 'contains_sensitive_data'",
                String.class);
        String nullable = jdbc.queryForObject(
                "select is_nullable from information_schema.columns where table_name = 'uic_course' and column_name = 'contains_sensitive_data'",
                String.class);
        assertThat(dataType).isEqualTo("boolean");
        assertThat(nullable).isEqualTo("YES");
    }

    @Test
    void entityMapsContainsSensitiveDataAndKeepsLegacyNull() {
        Course saved = systemAuthenticator.withUser("trainer", () -> {
            User owner = dataManager.load(User.class).query("select u from User u where u.username = :u")
                    .parameter("u", "trainer").one();
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("sens"));
            course.setTitle("Курс с признаком");
            course.setOwner(owner);
            course.setSharing(CourseSharing.NONE);
            course.setContainsSensitiveData(true);
            return dataManager.save(course);
        });
        Course loaded = systemAuthenticator.withSystem(() -> dataManager.load(Course.class).id(saved.getId()).one());
        assertThat(loaded.getContainsSensitiveData()).isTrue();

        UUID legacyId = UUID.randomUUID();
        UUID ownerId = systemAuthenticator.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", "trainer").one().getId());
        jdbc.update(
                "insert into uic_course (id, version, title, code, sharing, owner_id, contains_sensitive_data) values (?, 1, ?, ?, 'NONE', ?, null)",
                legacyId, "Старый курс", TestPackages.uniqueId("legacy"), ownerId);
        Boolean stored = jdbc.queryForObject(
                "select contains_sensitive_data from uic_course where id = ?", Boolean.class, legacyId);
        assertThat(stored).isNull();
        Course legacy = systemAuthenticator.withSystem(() -> dataManager.load(Course.class).id(legacyId).one());
        assertThat(legacy.getContainsSensitiveData()).isNull();
    }

    @Test
    void createAndUpdateRequireContainsSensitiveData() throws Exception {
        String token = tokenFor("trainer");
        mvc.perform(post("/api/courses").header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("{\"title\":\"Без ответа\",\"code\":\"" + TestPackages.uniqueId("need") + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(CourseConfidentiality.REQUIRED_MESSAGE));

        mvc.perform(post("/api/courses").header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("{\"title\":\"Пусто\",\"code\":\"" + TestPackages.uniqueId("null") + "\",\"containsSensitiveData\":null}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(CourseConfidentiality.REQUIRED_MESSAGE));

        String code = TestPackages.uniqueId("ok");
        MvcResult created = mvc.perform(post("/api/courses").header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("{\"title\":\"Новый курс\",\"code\":\"" + code + "\",\"containsSensitiveData\":false}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.containsSensitiveData").value(false))
                .andExpect(jsonPath("$.code").value(code))
                .andReturn();
        String id = mapper.readTree(created.getResponse().getContentAsByteArray()).path("id").asText();

        mvc.perform(put("/api/courses/" + id).header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("{\"title\":\"Новый курс\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(CourseConfidentiality.REQUIRED_MESSAGE));

        mvc.perform(put("/api/courses/" + id).header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("{\"title\":\"Новый курс\",\"containsSensitiveData\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.containsSensitiveData").value(true));

        mvc.perform(get("/api/courses/" + id).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.containsSensitiveData").value(true));
        mvc.perform(get("/api/studio/courses/" + id).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.containsSensitiveData").value(true));
    }

    @Test
    void listAndStudioEndpointsReturnNullableFlagForLegacyCourse() throws Exception {
        UUID legacyId = UUID.randomUUID();
        UUID ownerId = systemAuthenticator.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", "trainer").one().getId());
        String code = TestPackages.uniqueId("leg");
        jdbc.update(
                "insert into uic_course (id, version, title, code, sharing, owner_id, contains_sensitive_data) values (?, 1, ?, ?, 'NONE', ?, null)",
                legacyId, "Наследованный курс", code, ownerId);

        String token = tokenFor("trainer");
        mvc.perform(get("/api/courses/" + legacyId).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.containsSensitiveData").value(org.hamcrest.Matchers.nullValue()));

        MvcResult list = mvc.perform(get("/api/studio/courses").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode courses = mapper.readTree(list.getResponse().getContentAsByteArray());
        JsonNode found = null;
        for (JsonNode course : courses) {
            if (legacyId.toString().equals(course.path("id").asText())) {
                found = course;
                break;
            }
        }
        assertThat(found).isNotNull();
        assertThat(found.get("containsSensitiveData").isNull()).isTrue();

        mvc.perform(put("/api/courses/" + legacyId).header("Authorization", "Bearer " + token)
                        .contentType("application/json")
                        .content("{\"containsSensitiveData\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.containsSensitiveData").value(false));
    }

    @Test
    void exchangeReturnsCourseContainsSensitiveData() throws Exception {
        Course course = systemAuthenticator.withSystem(() -> dataManager.load(Course.class)
                .query("select c from uic_Course c where c.code = :c").parameter("c", DemoDataInitializer.DEMO_COURSE_CODE).one());
        String ticket = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(course.getId()));
        mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courseId").value(course.getId().toString()))
                .andExpect(jsonPath("$.containsSensitiveData").value(course.getContainsSensitiveData()));
    }

    private String tokenFor(String username) {
        return systemAuthenticator.withUser(username, () -> tokenService.issueToken("course-sensitive", null).plainText());
    }
}
