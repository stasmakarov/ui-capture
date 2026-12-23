package io.uitrainer.platform.api;

import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.lang.Nullable;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * REST для студии.
 * POST /api/lessons/import — .lesson.zip (тело application/zip или multipart поле file), Bearer-токен студии.
 * Токен проверяется до чтения тела. Размер ограничен {@code uitrainer.import.max-upload-size} (по умолчанию 300 МБ).
 * POST /api/studio/exchange — обмен одноразового тикета на токен студии.
 * GET  /api/studio/whoami — проверка токена.
 */
@RestController
@RequestMapping("/api")
public class StudioApiController {

    private final StudioTokenService tokenService;
    private final LessonImportService importService;
    private final SystemAuthenticator systemAuthenticator;
    private final ImportUploadLimit uploadLimit;

    public StudioApiController(StudioTokenService tokenService, LessonImportService importService,
                               SystemAuthenticator systemAuthenticator, ImportUploadLimit uploadLimit) {
        this.tokenService = tokenService;
        this.importService = importService;
        this.systemAuthenticator = systemAuthenticator;
        this.uploadLimit = uploadLimit;
    }

    @PostMapping(value = "/lessons/import", consumes = {"application/zip", "application/x-zip-compressed", MediaType.APPLICATION_OCTET_STREAM_VALUE})
    public ResponseEntity<Map<String, Object>> importRaw(HttpServletRequest request) {
        Optional<String> username = authenticated(request);
        if (username.isEmpty()) return unauthorized();
        if (request.getContentLengthLong() > uploadLimit.maxBytes()) return tooLarge();
        try {
            return doImport(LimitedByteReader.read(request.getInputStream(), uploadLimit.maxBytes()), username.get(), request);
        } catch (UploadTooLargeException e) {
            return tooLarge();
        } catch (IOException e) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, "Не удалось прочитать пакет");
        }
    }

    @PostMapping(value = "/lessons/import", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> importMultipart(@RequestParam("file") MultipartFile file, HttpServletRequest request) {
        Optional<String> username = authenticated(request);
        if (username.isEmpty()) return unauthorized();
        if (file.getSize() > uploadLimit.maxBytes() || request.getContentLengthLong() > uploadLimit.maxBytes()) return tooLarge();
        byte[] body;
        try (InputStream in = file.getInputStream()) {
            body = LimitedByteReader.read(in, uploadLimit.maxBytes());
        } catch (UploadTooLargeException e) {
            return tooLarge();
        } catch (IOException e) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, "Не удалось прочитать пакет");
        }
        return doImport(body, username.get(), request);
    }

    private Optional<String> authenticated(HttpServletRequest request) {
        Object preset = request.getAttribute(LessonImportGuardFilter.AUTHENTICATED_USER);
        if (preset instanceof String username && !username.isBlank()) return Optional.of(username);
        return systemAuthenticator.withSystem(() -> tokenService.authenticate(LessonImportGuardFilter.bearer(request)));
    }

    private ResponseEntity<Map<String, Object>> unauthorized() {
        return ApiJson.error(HttpStatus.UNAUTHORIZED, LessonImportGuardFilter.UNAUTHORIZED_MESSAGE);
    }

    private ResponseEntity<Map<String, Object>> tooLarge() {
        return ApiJson.error(HttpStatus.PAYLOAD_TOO_LARGE, uploadLimit.tooLargeMessage());
    }

    private ResponseEntity<Map<String, Object>> doImport(byte[] body, String username, HttpServletRequest request) {
        UUID courseId;
        try {
            courseId = courseId(request);
        } catch (IllegalArgumentException e) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, "Некорректный идентификатор курса");
        }
        try {
            ImportResult result = systemAuthenticator.withUser(username,
                    () -> importService.importPackage(body, courseId, request.getHeader("X-Studio-Version")));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("lessonId", result.lesson().getId());
            out.put("externalId", result.lesson().getExternalId());
            out.put("title", result.lesson().getTitle());
            out.put("status", result.lesson().getStatus().getId());
            out.put("versionId", result.version().getId());
            out.put("versionNo", result.version().getVersionNo());
            out.put("newLesson", result.newLesson());
            out.put("url", "/lessons/" + result.lesson().getId());
            return ResponseEntity.status(HttpStatus.CREATED).body(out);
        } catch (PackageException e) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (AccessException e) {
            return ApiJson.error(HttpStatus.FORBIDDEN, e.getMessage());
        }
    }

    public record ExchangeRequest(String ticket, Integer port, String deviceName, String existingToken) {
    }

    @PostMapping("/studio/exchange")
    public ResponseEntity<Map<String, Object>> exchange(@RequestBody(required = false) ExchangeRequest body,
                                                        HttpServletRequest request) {
        try {
            String existingToken = existingToken(body, request);
            StudioTokenService.Exchange exchange = systemAuthenticator.withSystem(() ->
                    tokenService.exchangeTicket(
                            body == null ? null : body.ticket(),
                            body == null ? null : body.port(),
                            body == null ? null : body.deviceName(),
                            existingToken));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("token", exchange.token());
            out.put("username", exchange.username());
            out.put("displayName", exchange.displayName());
            out.put("courseId", exchange.courseId());
            out.put("courseTitle", exchange.courseTitle());
            out.put("containsSensitiveData", exchange.containsSensitiveData());
            out.put("expiresAt", exchange.expiresAt() == null ? null : exchange.expiresAt().toString());
            return ResponseEntity.ok(out);
        } catch (AccessException e) {
            return ApiJson.error(HttpStatus.FORBIDDEN, e.getMessage());
        }
    }

    @GetMapping("/studio/launch-status")
    public ResponseEntity<Map<String, Object>> launchStatus(@RequestParam("ticket") String ticket) {
        StudioTokenService.LaunchStatus status = systemAuthenticator.withSystem(() -> tokenService.launchStatus(ticket));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("known", status.known());
        out.put("used", status.used());
        out.put("expired", status.expired());
        return ResponseEntity.ok(out);
    }

    @GetMapping("/studio/whoami")
    public ResponseEntity<Map<String, Object>> whoami(HttpServletRequest request) {
        Optional<StudioTokenService.Identity> identity = systemAuthenticator.withSystem(() -> tokenService.identify(LessonImportGuardFilter.bearer(request)));
        if (identity.isEmpty()) return ApiJson.error(HttpStatus.UNAUTHORIZED, "Токен студии недействителен или отозван");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("username", identity.get().username());
        out.put("displayName", identity.get().displayName());
        return ResponseEntity.ok(out);
    }

    private static String existingToken(@Nullable ExchangeRequest body, HttpServletRequest request) {
        if (body != null && body.existingToken() != null && !body.existingToken().isBlank()) {
            return body.existingToken().trim();
        }
        return LessonImportGuardFilter.bearer(request);
    }

    private static UUID courseId(HttpServletRequest request) {
        String value = request.getHeader("X-Course-Id");
        if (value == null || value.isBlank()) value = request.getParameter("course");
        return value == null || value.isBlank() ? null : UUID.fromString(value.trim());
    }

}
