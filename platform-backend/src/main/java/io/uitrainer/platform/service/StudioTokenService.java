package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.StudioTicket;
import io.uitrainer.platform.entity.StudioToken;
import io.uitrainer.platform.entity.User;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Персональные токены студии (в БД только SHA-256) и одноразовые короткоживущие тикеты
 * для запуска студии кнопкой «Записать в студии».
 */
@Service
public class StudioTokenService {

    public static final String TOKEN_PREFIX = "uicst_";
    public static final String TICKET_PREFIX = "uictk_";
    public static final String GENERIC_TOKEN_NAME = "Студия";
    public static final String PLATFORM_LINK_TOKEN_NAME = "Студия (по ссылке с платформы)";
    static final int DEVICE_NAME_MAX = 80;

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final CourseAccessService courseAccess;
    private final TimeSource timeSource;
    private final SecureRandom random = new SecureRandom();
    private final Duration ticketTtl;
    private final Duration exchangedTokenTtl;

    public StudioTokenService(DataManager dataManager, CurrentUserAccess access, CourseAccessService courseAccess,
                              TimeSource timeSource,
                              @Value("${uitrainer.studio.ticket-ttl:PT5M}") Duration ticketTtl,
                              @Value("${uitrainer.studio.exchanged-token-ttl:P90D}") Duration exchangedTokenTtl) {
        this.dataManager = dataManager;
        this.access = access;
        this.courseAccess = courseAccess;
        this.timeSource = timeSource;
        this.ticketTtl = ticketTtl;
        this.exchangedTokenTtl = exchangedTokenTtl;
    }

    public record IssuedToken(StudioToken token, String plainText) {
    }

    public record Exchange(String token, String username, String displayName, @Nullable UUID courseId, @Nullable String courseTitle, @Nullable Boolean containsSensitiveData, OffsetDateTime expiresAt) {
    }

    public record Identity(String username, String displayName) {
    }

    public record LaunchStatus(boolean known, boolean used, boolean expired) {
    }

    /** Выпустить токен текущему пользователю. Открытый текст возвращается один раз. */
    @Transactional
    public IssuedToken issueToken(String name, @Nullable Duration ttl) {
        return issueFor(currentUser(), name, ttl);
    }

    private IssuedToken issueFor(User owner, String name, @Nullable Duration ttl) {
        purgeInactiveFor(owner);
        String plain = TOKEN_PREFIX + randomPart();
        StudioToken token = dataManager.create(StudioToken.class);
        token.setOwner(owner);
        token.setName(name == null || name.isBlank() ? GENERIC_TOKEN_NAME : name.trim());
        token.setTokenHash(LessonPackageReader.sha256(plain.getBytes(StandardCharsets.UTF_8)));
        token.setPrefix(plain.substring(0, 12));
        token.setExpiresAt(ttl == null ? null : now().plus(ttl));
        token.setRevoked(false);
        return new IssuedToken(dataManager.unconstrained().save(token), plain);
    }

