package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.*;
import io.uitrainer.platform.api.ImportUploadLimit;
import io.uitrainer.platform.api.LessonImportGuardFilter;
import io.uitrainer.platform.api.LimitedByteReader;
import io.uitrainer.platform.service.StudioTokenService;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "uitrainer.import.max-upload-size=32KB")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class StudioApiTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    LessonImportGuardFilter importGuard;
    @Autowired
    ImportUploadLimit uploadLimit;
    @Autowired
    StudioTokenService tokenService;
    @Autowired
    SystemAuthenticator systemAuthenticator;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    org.springframework.jdbc.core.JdbcTemplate jdbc;
    @Autowired
    io.uitrainer.platform.service.LessonLifecycleService lifecycle;

    private final ObjectMapper mapper = new ObjectMapper();

    private String tokenFor(String username) {
        demoData.init();
        return systemAuthenticator.withUser(username, () -> tokenService.issueToken("test", null).plainText());
    }

    /** Порт хранится на пользователе и переживает тест: сбрасываем, чтобы тесты не зависели от порядка. */
    private void resetStudioPort(String username) {
        systemAuthenticator.withSystem(() -> {
            User user = dataManager.load(User.class)
                    .query("select u from User u where u.username = :u").parameter("u", username).one();
            user.setStudioLocalPort(null);
            return dataManager.save(user);
        });
    }

    private JsonNode importZip(String token, byte[] zip, int expectedStatus) throws Exception {
        MvcResult result = mvc.perform(post("/api/lessons/import")
                        .header("Authorization", "Bearer " + token)
                        .contentType("application/zip").content(zip))
                .andExpect(status().is(expectedStatus)).andReturn();
        return mapper.readTree(result.getResponse().getContentAsByteArray());
    }

    @Test
    void importWithoutTokenIs401() throws Exception {
        mvc.perform(post("/api/lessons/import").contentType("application/zip").content(TestPackages.validZip("api-noauth", "x")))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value(LessonImportGuardFilter.UNAUTHORIZED_MESSAGE))
                .andExpect(jsonPath("$.status").value(401));
        mvc.perform(post("/api/lessons/import").header("Authorization", "Bearer uicst_wrong")
                        .contentType("application/zip").content(TestPackages.validZip("api-noauth", "x")))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value(LessonImportGuardFilter.UNAUTHORIZED_MESSAGE));
        mvc.perform(multipart("/api/lessons/import")
                        .file(new MockMultipartFile("file", "no-token.lesson.zip", "application/zip", TestPackages.validZip("api-noauth-mp", "x"))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void missingOrBadTokenDoesNotReadBody() throws Exception {
        byte[] zip = TestPackages.validZip("api-unread", "x");
        assertRejectedWithoutReadingBody(null, zip, 401);
        assertRejectedWithoutReadingBody("Bearer uicst_wrong", zip, 401);
        byte[] tooBig = new byte[(int) uploadLimit.maxBytes() + 1];
        // Неверный токен важнее размера: огромный Content-Length тоже не читаем и отвечаем 401, не 413.
        assertRejectedWithoutReadingBody("Bearer uicst_wrong", tooBig, 401);
        mvc.perform(post("/api/lessons/import").header("Authorization", "Bearer uicst_wrong")
                        .contentType("application/zip").content(tooBig))
                .andExpect(status().isUnauthorized());
        mvc.perform(multipart("/api/lessons/import")
                        .file(new MockMultipartFile("file", "big.lesson.zip", "application/zip", tooBig)))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void oversizedImportIs413WithoutReadingBody() throws Exception {
        String token = tokenFor("trainer");
        byte[] tooBig = new byte[(int) uploadLimit.maxBytes() + 1];
        assertRejectedWithoutReadingBody("Bearer " + token, tooBig, 413);

        mvc.perform(post("/api/lessons/import").header("Authorization", "Bearer " + token)
                        .contentType("application/zip").content(tooBig))
                .andExpect(status().is(413))
                .andExpect(jsonPath("$.status").value(413))
                .andExpect(jsonPath("$.error").value(uploadLimit.tooLargeMessage()));

        mvc.perform(multipart("/api/lessons/import")
                        .file(new MockMultipartFile("file", "big.lesson.zip", "application/zip", tooBig))
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().is(413))
                .andExpect(jsonPath("$.error").value(uploadLimit.tooLargeMessage()));
    }

    @Test
    void importAtExactLimitIsNot413() throws Exception {
        byte[] exact = new byte[(int) uploadLimit.maxBytes()];
        mvc.perform(post("/api/lessons/import").header("Authorization", "Bearer " + tokenFor("trainer"))
                        .contentType("application/zip").content(exact))
                .andExpect(status().isBadRequest());
    }

    @Test
    void chunkedUploadStopsAtConfiguredLimit() throws Exception {
        long max = uploadLimit.maxBytes();
        AtomicInteger pulled = new AtomicInteger();
        ServletInputStream raw = new ServletInputStream() {
            long left = max + 100;

            @Override
            public int read() {
                if (left == 0) return -1;
                left--;
                pulled.incrementAndGet();
                return 1;
            }

            @Override
            public boolean isFinished() {
                return left == 0;
            }

            @Override
            public boolean isReady() {
                return true;
            }

            @Override
            public void setReadListener(ReadListener readListener) {
            }
        };
        MockHttpServletRequest base = new MockHttpServletRequest("POST", "/api/lessons/import");
        base.setContentType("application/zip");
        base.addHeader("Authorization", "Bearer " + tokenFor("trainer"));
        HttpServletRequest request = new HttpServletRequestWrapper(base) {
            @Override
            public long getContentLengthLong() {
                return -1L;
            }

            @Override
            public int getContentLength() {
                return -1;
            }

            @Override
            public ServletInputStream getInputStream() {
                return raw;
            }
        };
        MockHttpServletResponse response = new MockHttpServletResponse();
        importGuard.doFilter(request, response, (req, res) -> LimitedByteReader.read(req.getInputStream(), Long.MAX_VALUE));
        assertThat(response.getStatus()).isEqualTo(413);
        assertThat(pulled).hasValue((int) max + 1);
        assertThat(mapper.readTree(response.getContentAsByteArray()).path("error").asText()).isEqualTo(uploadLimit.tooLargeMessage());
    }

    @Test
    void validImportStillCreatesLesson() throws Exception {
        String id = TestPackages.uniqueId("api-limit-ok");
        byte[] zip = TestPackages.validZip(id, "В пределах лимита");
        assertThat((long) zip.length).isLessThan(uploadLimit.maxBytes());
        JsonNode body = importZip(tokenFor("trainer"), zip, 201);
        assertThat(body.path("externalId").asText()).isEqualTo(id);
        assertThat(body.path("newLesson").asBoolean()).isTrue();
    }

    private void assertRejectedWithoutReadingBody(String authorization, byte[] body, int expectedStatus) throws Exception {
        MockHttpServletRequest base = new MockHttpServletRequest("POST", "/api/lessons/import");
        base.setContentType("application/zip");
        base.setContent(body);
        if (authorization != null) base.addHeader("Authorization", authorization);
        AtomicBoolean chained = new AtomicBoolean();
        HttpServletRequest request = new HttpServletRequestWrapper(base) {
            @Override
            public ServletInputStream getInputStream() {
                throw new AssertionError("тело запроса прочитано");
            }

            @Override
            public java.io.BufferedReader getReader() {
                throw new AssertionError("тело запроса прочитано");
            }

            @Override
            public java.util.Collection<jakarta.servlet.http.Part> getParts() {
                throw new AssertionError("тело запроса прочитано");
            }

            @Override
            public jakarta.servlet.http.Part getPart(String name) {
                throw new AssertionError("тело запроса прочитано");
            }
        };
        MockHttpServletResponse response = new MockHttpServletResponse();
        importGuard.doFilter(request, response, (req, res) -> chained.set(true));
        assertThat(chained).isFalse();
        assertThat(response.getStatus()).isEqualTo(expectedStatus);
        assertThat(mapper.readTree(response.getContentAsByteArray()).path("status").asInt()).isEqualTo(expectedStatus);
    }

    @Test
    void importCreatesDraftWithJsonbFilesAndStepRefs() throws Exception {
        String id = TestPackages.uniqueId("api-import");
        JsonNode body = importZip(tokenFor("trainer"), TestPackages.validZip(id, "Импорт из студии"), 201);
        assertThat(body.path("status").asText()).isEqualTo("DRAFT");
        assertThat(body.path("versionNo").asInt()).isEqualTo(1);
        assertThat(body.path("newLesson").asBoolean()).isTrue();

        Lesson lesson = systemAuthenticator.withSystem(() -> dataManager.load(Lesson.class)
                .query("select l from uic_Lesson l where l.externalId = :id").parameter("id", id)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("author", "_base").add("currentVersion", "_base")).one());
        assertThat(lesson.getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(lesson.getAuthor().getUsername()).isEqualTo("trainer");
        LessonVersion version = lesson.getCurrentVersion();
        assertThat(version.getStepCount()).isEqualTo(3);
        assertThat(version.getTrainerHtml()).isNotNull();
        assertThat(mapper.readTree(version.getContent()).path("id").asText()).isEqualTo(id);

        // lesson.json действительно лежит в JSONB: запрос по полю внутри документа
        String viaJsonb = jdbc.queryForObject("select content ->> 'id' from uic_lesson_version where id = ?", String.class, version.getId());
        assertThat(viaJsonb).isEqualTo(id);
        String columnType = jdbc.queryForObject("select data_type from information_schema.columns where table_name = 'uic_lesson_version' and column_name = 'content'", String.class);
        assertThat(columnType).isEqualTo("jsonb");

        List<StepRef> steps = systemAuthenticator.withSystem(() -> dataManager.load(StepRef.class)
                .query("select s from uic_StepRef s where s.lessonVersion.id = :v order by s.index").parameter("v", version.getId()).list());
        assertThat(steps).extracting(StepRef::getStepId).containsExactly("step-1", "step-2", "step-3");
        List<LessonAsset> assets = systemAuthenticator.withSystem(() -> dataManager.load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v").parameter("v", version.getId()).list());
        assertThat(assets).extracting(LessonAsset::getPath).contains("lesson.json", "screens/screen-1.html", "original/screen-1.png", "trainer.html");
    }

    @Test
    void hashMismatchIs400WithReadableError() throws Exception {
        String id = TestPackages.uniqueId("api-hash");
        Map<String, byte[]> files = TestPackages.lessonFiles(id, "Хэш");
        JsonNode body = importZip(tokenFor("trainer"), TestPackages.zip(id, "Хэш", files, "lesson.json", null), 400);
        assertThat(body.path("error").asText()).contains("Хэш lesson.json не совпадает с манифестом");
    }

    @Test
    void reimportCreatesNewVersion() throws Exception {
        String id = TestPackages.uniqueId("api-reimport");
        String token = tokenFor("trainer");
        importZip(token, TestPackages.validZip(id, "Версия 1"), 201);
        JsonNode second = importZip(token, TestPackages.validZip(id, "Версия 2"), 201);
        assertThat(second.path("versionNo").asInt()).isEqualTo(2);
        assertThat(second.path("newLesson").asBoolean()).isFalse();
        assertThat(second.path("title").asText()).isEqualTo("Версия 2");
        Lesson lesson = systemAuthenticator.withSystem(() -> dataManager.load(Lesson.class)
                .query("select l from uic_Lesson l where l.externalId = :id").parameter("id", id).one());
        assertThat(lesson.getStatus()).isEqualTo(LessonStatus.DRAFT);
    }

    @Test
    void reimportOfPublishedLessonKeepsItPublished() throws Exception {
        String id = TestPackages.uniqueId("api-reimport-pub");
        String token = tokenFor("trainer");
        importZip(token, TestPackages.validZip(id, "Версия 1"), 201);
        Lesson lesson = systemAuthenticator.withSystem(() -> dataManager.load(Lesson.class)
                .query("select l from uic_Lesson l where l.externalId = :id").parameter("id", id).one());
        systemAuthenticator.withUser("trainer", () -> lifecycle.transition(lesson.getId(), LessonStatus.PUBLISHED, null));
        JsonNode second = importZip(token, TestPackages.validZip(id, "Версия 2"), 201);
        assertThat(second.path("status").asText()).isEqualTo("PUBLISHED");
        Lesson again = systemAuthenticator.withSystem(() -> dataManager.load(Lesson.class)
                .query("select l from uic_Lesson l where l.externalId = :id").parameter("id", id)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("currentVersion", "_base").add("publishedVersion", "_base")).one());
        assertThat(again.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(again.getPublishedVersion().getVersionNo()).isEqualTo(1);
        assertThat(again.getCurrentVersion().getVersionNo()).isEqualTo(2);
        assertThat(again.getTitle()).isEqualTo("Версия 1");
    }

    @Test
    void multipartUploadWorks() throws Exception {
        String id = TestPackages.uniqueId("api-multipart");
        mvc.perform(multipart("/api/lessons/import")
                        .file(new MockMultipartFile("file", id + ".lesson.zip", "application/zip", TestPackages.validZip(id, "Multipart")))
                        .header("Authorization", "Bearer " + tokenFor("trainer")))
                .andExpect(status().isCreated());
    }

    @Test
    void anotherTrainerCannotOverwriteLessonAndStudentCannotImport() throws Exception {
        String id = TestPackages.uniqueId("api-owner");
        importZip(tokenFor("trainer"), TestPackages.validZip(id, "Чужой"), 201);
        JsonNode denied = importZip(tokenFor("trainer2"), TestPackages.validZip(id, "Перехват"), 403);
        assertThat(denied.path("error").asText()).contains("другому автору");
        importZip(tokenFor("student"), TestPackages.validZip(TestPackages.uniqueId("api-student"), "Нет"), 403);
    }

    @Test
    void revokedTokenIsRejected() throws Exception {
        demoData.init();
        StudioTokenService.IssuedToken issued = systemAuthenticator.withUser("trainer", () -> tokenService.issueToken("revoke", null));
        systemAuthenticator.withUser("trainer", () -> {
            tokenService.revoke(issued.token().getId());
            return null;
        });
        importZip(issued.plainText(), TestPackages.validZip(TestPackages.uniqueId("api-revoked"), "x"), 401);
    }

    @Test
    void ticketIsExchangedOnceForWorkingToken() throws Exception {
        demoData.init();
        resetStudioPort("trainer");
        Course course = systemAuthenticator.withSystem(() -> dataManager.load(Course.class)
                .query("select c from uic_Course c where c.code = :c").parameter("c", DemoDataInitializer.DEMO_COURSE_CODE).one());
        String ticket = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(course.getId()));
        MvcResult result = mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("trainer"))
                .andExpect(jsonPath("$.displayName").value("Тренер Иванова"))
                .andExpect(jsonPath("$.courseId").value(course.getId().toString()))
                .andReturn();
        String token = mapper.readTree(result.getResponse().getContentAsByteArray()).path("token").asText();
        User owner = systemAuthenticator.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", "trainer").one());
        assertThat(owner.getStudioLocalPort()).isNull();
        assertThat(token).startsWith("uicst_");
        mvc.perform(get("/api/studio/whoami").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("trainer"))
                .andExpect(jsonPath("$.displayName").value("Тренер Иванова"));
        mvc.perform(post("/api/studio/exchange").contentType("application/json").content("{\"ticket\":\"" + ticket + "\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("уже использован")));

        String id = TestPackages.uniqueId("api-course");
        mvc.perform(post("/api/lessons/import").header("Authorization", "Bearer " + token)
                        .header("X-Course-Id", course.getId().toString())
                        .contentType("application/zip").content(TestPackages.validZip(id, "С курсом")))
                .andExpect(status().isCreated());
        Lesson lesson = systemAuthenticator.withSystem(() -> dataManager.load(Lesson.class)
                .query("select l from uic_Lesson l where l.externalId = :id").parameter("id", id)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("course", "_base")).one());
        assertThat(lesson.getCourse().getId()).isEqualTo(course.getId());
    }

    @Test
    void exchangeStoresStudioPortOnUser() throws Exception {
        demoData.init();
        resetStudioPort("trainer");
        String ticket = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket + "\",\"port\":45001}"))
                .andExpect(status().isOk());
        User owner = systemAuthenticator.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", "trainer").one());
        assertThat(owner.getStudioLocalPort()).isEqualTo(45001);
    }

    @Test
    void exchangeReusesExistingTokenAndNamesDevice() throws Exception {
        demoData.init();
        String device = "api-device-" + UUID.randomUUID().toString().substring(0, 8);
        String ticket1 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        MvcResult first = mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket1 + "\",\"deviceName\":\"" + device + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String token = mapper.readTree(first.getResponse().getContentAsByteArray()).path("token").asText();
        List<StudioToken> named = tokensNamed("trainer", "Студия (" + device + ")");
        assertThat(named).hasSize(1);

        String ticket2 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        MvcResult reused = mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket2 + "\",\"deviceName\":\"" + device + "\",\"existingToken\":\"" + token + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(mapper.readTree(reused.getResponse().getContentAsByteArray()).path("token").asText()).isEqualTo(token);
        assertThat(tokensNamed("trainer", "Студия (" + device + ")")).hasSize(1);

        String ticket3 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        MvcResult viaHeader = mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .header("Authorization", "Bearer " + token)
                        .content("{\"ticket\":\"" + ticket3 + "\",\"deviceName\":\"" + device + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(mapper.readTree(viaHeader.getResponse().getContentAsByteArray()).path("token").asText()).isEqualTo(token);
        assertThat(tokensNamed("trainer", "Студия (" + device + ")")).hasSize(1);
    }

    @Test
    void exchangeDoesNotReuseAnotherUsersToken() throws Exception {
        demoData.init();
        String trainerToken = tokenFor("trainer");
        String ticket = systemAuthenticator.withUser("trainer2", () -> tokenService.issueTicket(null));
        MvcResult result = mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket + "\",\"existingToken\":\"" + trainerToken + "\",\"deviceName\":\"other-user-pc\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("trainer2"))
                .andReturn();
        String issued = mapper.readTree(result.getResponse().getContentAsByteArray()).path("token").asText();
        assertThat(issued).isNotEqualTo(trainerToken);
        mvc.perform(get("/api/studio/whoami").header("Authorization", "Bearer " + trainerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("trainer"));
        mvc.perform(get("/api/studio/whoami").header("Authorization", "Bearer " + issued))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("trainer2"));
    }

    @Test
    void exchangeReplacesPreviousTokenForSameDevice() throws Exception {
        demoData.init();
        String device = "replace-" + UUID.randomUUID().toString().substring(0, 8);
        String ticket1 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        String first = mapper.readTree(mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket1 + "\",\"deviceName\":\"" + device + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).path("token").asText();
        String ticket2 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        String second = mapper.readTree(mvc.perform(post("/api/studio/exchange").contentType("application/json")
                        .content("{\"ticket\":\"" + ticket2 + "\",\"deviceName\":\"" + device + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).path("token").asText();
        assertThat(second).isNotEqualTo(first);
        mvc.perform(get("/api/studio/whoami").header("Authorization", "Bearer " + first))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/studio/whoami").header("Authorization", "Bearer " + second))
                .andExpect(status().isOk());
        assertThat(tokensNamed("trainer", "Студия (" + device + ")")).hasSize(1);
    }

    private List<StudioToken> tokensNamed(String username, String name) {
        return systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.owner.username = :u and t.name = :n")
                .parameter("u", username).parameter("n", name).list());
    }
}
