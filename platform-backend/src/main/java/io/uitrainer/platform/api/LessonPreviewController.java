package io.uitrainer.platform.api;

import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AssetSignatureService;
import io.uitrainer.platform.service.LessonPreviewService;
import io.uitrainer.platform.service.ValidationException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.InputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * Предпросмотр урока по короткоживущему токену: без JWT ученика и без записи попыток.
 */
@RestController
@RequestMapping("/api/preview")
public class LessonPreviewController {

    private final LessonPreviewService preview;

    public LessonPreviewController(LessonPreviewService preview) {
        this.preview = preview;
    }

    @GetMapping("/{token}")
    public ResponseEntity<?> metadata(@PathVariable("token") String token) {
        return ok(() -> preview.metadata(token));
    }

    @GetMapping("/{token}/versions/{versionId}/content")
    public ResponseEntity<?> content(@PathVariable("token") String token,
                                     @PathVariable("versionId") String versionId) {
        try {
            LessonVersion version = preview.requirePreviewVersion(token, parseId(versionId, "версии"));
            String etag = version.getContentSha256() == null || version.getContentSha256().isBlank()
                    ? "\"" + version.getId() + "\""
                    : "\"" + version.getContentSha256() + "\"";
            return ResponseEntity.ok()
                    .eTag(etag)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(version.getContent());
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    @GetMapping("/{token}/versions/{versionId}/lesson.json")
    public ResponseEntity<?> lessonJson(@PathVariable("token") String token,
                                        @PathVariable("versionId") String versionId) {
        return content(token, versionId);
    }

    @GetMapping("/{token}/versions/{versionId}/files/{*path}")
    public ResponseEntity<?> file(@PathVariable("token") String token,
                                  @PathVariable("versionId") String versionId,
                                  @PathVariable("path") String path,
                                  HttpServletRequest request) {
        try {
            UUID id = parseId(versionId, "версии");
            preview.requirePreviewVersion(token, id);
            String requestUri = request.getRequestURI();
            if (requestUri != null && (requestUri.contains("..") || requestUri.contains("\\"))) {
                throw new ValidationException("Некорректный путь файла");
            }
            AssetSignatureService signatures = preview.signatures();
            signatures.rejectTraversal(path == null ? "" : path);
            String rawPath = signatures.normalizePath(path == null ? "" : path);
            LessonAsset asset = preview.loadAsset(token, id, rawPath);
            if (asset == null) {
                return ApiJson.error(HttpStatus.NOT_FOUND, "Файл не найден");
            }
            InputStream stream = preview.openAsset(asset);
            MediaType mediaType;
            try {
                mediaType = MediaType.parseMediaType(preview.contentType(asset));
            } catch (Exception e) {
                mediaType = MediaType.APPLICATION_OCTET_STREAM;
            }
            return ResponseEntity.ok()
                    .contentType(mediaType)
                    .cacheControl(CacheControl.maxAge(60, TimeUnit.SECONDS).cachePrivate())
                    .body(new InputStreamResource(stream));
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    private ResponseEntity<?> ok(SupplierWithError call) {
        try {
            return ResponseEntity.ok(call.get());
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    private ResponseEntity<Map<String, Object>> error(RuntimeException e) {
        if (e instanceof ValidationException) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        if (e instanceof AccessException) {
            HttpStatus status = e.getMessage() != null && e.getMessage().contains("не найден")
                    ? HttpStatus.NOT_FOUND : HttpStatus.FORBIDDEN;
            return ApiJson.error(status, e.getMessage());
        }
        throw e;
    }

    private static UUID parseId(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new ValidationException("Не задан идентификатор " + label);
        }
        try {
            return UUID.fromString(value.trim());
        } catch (IllegalArgumentException e) {
            throw new ValidationException("Некорректный идентификатор " + label);
        }
    }

    @FunctionalInterface
    private interface SupplierWithError {
        Object get();
    }
}
