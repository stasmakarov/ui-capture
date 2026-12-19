package io.uitrainer.platform.service;

import io.uitrainer.platform.security.PortalProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

/**
 * Короткоживущая HMAC-SHA256 подпись доступа к файлам версии урока.
 * Подписывается тройка {@code (versionId, userId, exp)}: один токен открывает все
 * {@code files/{path}} этой версии для данного пользователя до истечения TTL.
 */
@Service
public class AssetSignatureService {

    private static final Logger log = LoggerFactory.getLogger(AssetSignatureService.class);
    private static final String HMAC = "HmacSHA256";

    private final byte[] secret;
    private final long ttlSeconds;

    public AssetSignatureService(PortalProperties properties) {
        this.secret = resolveSecret(properties.getAssetSignatureSecret());
        long ttl = properties.getAssetSignatureTtl() == null ? 900L : properties.getAssetSignatureTtl().toSeconds();
        this.ttlSeconds = ttl > 0 ? ttl : 900L;
    }

    public long ttlSeconds() {
        return ttlSeconds;
    }

    public SignedAsset issue(UUID versionId, UUID userId) {
        return issue(versionId, userId, Instant.now().getEpochSecond() + ttlSeconds);
    }

    public SignedAsset issue(UUID versionId, UUID userId, long expEpochSec) {
        String sig = sign(versionId, userId, expEpochSec);
        return new SignedAsset(userId, expEpochSec, sig);
    }

    public String sign(UUID versionId, UUID userId, long expEpochSec) {
        if (versionId == null || userId == null) {
            throw new ValidationException("Не заданы версия или пользователь для подписи");
        }
        return hmac(payload(versionId, userId, expEpochSec));
    }

    public void verify(UUID versionId, UUID userId, long expEpochSec, String signature) {
        if (versionId == null || userId == null || signature == null || signature.isBlank()) {
            throw new AccessException("Подпись файла недействительна");
        }
        if (Instant.now().getEpochSecond() > expEpochSec) {
            throw new AccessException("Срок подписи файла истёк");
        }
        String expected = sign(versionId, userId, expEpochSec);
        if (!MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.US_ASCII),
                signature.trim().getBytes(StandardCharsets.US_ASCII))) {
            throw new AccessException("Подпись файла недействительна");
        }
    }

    /**
     * Относительный путь внутри пакета: без {@code ..}, обратных слэшей и ведущего {@code /}.
     */
    public String normalizePath(String path) {
        rejectTraversal(path);
        String value = path.startsWith("/") ? path.substring(1) : path;
        if (value.isBlank()) {
            throw new ValidationException("Некорректный путь файла");
        }
        return value;
    }

    /**
     * Отклоняет {@code ..}, обратные слэши и ведущий {@code /}.
     * Один ведущий слэш допускается только как артефакт Spring {@code {*path}}.
     */
    public void rejectTraversal(String path) {
        if (path == null || path.isBlank()) {
            throw new ValidationException("Не задан путь файла");
        }
        String value = path;
        if (value.startsWith("/")) {
            value = value.substring(1);
        }
        String lower = value.toLowerCase();
        if (value.startsWith("/") || value.contains("\\") || value.contains("..")
                || lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c")) {
            throw new ValidationException("Некорректный путь файла");
        }
    }

    private String hmac(String payload) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(new SecretKeySpec(secret, HMAC));
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Не удалось подписать URL файла", e);
        }
    }

    private static String payload(UUID versionId, UUID userId, long expEpochSec) {
        return versionId + "\n" + userId + "\n" + expEpochSec;
    }

    private static byte[] resolveSecret(String configured) {
        if (configured != null && !configured.isBlank()) {
            return configured.getBytes(StandardCharsets.UTF_8);
        }
        byte[] generated = new byte[32];
        new SecureRandom().nextBytes(generated);
        log.warn("uitrainer.portal.asset-signature-secret не задан: используется случайный ключ процесса. "
                + "Задайте UITRAINER_ASSET_SIGNATURE_SECRET в продакшене.");
        return HexFormat.of().formatHex(generated).getBytes(StandardCharsets.UTF_8);
    }

    public record SignedAsset(UUID userId, long exp, String sig) {
        public String query() {
            return "uid=" + userId + "&exp=" + exp + "&sig=" + sig;
        }
    }
}
