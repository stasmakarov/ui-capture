package io.uitrainer.platform;

import io.uitrainer.platform.security.PortalProperties;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.AssetSignatureService;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AssetSignatureServiceTest {

    private AssetSignatureService signatures;
    private final UUID versionId = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private final UUID userId = UUID.fromString("22222222-2222-2222-2222-222222222222");

    @BeforeEach
    void setUp() {
        PortalProperties properties = new PortalProperties();
        properties.setAssetSignatureSecret("unit-test-secret");
        properties.setAssetSignatureTtl(Duration.ofMinutes(15));
        signatures = new AssetSignatureService(properties);
    }

    @Test
    void signAndVerifyRoundTrip() {
        AssetSignatureService.SignedAsset token = signatures.issue(versionId, userId);
        signatures.verify(versionId, userId, token.exp(), token.sig());
        assertThat(token.query()).contains("uid=" + userId).contains("sig=" + token.sig());
        assertThat(token.exp()).isGreaterThan(Instant.now().getEpochSecond());
    }

    @Test
    void rejectsTamperedSignature() {
        AssetSignatureService.SignedAsset token = signatures.issue(versionId, userId);
        assertThatThrownBy(() -> signatures.verify(versionId, userId, token.exp(), token.sig() + "x"))
                .isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> signatures.verify(UUID.randomUUID(), userId, token.exp(), token.sig()))
                .isInstanceOf(AccessException.class);
    }

    @Test
    void rejectsExpiredSignature() {
        long exp = Instant.now().getEpochSecond() - 5;
        String sig = signatures.sign(versionId, userId, exp);
        assertThatThrownBy(() -> signatures.verify(versionId, userId, exp, sig))
                .isInstanceOf(AccessException.class)
                .hasMessageContaining("истёк");
    }

    @Test
    void rejectsPathTraversal() {
        assertThatThrownBy(() -> signatures.rejectTraversal("../secret.png"))
                .isInstanceOf(ValidationException.class);
        assertThatThrownBy(() -> signatures.rejectTraversal("screens/../../etc/passwd"))
                .isInstanceOf(ValidationException.class);
        assertThatThrownBy(() -> signatures.rejectTraversal("screens\\screen-1.html"))
                .isInstanceOf(ValidationException.class);
        assertThatThrownBy(() -> signatures.rejectTraversal("/screens/screen-1.html/../x"))
                .isInstanceOf(ValidationException.class);
        assertThat(signatures.normalizePath("/screens/screen-1.html")).isEqualTo("screens/screen-1.html");
        assertThat(signatures.normalizePath("original/screen-1.png")).isEqualTo("original/screen-1.png");
    }

    @Test
    void generatesFallbackSecretWhenUnset() {
        PortalProperties properties = new PortalProperties();
        properties.setAssetSignatureSecret(" ");
        AssetSignatureService generated = new AssetSignatureService(properties);
        AssetSignatureService.SignedAsset token = generated.issue(versionId, userId);
        generated.verify(versionId, userId, token.exp(), token.sig());
    }
}
