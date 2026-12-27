package io.uitrainer.platform.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StepResult;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AssetSignatureService;
import io.uitrainer.platform.service.AttemptService;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.SelfEnrollmentService;
import io.uitrainer.platform.service.StepResultPayload;
import io.uitrainer.platform.service.StudentPortalService;
import io.uitrainer.platform.service.StudyGroupInviteService;
import io.uitrainer.platform.service.ValidationException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.InputStream;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * REST портала ученика {@code /api/v1/**}.
 *
 * <h2>Подписанные URL файлов</h2>
 * {@code GET /api/v1/lesson-versions/{id}/content} и {@code GET .../asset-token} выдают
 * короткоживущий HMAC-токен на тройку {@code (versionId, userId, exp)}.
 * Один токен открывает все файлы этой версии:
 * {@code GET /api/v1/lesson-versions/{id}/files/{path}?uid=...&exp=...&sig=...}.
 * {@code <img>} и {@code <audio>} могут грузить ассеты без заголовка Authorization.
 * Альтернатива — обычный Bearer JWT с проверкой доступа.
 */
@RestController
@RequestMapping("/api/v1")
public class StudentPortalController {

    private final StudentPortalService portal;
    private final AttemptService attempts;
    private final CurrentUserAccess access;
    private final AssetSignatureService signatures;
    private final SelfEnrollmentService selfEnrollments;
    private final StudyGroupInviteService invites;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    public StudentPortalController(StudentPortalService portal, AttemptService attempts,
                                   CurrentUserAccess access, AssetSignatureService signatures,
                                   SelfEnrollmentService selfEnrollments,
                                   StudyGroupInviteService invites) {
        this.portal = portal;
        this.attempts = attempts;
        this.access = access;
        this.signatures = signatures;
        this.selfEnrollments = selfEnrollments;
        this.invites = invites;
    }

    @GetMapping("/me")
    public ResponseEntity<?> me() {
        return ok(() -> portal.me());
    }

    @GetMapping("/me/courses")
    public ResponseEntity<?> myCourses() {
        return ok(() -> portal.myCourses());
    }

    @GetMapping("/me/courses/{courseId}")
    public ResponseEntity<?> myCourse(@PathVariable("courseId") String courseId,
                                      @RequestParam(value = "groupId", required = false) String groupId) {
        return ok(() -> {
            UUID course = parseId(courseId, "курса");
            UUID group = groupId == null || groupId.isBlank() ? null : parseId(groupId, "группы");
            return portal.myCourse(course, group);
        });
    }

    @PostMapping("/me/self-enrollments/{courseId}")
    public ResponseEntity<?> selfEnroll(@PathVariable("courseId") String courseId) {
        try {
            UUID course = parseId(courseId, "курса");
            SelfEnrollmentService.EnrollResult result = selfEnrollments.enroll(portal.currentUser(), course);
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("courseId", result.enrollment().getCourse().getId());
            body.put("enrolledAt", result.enrollment().getEnrolledAt() == null
                    ? null : result.enrollment().getEnrolledAt().toString());
            body.put("created", result.created());
            return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(body);
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    @GetMapping("/me/progress")
    public ResponseEntity<?> progress() {
        return ok(() -> portal.progress());
    }

    @PostMapping("/me/invites/{code}/join")
    public ResponseEntity<?> joinInvite(@PathVariable("code") String code) {
        try {
            Map<String, Object> joined = invites.joinCurrent(code);
            boolean created = Boolean.TRUE.equals(joined.get("created"));
            return ResponseEntity.status(created ? HttpStatus.CREATED : HttpStatus.OK).body(joined);
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    /**
     * {@code lesson.json} версии. ETag = {@code contentSha256}.
     * Заголовки {@code X-Asset-Token}, {@code X-Asset-Token-Exp}, {@code X-Asset-User}
     * содержат HMAC для всех {@code files/{path}} этой версии.
     */
    @GetMapping("/lesson-versions/{id}/content")
    public ResponseEntity<?> content(@PathVariable("id") String id,
                                     @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
        try {
            UUID versionId = parseId(id, "версии");
            LessonVersion version = portal.requireReadableVersion(versionId);
            String etag = etag(version);
            if (etagMatches(ifNoneMatch, etag)) {
                return ResponseEntity.status(HttpStatus.NOT_MODIFIED).eTag(etag).build();
            }
            AssetSignatureService.SignedAsset token = portal.issueAssetToken(versionId);
            return ResponseEntity.ok()
                    .eTag(etag)
                    .header("X-Asset-Token", token.sig())
                    .header("X-Asset-Token-Exp", Long.toString(token.exp()))
                    .header("X-Asset-User", token.userId().toString())
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(version.getContent());
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    @GetMapping("/lesson-versions/{id}/asset-token")
    public ResponseEntity<?> assetToken(@PathVariable("id") String id) {
        return ok(() -> {
            AssetSignatureService.SignedAsset token = portal.issueAssetToken(parseId(id, "версии"));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("token", token.sig());
            out.put("sig", token.sig());
            out.put("uid", token.userId());
            out.put("exp", token.exp());
            out.put("query", token.query());
            return out;
        });
    }

    /**
     * Файл версии. Доступ: Bearer JWT с проверкой прав или query {@code uid}, {@code exp}, {@code sig}.
     * Подпись покрывает {@code (versionId, userId, exp)} и действует для любого пути этой версии.
     */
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

            boolean bearer = request.getHeader(HttpHeaders.AUTHORIZATION) != null
                    && request.getHeader(HttpHeaders.AUTHORIZATION).regionMatches(true, 0, "Bearer ", 0, 7);
            if (bearer && access.username() != null && !"anonymous".equals(access.username())) {
                portal.requireReadableVersion(versionId);
            } else if (uid != null && exp != null && sig != null) {
                portal.assertSignedAccess(versionId, parseId(uid, "пользователя"), parseExp(exp), sig);
            } else {
                return ApiJson.error(HttpStatus.UNAUTHORIZED, "Нужен Bearer JWT или подписанный URL файла");
            }

            LessonAsset asset = portal.loadAsset(versionId, rawPath);
            if (asset == null) {
                return ApiJson.error(HttpStatus.NOT_FOUND, "Файл не найден");
            }
            InputStream stream = portal.openAsset(asset);
            MediaType mediaType;
            try {
                mediaType = MediaType.parseMediaType(portal.contentType(asset));
            } catch (Exception e) {
                mediaType = MediaType.APPLICATION_OCTET_STREAM;
            }
            return ResponseEntity.ok()
                    .contentType(mediaType)
                    .cacheControl(CacheControl.maxAge(3600, TimeUnit.SECONDS).cachePrivate().immutable())
                    .body(new InputStreamResource(stream));
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    public record StartAttemptRequest(UUID lessonVersionId, UUID groupId, String mode, String renderMode, UUID clientId) {
    }

    @PostMapping("/attempts")
    public ResponseEntity<?> startAttempt(@RequestBody(required = false) StartAttemptRequest body) {
        try {
            if (body == null) {
                throw new ValidationException("Пустое тело запроса");
            }
            User student = portal.currentUser();
            Attempt existing = body.clientId() == null ? null : attempts.findByClientId(student, body.clientId());
            Attempt started = attempts.startAttempt(
                    student,
                    body.lessonVersionId(),
                    body.groupId(),
                    parseMode(body.mode()),
                    parseRenderMode(body.renderMode()),
                    body.clientId());
            HttpStatus status = existing == null ? HttpStatus.CREATED : HttpStatus.OK;
            return ResponseEntity.status(status).body(portal.attemptSummary(started));
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    @PostMapping("/attempts/{id}/step-results")
    public ResponseEntity<?> stepResults(@PathVariable("id") String id, @RequestBody(required = false) JsonNode body) {
        try {
            List<StepResultPayload> steps = parseSteps(body);
            List<StepResult> recorded = attempts.recordStepResults(portal.currentUser(), parseId(id, "попытки"), steps);
            return ResponseEntity.ok(Map.of("recorded", recorded.size()));
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    public record FinishAttemptRequest(Long durationMs) {
    }

    @PostMapping("/attempts/{id}/finish")
    public ResponseEntity<?> finish(@PathVariable("id") String id,
                                    @RequestBody(required = false) FinishAttemptRequest body) {
        try {
            Attempt finished = attempts.finishAttempt(
                    portal.currentUser(),
                    parseId(id, "попытки"),
                    body == null ? null : body.durationMs());
            return ResponseEntity.ok(portal.finishSummary(finished));
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    private List<StepResultPayload> parseSteps(JsonNode body) {
        if (body == null || body.isNull()) {
            throw new ValidationException("Не заданы результаты шагов");
        }
        JsonNode array = body.isArray() ? body : body.get("steps");
        if (array == null || !array.isArray()) {
            throw new ValidationException("Ожидается массив steps");
        }
        List<StepResultPayload> steps = new ArrayList<>();
        for (JsonNode item : array) {
            steps.add(new StepResultPayload(
                    text(item, "stepId"),
                    intOrNull(item, "stepIndex"),
                    boolOrNull(item, "correct"),
                    boolOrNull(item, "firstTry"),
                    intOrNull(item, "wrongCount"),
                    intOrNull(item, "wrongTargetCount"),
                    intOrNull(item, "wrongValueCount"),
                    boolOrNull(item, "hintShown"),
                    longOrNull(item, "timeMs"),
                    timeOrNull(item, "completedAt"),
                    doubleOrNull(item, "weight")));
        }
        return steps;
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
        if (e instanceof ConflictException) {
            return ApiJson.error(HttpStatus.CONFLICT, e.getMessage());
        }
        if (e instanceof AccessException) {
            HttpStatus status = e.getMessage() != null && e.getMessage().contains("не найден")
                    ? HttpStatus.NOT_FOUND : HttpStatus.FORBIDDEN;
            if (e.getMessage() != null && (e.getMessage().contains("истёк") || e.getMessage().contains("недействительна"))) {
                status = HttpStatus.FORBIDDEN;
            }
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

    private static AttemptMode parseMode(String mode) {
        AttemptMode parsed = mode == null ? null : AttemptMode.fromId(mode.trim().toUpperCase());
        if (parsed == null) {
            throw new ValidationException("Некорректный режим попытки");
        }
        return parsed;
    }

    private static RenderMode parseRenderMode(String mode) {
        if (mode == null || mode.isBlank()) {
            throw new ValidationException("Не задан режим отрисовки");
        }
        String normalized = mode.trim().toUpperCase();
        if ("DOM".equals(normalized) || "SCREENSHOT".equals(normalized)) {
            return RenderMode.fromId(normalized);
        }
        throw new ValidationException("Некорректный режим отрисовки");
    }

    private static String etag(LessonVersion version) {
        String sha = version.getContentSha256();
        return sha == null || sha.isBlank() ? "\"" + version.getId() + "\"" : "\"" + sha + "\"";
    }

    private static boolean etagMatches(String header, String etag) {
        if (header == null || header.isBlank()) {
            return false;
        }
        for (String part : header.split(",")) {
            String value = part.trim();
            if (value.startsWith("W/")) {
                value = value.substring(2).trim();
            }
            if ("*".equals(value) || etag.equals(value) || etag.equals("\"" + value + "\"")
                    || value.equals(etag.replace("\"", ""))) {
                return true;
            }
        }
        return false;
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asText();
    }

    private static Integer intOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asInt();
    }

    private static Long longOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asLong();
    }

    private static Double doubleOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asDouble();
    }

    private static Boolean boolOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asBoolean();
    }

    private static OffsetDateTime timeOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull() || value.asText().isBlank()) {
            return null;
        }
        return OffsetDateTime.parse(value.asText());
    }

    @FunctionalInterface
    private interface SupplierWithError {
        Object get();
    }
}
