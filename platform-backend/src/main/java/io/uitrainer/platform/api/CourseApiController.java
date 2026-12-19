package io.uitrainer.platform.api;

import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.CourseCatalogService;
import io.uitrainer.platform.service.StudioTokenService;
import io.uitrainer.platform.service.ValidationException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Optional;
import java.util.UUID;

/**
 * REST курсов для студии. Авторизация — Bearer-токен студии.
 * {@code containsSensitiveData} обязателен при создании и сохранении; в ответе может быть {@code null} у старых курсов.
 */
@RestController
@RequestMapping("/api")
public class CourseApiController {

    private final StudioTokenService tokenService;
    private final CourseCatalogService courses;
    private final SystemAuthenticator systemAuthenticator;

    public CourseApiController(StudioTokenService tokenService, CourseCatalogService courses,
                               SystemAuthenticator systemAuthenticator) {
        this.tokenService = tokenService;
        this.courses = courses;
        this.systemAuthenticator = systemAuthenticator;
    }

    public record CourseWriteRequest(String title, String code, String description, Boolean containsSensitiveData) {
        CourseCatalogService.CourseWrite toWrite() {
            return new CourseCatalogService.CourseWrite(title, code, description, containsSensitiveData);
        }
    }

    @GetMapping({"/courses", "/studio/courses"})
    public ResponseEntity<?> list(HttpServletRequest request) {
        return withUser(request, username -> ResponseEntity.ok(courses.listEditable()));
    }

    @GetMapping({"/courses/{id}", "/studio/courses/{id}"})
    public ResponseEntity<?> detail(@PathVariable("id") String id, HttpServletRequest request) {
        return withUser(request, username -> {
            UUID courseId = parseId(id);
            if (courseId == null) {
                return ApiJson.error(HttpStatus.BAD_REQUEST, "Некорректный идентификатор курса");
            }
            return ResponseEntity.ok(courses.getEditable(courseId));
        });
    }

    @PostMapping("/courses")
    public ResponseEntity<?> create(@RequestBody(required = false) CourseWriteRequest body, HttpServletRequest request) {
        return withUser(request, username -> ResponseEntity.status(HttpStatus.CREATED)
                .body(courses.create(body == null ? null : body.toWrite())));
    }

    @PutMapping("/courses/{id}")
    public ResponseEntity<?> update(@PathVariable("id") String id, @RequestBody(required = false) CourseWriteRequest body,
                                    HttpServletRequest request) {
        return withUser(request, username -> {
            UUID courseId = parseId(id);
            if (courseId == null) {
                return ApiJson.error(HttpStatus.BAD_REQUEST, "Некорректный идентификатор курса");
            }
            return ResponseEntity.ok(courses.update(courseId, body == null ? null : body.toWrite()));
        });
    }

    private ResponseEntity<?> withUser(HttpServletRequest request, UserCall call) {
        Optional<String> username = systemAuthenticator.withSystem(
                () -> tokenService.authenticate(LessonImportGuardFilter.bearer(request)));
        if (username.isEmpty()) {
            return ApiJson.error(HttpStatus.UNAUTHORIZED, LessonImportGuardFilter.UNAUTHORIZED_MESSAGE);
        }
        try {
            return systemAuthenticator.withUser(username.get(), () -> call.run(username.get()));
        } catch (ValidationException e) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (AccessException e) {
            HttpStatus status = "Курс не найден".equals(e.getMessage()) ? HttpStatus.NOT_FOUND : HttpStatus.FORBIDDEN;
            return ApiJson.error(status, e.getMessage());
        }
    }

    private static UUID parseId(String id) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @FunctionalInterface
    private interface UserCall {
        ResponseEntity<?> run(String username);
    }
}
