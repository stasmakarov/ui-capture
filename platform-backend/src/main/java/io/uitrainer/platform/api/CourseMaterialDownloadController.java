package io.uitrainer.platform.api;

import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.CourseMaterialService;
import io.uitrainer.platform.service.ValidationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.UUID;

/**
 * Скачивание материалов курса: портал студента и публичный каталог.
 */
@RestController
public class CourseMaterialDownloadController {

    private final CourseMaterialService materials;

    public CourseMaterialDownloadController(CourseMaterialService materials) {
        this.materials = materials;
    }

    @GetMapping({
            "/api/portal/courses/{courseId}/materials/{materialId}/download",
            "/api/v1/courses/{courseId}/materials/{materialId}/download",
            "/api/v1/me/courses/{courseId}/materials/{materialId}/download"
    })
    public ResponseEntity<?> portalDownload(@PathVariable("courseId") String courseId,
                                            @PathVariable("materialId") String materialId) {
        try {
            CourseMaterial material = materials.requirePortalMaterial(
                    parseId(courseId, "курса"), parseId(materialId, "материала"));
            return materials.download(material);
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    @GetMapping({
            "/api/public/courses/{courseId}/materials/{materialId}/download",
            "/api/v1/public/courses/{courseId}/materials/{materialId}/download"
    })
    public ResponseEntity<?> publicDownload(@PathVariable("courseId") String courseId,
                                            @PathVariable("materialId") String materialId) {
        try {
            CourseMaterial material = materials.requirePublicMaterial(
                    parseId(courseId, "курса"), parseId(materialId, "материала"));
            return materials.download(material);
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
}
