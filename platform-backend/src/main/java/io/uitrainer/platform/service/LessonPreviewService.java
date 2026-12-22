package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.AdminRole;
import io.uitrainer.platform.security.PortalProperties;
import io.uitrainer.platform.security.ReviewerRole;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Короткоживущие токены предпросмотра урока для авторов, проверяющих и администраторов.
 * Токен привязан к {@code lessonId} и начальной {@code versionId}; пакет любой версии этого урока
 * отдаётся независимо от статуса урока и курса. Попытки ученика не создаются.
 */
@Service
public class LessonPreviewService {

    private static final Logger log = LoggerFactory.getLogger(LessonPreviewService.class);
    private static final String HMAC = "HmacSHA256";
    public static final Duration DEFAULT_TTL = Duration.ofMinutes(30);

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final CourseAccessService courseAccess;
    private final AssetSignatureService signatures;
    private final StudentPortalService portal;
    private final byte[] secret;
    private final Duration ttl;

    public LessonPreviewService(DataManager dataManager, CurrentUserAccess access,
                                CourseAccessService courseAccess, AssetSignatureService signatures,
                                StudentPortalService portal, PortalProperties portalProperties,
                                @Value("${uitrainer.preview.token-ttl:PT30M}") Duration ttl) {
        this.dataManager = dataManager;
        this.access = access;
        this.courseAccess = courseAccess;
        this.signatures = signatures;
        this.portal = portal;
        this.secret = resolveSecret(portalProperties.getAssetSignatureSecret());
        this.ttl = ttl == null || ttl.isZero() || ttl.isNegative() ? DEFAULT_TTL : ttl;
    }

    public Duration ttl() {
        return ttl;
    }

    public IssuedPreview issue(UUID lessonId, UUID versionId) {
        return issue(lessonId, versionId, Instant.now().plus(ttl));
    }

    public IssuedPreview issue(UUID lessonId, UUID versionId, Instant expiresAt) {
        Lesson lesson = loadLesson(lessonId);
        assertCanPreview(lesson);
        LessonVersion version = requireVersionOfLesson(lesson, versionId);
        User user = currentUser();
        long exp = expiresAt.getEpochSecond();
        String token = encode(lesson.getId(), version.getId(), user.getId(), exp);
        return new IssuedPreview(token, lesson.getId(), version.getId(), exp);
    }

    public PreviewGrant require(String token) {
        Parsed parsed = parse(token);
        if (Instant.now().getEpochSecond() > parsed.exp()) {
            throw new AccessException("Срок предпросмотра истёк");
        }
        User issuer = dataManager.unconstrained().load(User.class).id(parsed.userId()).optional()
                .orElseThrow(() -> new AccessException("Токен предпросмотра недействителен"));
        Lesson lesson = loadLesson(parsed.lessonId());
        if (!canPreviewAs(issuer, lesson)) {
            throw new AccessException("Нет доступа к предпросмотру урока");
        }
        LessonVersion initial = requireVersionOfLesson(lesson, parsed.versionId());
        return new PreviewGrant(parsed.token(), lesson, initial, issuer, parsed.exp());
    }

