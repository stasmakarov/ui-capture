package io.uitrainer.platform.api;

import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AssetSignatureService;
import io.uitrainer.platform.service.PublicCatalogService;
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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.InputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * Публичный каталог без входа: только GET {@code /api/v1/public/**}.
 */
@RestController
@RequestMapping("/api/v1/public")
public class PublicCatalogController {

    private final PublicCatalogService catalog;
    private final AssetSignatureService signatures;

    public PublicCatalogController(PublicCatalogService catalog, AssetSignatureService signatures) {
        this.catalog = catalog;
        this.signatures = signatures;
    }

    @GetMapping("/courses")
    public ResponseEntity<?> courses() {
        return ok(catalog::listCourses);
    }

    @GetMapping("/courses/{courseId}")
    public ResponseEntity<?> course(@PathVariable("courseId") String courseId) {
        return ok(() -> catalog.course(parseId(courseId, "курса")));
    }

    @GetMapping("/lessons/{lessonId}")
    public ResponseEntity<?> lesson(@PathVariable("lessonId") String lessonId) {
        return ok(() -> catalog.lesson(parseId(lessonId, "урока")));
    }

    @GetMapping("/lesson-versions/{id}/files/{*path}")
    public ResponseEntity<?> file(@PathVariable("id") String id,
                                  @PathVariable("path") String path,
                                  @RequestParam(value = "uid", required = false) String uid,
                                  @RequestParam(value = "exp", required = false) String exp,
                                  @RequestParam(value = "sig", required = false) String sig,
                                  HttpServletRequest request) {
        try {
            UUID versionId = parseId(id, "версии");
            String requestUri = request.getRequestURI();
            if (requestUri != null && (requestUri.contains("..") || requestUri.contains("\\"))) {
                throw new ValidationException("Некорректный путь файла");
            }
            signatures.rejectTraversal(path == null ? "" : path);
            String rawPath = signatures.normalizePath(path == null ? "" : path);
            if (uid == null || exp == null || sig == null) {
                return ApiJson.error(HttpStatus.FORBIDDEN, "Нужен подписанный URL файла");
            }
            catalog.assertPublicSignedAccess(versionId, parseId(uid, "пользователя"), parseExp(exp), sig);
            LessonVersion version = catalog.requirePublicVersion(versionId);
            LessonAsset asset = catalog.loadAsset(version.getId(), rawPath);
            if (asset == null) {
                return ApiJson.error(HttpStatus.NOT_FOUND, "Файл не найден");
            }
            InputStream stream = catalog.openAsset(asset);
            MediaType mediaType;
            try {
                mediaType = MediaType.parseMediaType(catalog.contentType(asset));
            } catch (Exception e) {
                mediaType = MediaType.APPLICATION_OCTET_STREAM;
            }
            return ResponseEntity.ok()
                    .contentType(mediaType)
                    .cacheControl(CacheControl.maxAge(3600, TimeUnit.SECONDS).cachePublic().immutable())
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

    private static long parseExp(String exp) {
        try {
            return Long.parseLong(exp.trim());
        } catch (Exception e) {
            throw new AccessException("Подпись файла недействительна");
        }
    }

    @FunctionalInterface
    private interface SupplierWithError {
        Object get();
    }
}
