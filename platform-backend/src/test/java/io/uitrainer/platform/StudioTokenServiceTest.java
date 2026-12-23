package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.StudioToken;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.LessonPackageReader;
import io.uitrainer.platform.service.StudioTokenService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class StudioTokenServiceTest {

    @Autowired
    StudioTokenService tokenService;
    @Autowired
    SystemAuthenticator systemAuthenticator;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void initDemo() {
        demoData.init();
    }

    @Test
    void exchangeReusesValidExistingTokenForSameOwner() {
        String device = uniqueDevice();
        String ticket1 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        StudioTokenService.Exchange first = systemAuthenticator.withSystem(() ->
                tokenService.exchangeTicket(ticket1, null, device, null));
        UUID firstId = tokenId(first.token());
        long before = tokensNamed("trainer", StudioTokenService.linkedTokenName(device)).size();

        String ticket2 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        StudioTokenService.Exchange second = systemAuthenticator.withSystem(() ->
                tokenService.exchangeTicket(ticket2, null, device, first.token()));

        assertThat(second.token()).isEqualTo(first.token());
        assertThat(tokenId(second.token())).isEqualTo(firstId);
        assertThat(tokensNamed("trainer", StudioTokenService.linkedTokenName(device))).hasSize((int) before);
        StudioToken stored = loadByPlain(first.token());
        assertThat(stored.getLastUsedAt()).isNotNull();
    }

    @Test
    void exchangeDoesNotReuseTokenOfAnotherUser() {
        String trainerToken = systemAuthenticator.withUser("trainer", () -> tokenService.issueToken("чужой", null).plainText());
        UUID trainerTokenId = tokenId(trainerToken);

        String ticket = systemAuthenticator.withUser("trainer2", () -> tokenService.issueTicket(null));
        StudioTokenService.Exchange exchange = systemAuthenticator.withSystem(() ->
                tokenService.exchangeTicket(ticket, null, uniqueDevice(), trainerToken));

        assertThat(exchange.token()).isNotEqualTo(trainerToken);
        assertThat(exchange.username()).isEqualTo("trainer2");
        assertThat(systemAuthenticator.withSystem(() -> tokenService.authenticate(trainerToken))).contains("trainer");
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(trainerTokenId).optional())).isPresent();
        assertThat(systemAuthenticator.withSystem(() -> tokenService.authenticate(exchange.token()))).contains("trainer2");
    }

    @Test
    void exchangeWithSameDeviceNameDeletesPreviousToken() {
        String device = uniqueDevice();
        String name = StudioTokenService.linkedTokenName(device);
        String ticket1 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        StudioTokenService.Exchange first = systemAuthenticator.withSystem(() ->
                tokenService.exchangeTicket(ticket1, null, device, null));
        UUID firstId = tokenId(first.token());

        String ticket2 = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        StudioTokenService.Exchange second = systemAuthenticator.withSystem(() ->
                tokenService.exchangeTicket(ticket2, null, device, null));

        assertThat(second.token()).isNotEqualTo(first.token());
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(firstId).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> tokenService.authenticate(first.token()))).isEmpty();
        assertThat(tokensNamed("trainer", name)).hasSize(1);
        assertThat(tokensNamed("trainer", name).get(0).getId()).isEqualTo(tokenId(second.token()));
    }

    @Test
    void adminCanRevokeAnotherUsersToken() {
        StudioTokenService.IssuedToken issued = systemAuthenticator.withUser("trainer", () ->
                tokenService.issueToken("admin-revoke-target", null));
        UUID id = issued.token().getId();
        systemAuthenticator.withUser("admin", () -> {
            tokenService.revoke(id);
            return null;
        });
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(id).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> tokenService.authenticate(issued.plainText()))).isEmpty();
    }

    @Test
    void purgeInactiveAllRemovesExpiredAcrossOwners() {
        User trainer = trainer();
        User trainer2 = systemAuthenticator.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", "trainer2").one());
        StudioToken expired1 = saveRawToken(trainer, "expired-all-1", false, OffsetDateTime.now().minusDays(1));
        StudioToken expired2 = saveRawToken(trainer2, "expired-all-2", false, OffsetDateTime.now().minusHours(3));
        StudioTokenService.IssuedToken active = systemAuthenticator.withUser("trainer", () ->
                tokenService.issueToken("active-after-purge-all", null));

        systemAuthenticator.withSystem(() -> {
            tokenService.purgeInactiveAll();
            return null;
        });

        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(expired1.getId()).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(expired2.getId()).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(active.token().getId()).optional())).isPresent();
    }

    @Test
    void adminSeesTokensFromMultipleUsers() {
        StudioTokenService.IssuedToken t1 = systemAuthenticator.withUser("trainer", () ->
                tokenService.issueToken("list-trainer", null));
        StudioTokenService.IssuedToken t2 = systemAuthenticator.withUser("trainer2", () ->
                tokenService.issueToken("list-trainer2", null));

        List<UUID> allIds = systemAuthenticator.withUser("admin", () ->
                dataManager.unconstrained().load(StudioToken.class)
                        .query("select t from uic_StudioToken t order by t.createdDate desc")
                        .list().stream().map(StudioToken::getId).toList());

        assertThat(allIds).contains(t1.token().getId(), t2.token().getId());
    }

    @Test
    void revokeDeletesTheRow() {
        StudioTokenService.IssuedToken issued = systemAuthenticator.withUser("trainer", () -> tokenService.issueToken("revoke-delete", null));
        UUID id = issued.token().getId();
        systemAuthenticator.withUser("trainer", () -> {
            tokenService.revoke(id);
            return null;
        });
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(id).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> tokenService.authenticate(issued.plainText()))).isEmpty();
    }

    @Test
    void purgeRemovesExpiredAndLegacyRevokedRows() {
        User owner = trainer();
        StudioToken expired = saveRawToken(owner, "expired-legacy", false, OffsetDateTime.now().minusDays(1));
        StudioToken revoked = saveRawToken(owner, "revoked-legacy", true, OffsetDateTime.now().plusDays(30));
        StudioToken active = systemAuthenticator.withUser("trainer", () -> tokenService.issueToken("still-active", null).token());

        systemAuthenticator.withSystem(() -> {
            tokenService.purgeInactiveFor(owner);
            return null;
        });

        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(expired.getId()).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(revoked.getId()).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(active.getId()).optional())).isPresent();
    }

    @Test
    void exchangePurgesExpiredAndRevokedRowsForOwner() {
        User owner = trainer();
        StudioToken expired = saveRawToken(owner, "expired-on-exchange", false, OffsetDateTime.now().minusHours(2));
        StudioToken revoked = saveRawToken(owner, "revoked-on-exchange", true, null);

        String ticket = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        systemAuthenticator.withSystem(() -> tokenService.exchangeTicket(ticket, null, uniqueDevice(), null));

        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(expired.getId()).optional())).isEmpty();
        assertThat(systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class).id(revoked.getId()).optional())).isEmpty();
    }

    @Test
    void launchStatusReportsUnusedThenUsedTicket() {
        String ticket = systemAuthenticator.withUser("trainer", () -> tokenService.issueTicket(null));
        StudioTokenService.LaunchStatus before = tokenService.launchStatus(ticket);
        assertThat(before.known()).isTrue();
        assertThat(before.used()).isFalse();
        assertThat(before.expired()).isFalse();

        systemAuthenticator.withSystem(() -> tokenService.exchangeTicket(ticket, null, uniqueDevice(), null));
        StudioTokenService.LaunchStatus after = tokenService.launchStatus(ticket);
        assertThat(after.known()).isTrue();
        assertThat(after.used()).isTrue();
        assertThat(tokenService.launchStatus("uictk_missing").known()).isFalse();
    }

    @Test
    void sanitizeDeviceNameTrimsAndCapsLength() {
        assertThat(StudioTokenService.sanitizeDeviceName("  MacBook  ")).isEqualTo("MacBook");
        assertThat(StudioTokenService.sanitizeDeviceName("   ")).isNull();
        assertThat(StudioTokenService.sanitizeDeviceName("a".repeat(90))).hasSize(80);
        assertThat(StudioTokenService.linkedTokenName(null)).isEqualTo(StudioTokenService.PLATFORM_LINK_TOKEN_NAME);
        assertThat(StudioTokenService.linkedTokenName("pc-1")).isEqualTo("Студия (pc-1)");
    }

    private String uniqueDevice() {
        return "dev-" + UUID.randomUUID().toString().substring(0, 8);
    }

    private User trainer() {
        return systemAuthenticator.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", "trainer").one());
    }

    private UUID tokenId(String plain) {
        return loadByPlain(plain).getId();
    }

    private StudioToken loadByPlain(String plain) {
        String hash = LessonPackageReader.sha256(plain.getBytes(StandardCharsets.UTF_8));
        return systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.tokenHash = :h").parameter("h", hash).one());
    }

    private List<StudioToken> tokensNamed(String username, String name) {
        return systemAuthenticator.withSystem(() -> dataManager.load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.owner.username = :u and t.name = :n")
                .parameter("u", username).parameter("n", name).list());
    }

    private StudioToken saveRawToken(User owner, String name, boolean revoked, OffsetDateTime expiresAt) {
        return systemAuthenticator.withSystem(() -> {
            String plain = StudioTokenService.TOKEN_PREFIX + UUID.randomUUID();
            StudioToken token = dataManager.create(StudioToken.class);
            token.setOwner(owner);
            token.setName(name);
            token.setTokenHash(LessonPackageReader.sha256(plain.getBytes(StandardCharsets.UTF_8)));
            token.setPrefix(plain.substring(0, 12));
            token.setExpiresAt(expiresAt);
            token.setRevoked(revoked);
            if (revoked) token.setRevokedAt(OffsetDateTime.now());
            return dataManager.save(token);
        });
    }
}