    public Map<String, Object> metadata(String token) {
        PreviewGrant grant = require(token);
        Lesson lesson = grant.lesson();
        List<LessonVersion> versions = dataManager.unconstrained().load(LessonVersion.class)
                .query("select v from uic_LessonVersion v where v.lesson.id = :l order by v.versionNo")
                .parameter("l", lesson.getId())
                .fetchPlan(FetchPlan.BASE)
                .list();
        UUID publishedId = lesson.getPublishedVersion() == null ? null : lesson.getPublishedVersion().getId();
        UUID currentId = lesson.getCurrentVersion() == null ? null : lesson.getCurrentVersion().getId();
        List<Map<String, Object>> versionRows = new ArrayList<>();
        for (LessonVersion version : versions) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", version.getId());
            row.put("versionNo", version.getVersionNo());
            row.put("status", lesson.getStatus() == null ? null : lesson.getStatus().getId());
            row.put("publishedFlag", publishedId != null && publishedId.equals(version.getId()));
            row.put("createdAt", version.getCreatedDate() == null ? null : version.getCreatedDate().toString());
            versionRows.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("lessonId", lesson.getId());
        out.put("title", lesson.getTitle());
        out.put("status", lesson.getStatus() == null ? null : lesson.getStatus().getId());
        out.put("statusLabel", statusLabel(lesson.getStatus()));
        out.put("currentVersionId", currentId);
        out.put("publishedVersionId", publishedId);
        out.put("initialVersionId", grant.initialVersion().getId());
        out.put("expiresAt", Instant.ofEpochSecond(grant.exp()).toString());
        out.put("versions", versionRows);
        return out;
    }

    public LessonVersion requirePreviewVersion(String token, UUID versionId) {
        PreviewGrant grant = require(token);
        return requireVersionOfLesson(grant.lesson(), versionId);
    }

    public String lessonContent(String token, UUID versionId) {
        return requirePreviewVersion(token, versionId).getContent();
    }

    public LessonAsset loadAsset(String token, UUID versionId, String path) {
        LessonVersion version = requirePreviewVersion(token, versionId);
        return portal.loadAsset(version.getId(), path);
    }

    public InputStream openAsset(LessonAsset asset) {
        return portal.openAsset(asset);
    }

    public String contentType(LessonAsset asset) {
        return portal.contentType(asset);
    }

    public AssetSignatureService signatures() {
        return signatures;
    }

    public boolean canPreview(Lesson lesson) {
        try {
            assertCanPreview(lesson);
            return true;
        } catch (AccessException e) {
            return false;
        }
    }

    public void assertCanPreview(Lesson lesson) {
        if (lesson == null) {
            throw new AccessException("Урок не найден");
        }
        if (access.isStudent() && !access.isAdmin() && !access.isTrainer() && !access.isReviewer()) {
            throw new AccessException("Предпросмотр доступен авторам, проверяющим и администраторам");
        }
        if (access.isAdmin() || access.isReviewer()) {
            return;
        }
        if (isAuthor(lesson, access.username())) {
            return;
        }
        if (lesson.getCourse() != null && courseAccess.canEdit(lesson.getCourse())) {
            return;
        }
        throw new AccessException("Нет доступа к предпросмотру урока");
    }

    boolean canPreviewAs(User user, Lesson lesson) {
        if (user == null || lesson == null) {
            return false;
        }
        String username = user.getUsername();
        if (hasRole(username, AdminRole.CODE) || "admin".equals(username) || "system".equals(username)) {
            return true;
        }
        if (hasRole(username, ReviewerRole.CODE)) {
            return true;
        }
        if (isAuthor(lesson, username)) {
            return true;
        }
        Course course = lesson.getCourse();
        if (course == null) {
            return false;
        }
        if (course.getOwner() != null && username.equals(course.getOwner().getUsername())) {
            return true;
        }
        Long coauthors = dataManager.unconstrained().loadValue(
                        "select count(a) from uic_CourseCoauthor a where a.course.id = :c and a.trainer.username = :u",
                        Long.class)
                .parameter("c", course.getId())
                .parameter("u", username)
                .one();
        return coauthors != null && coauthors > 0;
    }

    private boolean isAuthor(Lesson lesson, String username) {
        return lesson.getAuthor() != null && username != null && username.equals(lesson.getAuthor().getUsername());
    }

    private boolean hasRole(String username, String roleCode) {
        Long count = dataManager.unconstrained().loadValue(
                        "select count(r) from sec_RoleAssignmentEntity r where r.username = :u and r.roleCode = :c",
                        Long.class)
                .parameter("u", username)
                .parameter("c", roleCode)
                .one();
        return count != null && count > 0;
    }

