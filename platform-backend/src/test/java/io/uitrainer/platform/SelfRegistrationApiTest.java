package io.uitrainer.platform;

import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.service.RegistrationRateLimiter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SelfRegistrationApiTest {

    @Autowired MockMvc mvc;
    @Autowired DemoDataInitializer demoData;
    @Autowired RegistrationRateLimiter rateLimiter;

    @BeforeEach
    void users() {
        demoData.init();
        rateLimiter.reset();
    }

    @Test
    void registerIsPublicAndRejectsDuplicate() throws Exception {
        String email = "api-" + UUID.randomUUID().toString().substring(0, 8) + "@example.ru";
        String body = """
                {"firstName":"Иван","lastName":"Петров","email":"%s","password":"secret1"}
                """.formatted(email);
        mvc.perform(post("/api/v1/public/register").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.username").value(email))
                .andExpect(jsonPath("$.email").value(email));
        mvc.perform(post("/api/v1/public/register").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("Пользователь с таким email уже зарегистрирован. Войдите в аккаунт."));
    }

    @Test
    void gmailIsRejected() throws Exception {
        mvc.perform(post("/api/v1/public/register").contentType(MediaType.APPLICATION_JSON).content("""
                        {"firstName":"Иван","lastName":"Петров","email":"user@gmail.com","password":"secret1"}
                        """))
                .andExpect(status().isBadRequest());
    }
}