    @Transactional
    public void revoke(UUID tokenId) {
        StudioToken token = dataManager.unconstrained().load(StudioToken.class).id(tokenId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base")).one();
        if (!token.getOwner().getUsername().equals(access.username()) && !access.isAdmin()) {
            throw new AccessException("Отозвать можно только свой токен");
        }
        dataManager.unconstrained().remove(token);
    }

    /** Удаляет отозванные и просроченные токены владельца — в том числе строки, оставшиеся от прежнего отзыва. */
    @Transactional
    public void purgeInactiveFor(User owner) {
        List<StudioToken> inactive = dataManager.unconstrained().load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.owner.id = :o and (t.revoked = true or (t.expiresAt is not null and t.expiresAt < :now))")
                .parameter("o", owner.getId())
                .parameter("now", now())
                .list();
        if (!inactive.isEmpty()) {
            dataManager.unconstrained().remove(inactive.toArray());
        }
    }

    @Transactional
    public void purgeInactiveForCurrentUser() {
        purgeInactiveFor(currentUser());
    }

    /** Удаляет отозванные и просроченные токены всех владельцев (для админского списка). */
    @Transactional
    public void purgeInactiveAll() {
        List<StudioToken> inactive = dataManager.unconstrained().load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.revoked = true or (t.expiresAt is not null and t.expiresAt < :now)")
                .parameter("now", now())
                .list();
        if (!inactive.isEmpty()) {
            dataManager.unconstrained().remove(inactive.toArray());
        }
    }

    /** Проверка Bearer-токена: имя владельца или пусто. Вызывается без аутентификации. */
    @Transactional
    public Optional<String> authenticate(@Nullable String plain) {
        return identify(plain).map(Identity::username);
    }

    @Transactional
    public Optional<Identity> identify(@Nullable String plain) {
        if (plain == null || !plain.startsWith(TOKEN_PREFIX)) return Optional.empty();
        String hash = LessonPackageReader.sha256(plain.getBytes(StandardCharsets.UTF_8));
        Optional<StudioToken> found = dataManager.unconstrained().load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.tokenHash = :h").parameter("h", hash)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base")).optional();
        if (found.isEmpty()) return Optional.empty();
        StudioToken token = found.get();
        if (Boolean.TRUE.equals(token.getRevoked())) return Optional.empty();
        if (token.getExpiresAt() != null && token.getExpiresAt().isBefore(now())) return Optional.empty();
        if (!Boolean.TRUE.equals(token.getOwner().getActive())) return Optional.empty();
        token.setLastUsedAt(now());
        dataManager.unconstrained().save(token);
        User owner = token.getOwner();
        return Optional.of(new Identity(owner.getUsername(), personName(owner)));
    }

    /** Одноразовый тикет для ссылки uitrainer://new — живёт минуты. */
    @Transactional
    public String issueTicket(@Nullable UUID courseId) {
        String plain = TICKET_PREFIX + randomPart();
        StudioTicket ticket = dataManager.create(StudioTicket.class);
        ticket.setOwner(currentUser());
        if (courseId != null) {
            Course course = dataManager.unconstrained().load(Course.class).id(courseId)
                    .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base"))
                    .one();
            if (!courseAccess.canEdit(course)) {
                throw new AccessException("Курс «" + course.getTitle() + "» недоступен для записи");
            }
            ticket.setCourse(course);
        }
        ticket.setTicketHash(LessonPackageReader.sha256(plain.getBytes(StandardCharsets.UTF_8)));
        ticket.setExpiresAt(now().plus(ticketTtl));
        dataManager.unconstrained().save(ticket);
        return plain;
    }

    /** Состояние одноразового тикета для ожидания запуска студии. Сам тикет не гасится. */
    @Transactional(readOnly = true)
    public LaunchStatus launchStatus(@Nullable String plainTicket) {
        if (plainTicket == null || !plainTicket.startsWith(TICKET_PREFIX)) {
            return new LaunchStatus(false, false, false);
        }
        String hash = LessonPackageReader.sha256(plainTicket.getBytes(StandardCharsets.UTF_8));
        Optional<StudioTicket> found = dataManager.unconstrained().load(StudioTicket.class)
                .query("select t from uic_StudioTicket t where t.ticketHash = :h").parameter("h", hash)
                .optional();
        if (found.isEmpty()) return new LaunchStatus(false, false, false);
        StudioTicket ticket = found.get();
        boolean used = ticket.getUsedAt() != null;
        boolean expired = ticket.getExpiresAt() != null && ticket.getExpiresAt().isBefore(now());
        return new LaunchStatus(true, used, expired);
    }

    /** Обмен тикета на токен студии. Второй обмен и просроченный тикет — отказ. */
    @Transactional
    public Exchange exchangeTicket(@Nullable String plainTicket) {
        return exchangeTicket(plainTicket, null, null, null);
    }

    @Transactional
    public Exchange exchangeTicket(@Nullable String plainTicket, @Nullable Integer studioPort) {
        return exchangeTicket(plainTicket, studioPort, null, null);
    }

    @Transactional
    public Exchange exchangeTicket(@Nullable String plainTicket, @Nullable Integer studioPort,
                                   @Nullable String deviceName, @Nullable String existingToken) {
        if (plainTicket == null || !plainTicket.startsWith(TICKET_PREFIX)) throw new AccessException("Неверный тикет");
        String hash = LessonPackageReader.sha256(plainTicket.getBytes(StandardCharsets.UTF_8));
        StudioTicket ticket = dataManager.unconstrained().load(StudioTicket.class)
                .query("select t from uic_StudioTicket t where t.ticketHash = :h").parameter("h", hash)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base").add("course", "_base"))
                .optional().orElseThrow(() -> new AccessException("Тикет не найден"));
        if (ticket.getUsedAt() != null) throw new AccessException("Тикет уже использован. Нажмите «Записать в студии» ещё раз");
        if (ticket.getExpiresAt().isBefore(now())) throw new AccessException("Тикет просрочен. Нажмите «Записать в студии» ещё раз");
        ticket.setUsedAt(now());
        dataManager.unconstrained().save(ticket);
        if (studioPort != null && studioPort >= 1024 && studioPort <= 65535) {
            User owner = ticket.getOwner();
            owner.setStudioLocalPort(studioPort);
            dataManager.unconstrained().save(owner);
        }
        User owner = ticket.getOwner();
        purgeInactiveFor(owner);
        String device = sanitizeDeviceName(deviceName);
        Optional<StudioToken> reused = findReusable(owner, existingToken);
        String plain;
        OffsetDateTime expiresAt;
        if (reused.isPresent()) {
            StudioToken token = reused.get();
            token.setLastUsedAt(now());
            if (device != null && isGenericName(token.getName())) {
                token.setName(linkedTokenName(device));
            }
            dataManager.unconstrained().save(token);
            plain = existingToken.trim();
            expiresAt = token.getExpiresAt();
        } else {
            String name = linkedTokenName(device);
            deleteTokensNamed(owner, name);
            IssuedToken issued = issueFor(owner, name, exchangedTokenTtl);
            plain = issued.plainText();
            expiresAt = issued.token().getExpiresAt();
        }
        Course course = ticket.getCourse();
        return new Exchange(plain, owner.getUsername(), personName(owner),
                course == null ? null : course.getId(), course == null ? null : course.getTitle(),
                course == null ? null : course.getContainsSensitiveData(),
                expiresAt);
    }

    public static String personName(User user) {
        String first = user.getFirstName() == null ? "" : user.getFirstName().trim();
        String last = user.getLastName() == null ? "" : user.getLastName().trim();
        String name = (first + " " + last).trim();
        return name.isEmpty() ? user.getUsername() : name;
    }

    public static @Nullable String sanitizeDeviceName(@Nullable String deviceName) {
        if (deviceName == null) return null;
        String cleaned = deviceName.replaceAll("\\p{Cntrl}", "").trim();
        if (cleaned.isEmpty()) return null;
        if (cleaned.length() > DEVICE_NAME_MAX) cleaned = cleaned.substring(0, DEVICE_NAME_MAX).trim();
        return cleaned.isEmpty() ? null : cleaned;
    }

    public static String linkedTokenName(@Nullable String deviceName) {
        return deviceName == null || deviceName.isBlank() ? PLATFORM_LINK_TOKEN_NAME : "Студия (" + deviceName + ")";
    }

    public static boolean isGenericName(@Nullable String name) {
        if (name == null || name.isBlank()) return true;
        String trimmed = name.trim();
        return GENERIC_TOKEN_NAME.equals(trimmed) || PLATFORM_LINK_TOKEN_NAME.equals(trimmed);
    }

    private Optional<StudioToken> findReusable(User owner, @Nullable String plain) {
        if (plain == null) return Optional.empty();
        String tokenValue = plain.trim();
        if (tokenValue.isEmpty() || !tokenValue.startsWith(TOKEN_PREFIX)) return Optional.empty();
        String hash = LessonPackageReader.sha256(tokenValue.getBytes(StandardCharsets.UTF_8));
        Optional<StudioToken> found = dataManager.unconstrained().load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.tokenHash = :h").parameter("h", hash)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base")).optional();
        if (found.isEmpty()) return Optional.empty();
        StudioToken token = found.get();
        if (!token.getOwner().getId().equals(owner.getId())) return Optional.empty();
        if (Boolean.TRUE.equals(token.getRevoked())) return Optional.empty();
        if (token.getExpiresAt() != null && token.getExpiresAt().isBefore(now())) return Optional.empty();
        if (!Boolean.TRUE.equals(token.getOwner().getActive())) return Optional.empty();
        return Optional.of(token);
    }

    private void deleteTokensNamed(User owner, String name) {
        List<StudioToken> rows = dataManager.unconstrained().load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.owner.id = :o and t.name = :n")
                .parameter("o", owner.getId())
                .parameter("n", name)
                .list();
        if (!rows.isEmpty()) {
            dataManager.unconstrained().remove(rows.toArray());
        }
    }

    private User currentUser() {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u").parameter("u", access.username()).one();
    }

    private String randomPart() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private OffsetDateTime now() {
        return timeSource.now().toOffsetDateTime();
    }
}