    private Lesson loadLesson(UUID lessonId) {
        if (lessonId == null) {
            throw new ValidationException("Не задан урок");
        }
        return dataManager.unconstrained().load(Lesson.class)
                .id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("author", FetchPlan.BASE)
                        .add("course", cp -> cp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                        .add("currentVersion", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Урок не найден"));
    }

    private LessonVersion requireVersionOfLesson(Lesson lesson, UUID versionId) {
        if (versionId == null) {
            throw new ValidationException("Не задана версия урока");
        }
        LessonVersion version = dataManager.unconstrained().load(LessonVersion.class)
                .id(versionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("lesson", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElseThrow(() -> new AccessException("Версия урока не найдена"));
        if (version.getLesson() == null || !lesson.getId().equals(version.getLesson().getId())) {
            throw new AccessException("Версия не принадлежит этому уроку");
        }
        return version;
    }

    private User currentUser() {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .one();
    }

    private String encode(UUID lessonId, UUID versionId, UUID userId, long exp) {
        String payload = lessonId + "." + versionId + "." + userId + "." + exp;
        String body = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(payload.getBytes(StandardCharsets.UTF_8));
        return body + "." + hmac(payload);
    }

    private Parsed parse(String token) {
        if (token == null || token.isBlank()) {
            throw new AccessException("Токен предпросмотра недействителен");
        }
        String value = token.trim();
        int dot = value.lastIndexOf('.');
        if (dot <= 0 || dot == value.length() - 1) {
            throw new AccessException("Токен предпросмотра недействителен");
        }
        String body = value.substring(0, dot);
        String sig = value.substring(dot + 1);
        String payload;
        try {
            payload = new String(Base64.getUrlDecoder().decode(body), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw new AccessException("Токен предпросмотра недействителен");
        }
        String[] parts = payload.split("\\.");
        if (parts.length != 4) {
            throw new AccessException("Токен предпросмотра недействителен");
        }
        try {
            UUID lessonId = UUID.fromString(parts[0]);
            UUID versionId = UUID.fromString(parts[1]);
            UUID userId = UUID.fromString(parts[2]);
            long exp = Long.parseLong(parts[3]);
            String expected = hmac(payload);
            if (!MessageDigest.isEqual(
                    expected.getBytes(StandardCharsets.US_ASCII),
                    sig.getBytes(StandardCharsets.US_ASCII))) {
                throw new AccessException("Токен предпросмотра недействителен");
            }
            return new Parsed(value, lessonId, versionId, userId, exp);
        } catch (IllegalArgumentException e) {
            throw new AccessException("Токен предпросмотра недействителен");
        }
    }

    private String hmac(String payload) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(new SecretKeySpec(secret, HMAC));
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(("preview\n" + payload).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Не удалось подписать токен предпросмотра", e);
        }
    }

    private static byte[] resolveSecret(String configured) {
        if (configured != null && !configured.isBlank()) {
            return configured.getBytes(StandardCharsets.UTF_8);
        }
        byte[] generated = new byte[32];
        new SecureRandom().nextBytes(generated);
        log.warn("uitrainer.portal.asset-signature-secret не задан: токены предпросмотра используют случайный ключ процесса.");
        return HexFormat.of().formatHex(generated).getBytes(StandardCharsets.UTF_8);
    }

    static String statusLabel(LessonStatus status) {
        if (status == null) {
            return "—";
        }
        return switch (status) {
            case DRAFT -> "Черновик";
            case REVIEW -> "На проверке";
            case PUBLISHED -> "Опубликован";
            case ARCHIVED -> "В архиве";
        };
    }

    public record IssuedPreview(String token, UUID lessonId, UUID versionId, long exp) {
    }

    public record PreviewGrant(String token, Lesson lesson, LessonVersion initialVersion, User issuer, long exp) {
    }

    private record Parsed(String token, UUID lessonId, UUID versionId, UUID userId, long exp) {
    }
}
