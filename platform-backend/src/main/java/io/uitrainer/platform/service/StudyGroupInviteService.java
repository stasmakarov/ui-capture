package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.TimeSource;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.data.exception.UniqueConstraintViolationException;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.StudyGroupInvite;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/** Приглашения в учебную группу: код, ссылка, отзыв и вступление студента. */
@Service
public class StudyGroupInviteService {

    public static final String REASON_NOT_FOUND = "NOT_FOUND";
    public static final String REASON_REVOKED = "REVOKED";
    public static final String REASON_EXPIRED = "EXPIRED";
    public static final String REASON_LIMIT_REACHED = "LIMIT_REACHED";
    public static final String REASON_GROUP_CLOSED = "GROUP_CLOSED";

    static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    static final int CODE_LENGTH = 8;
    private static final int CODE_ATTEMPTS = 12;

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final TimeSource timeSource;
    private final SystemAuthenticator systemAuthenticator;
    private final String portalUrl;
    private final SecureRandom random = new SecureRandom();

    public StudyGroupInviteService(DataManager dataManager, CurrentUserAccess access, TimeSource timeSource,
                                   SystemAuthenticator systemAuthenticator,
                                   @Value("${uitrainer.portal.url:}") String portalUrl) {
        this.dataManager = dataManager;
        this.access = access;
        this.timeSource = timeSource;
        this.systemAuthenticator = systemAuthenticator;
        this.portalUrl = portalUrl;
    }

    public static String normalizeCode(String raw) {
        if (raw == null) {
            return "";
        }
        String value = raw.trim();
        int join = value.toLowerCase(Locale.ROOT).lastIndexOf("/join/");
        if (join >= 0) {
            value = value.substring(join + 6);
            int cut = indexOfAny(value, '/', '?', '#');
            if (cut >= 0) {
                value = value.substring(0, cut);
            }
        }
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch == ' ' || ch == '-' || ch == '_') {
                continue;
            }
            out.append(ch);
        }
        return out.toString().trim().toUpperCase(Locale.ROOT);
    }

    public String inviteLink(String code) {
        String normalized = normalizeCode(code);
        if (normalized.isEmpty()) {
            return "";
        }
        String portal = MainView.normalizedUrl(portalUrl);
        if (portal == null) {
            return "/join/" + normalized;
        }
        return portal + "/join/" + normalized;
    }

    public boolean portalUrlConfigured() {
        return MainView.normalizedUrl(portalUrl) != null;
    }

    public StudyGroupInvite activeInvite(UUID groupId) {
        requireManage(groupId);
        return findActive(groupId);
    }

    @Transactional
    public StudyGroupInvite create(UUID groupId, OffsetDateTime expiresAt, Integer maxUses) {
        StudyGroup group = requireManage(groupId);
        if (group.getStatus() == GroupStatus.CLOSED) {
            throw new ConflictException("Нельзя создать приглашение для закрытой группы");
        }
        if (expiresAt != null && !expiresAt.isAfter(timeSource.now().toOffsetDateTime())) {
            throw new ValidationException("Срок приглашения должен быть в будущем");
        }
        if (maxUses != null && maxUses < 1) {
            throw new ValidationException("Лимит использований должен быть не меньше 1");
        }
        deactivateActive(groupId);
        StudyGroupInvite invite = dataManager.unconstrained().create(StudyGroupInvite.class);
        invite.setGroup(group);
        invite.setActive(true);
        invite.setExpiresAt(expiresAt);
        invite.setMaxUses(maxUses);
        invite.setUsedCount(0);
        return saveWithUniqueCode(invite);
    }

    @Transactional
    public StudyGroupInvite revoke(UUID groupId) {
        requireManage(groupId);
        StudyGroupInvite invite = findActive(groupId);
        if (invite == null) {
            throw new ConflictException("Активного приглашения нет");
        }
        invite.setActive(false);
        return dataManager.unconstrained().save(invite);
    }

    @Transactional
    public StudyGroupInvite regenerate(UUID groupId, OffsetDateTime expiresAt, Integer maxUses) {
        return create(groupId, expiresAt, maxUses);
    }

    public Map<String, Object> preview(String rawCode) {
        String code = normalizeCode(rawCode);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", code.isEmpty() ? null : code);
        if (code.isEmpty()) {
            return invalid(out, REASON_NOT_FOUND, "Приглашение не найдено");
        }
        StudyGroupInvite invite = findByCode(code);
        if (invite == null) {
            return invalid(out, REASON_NOT_FOUND, "Приглашение не найдено");
        }
        StudyGroup group = invite.getGroup();
        fillGroupPreview(out, group);
        String reason = invalidReason(invite, group, false);
        if (reason != null) {
            return invalid(out, reason, reasonMessage(reason));
        }
        out.put("valid", true);
        out.put("reason", null);
        out.put("message", null);
        return out;
    }

    @Transactional
    public Map<String, Object> joinCurrent(String rawCode) {
        if (!access.isStudent()) {
            throw new AccessException("Вступить в группу по приглашению может только студент");
        }
        return joinAs(currentUser(), rawCode);
    }

    @Transactional
    public Map<String, Object> joinAs(User student, String rawCode) {
        if (student == null || student.getId() == null) {
            throw new AccessException("Студент не найден");
        }
        if (!hasStudentRole(student.getUsername())) {
            throw new AccessException("Вступить в группу по приглашению может только студент");
        }
        String code = normalizeCode(rawCode);
        if (code.isEmpty()) {
            throw new ValidationException("Укажите код приглашения");
        }
        StudyGroupInvite invite = findByCode(code);
        if (invite == null) {
            throw new AccessException("Приглашение не найдено");
        }
        StudyGroup group = invite.getGroup();
        boolean already = isMember(group.getId(), student.getId());
        String reason = invalidReason(invite, group, already);
        if (reason != null) {
            throw new ConflictException(reasonMessage(reason));
        }
        boolean created = false;
        if (!already) {
            created = addMember(group, student);
            if (created) {
                incrementUsed(invite);
            }
        }
        boolean member = already || created || isMember(group.getId(), student.getId());
        return joinSummary(group, created, member && !created);
    }

    public void requireRedeemable(String rawCode) {
        Map<String, Object> preview = preview(rawCode);
        if (!Boolean.TRUE.equals(preview.get("valid"))) {
            Object message = preview.get("message");
            throw new ConflictException(message == null ? "Приглашение недействительно" : message.toString());
        }
    }

    private Map<String, Object> joinSummary(StudyGroup group, boolean created, boolean alreadyMember) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("groupId", group.getId());
        out.put("groupName", group.getName());
        out.put("status", group.getStatus() == null ? null : group.getStatus().getId());
        out.put("joined", true);
        out.put("created", created);
        out.put("alreadyMember", alreadyMember);
        List<Map<String, Object>> courses = courseSummaries(group.getId());
        out.put("courseCount", courses.size());
        out.put("courses", courses);
        return out;
    }

    private boolean addMember(StudyGroup group, User student) {
        if (isMember(group.getId(), student.getId())) {
            return false;
        }
        AtomicBoolean created = new AtomicBoolean(false);
        try {
            systemAuthenticator.withSystem(() -> {
                if (isMember(group.getId(), student.getId())) {
                    return null;
                }
                GroupMember member = dataManager.unconstrained().create(GroupMember.class);
                member.setGroup(group);
                member.setStudent(student);
                dataManager.unconstrained().save(member);
                created.set(true);
                return null;
            });
            return created.get();
        } catch (RuntimeException e) {
            if (isMember(group.getId(), student.getId())) {
                return false;
            }
            throw e;
        }
    }

    private void incrementUsed(StudyGroupInvite invite) {
        StudyGroupInvite fresh = dataManager.unconstrained().load(StudyGroupInvite.class)
                .id(invite.getId())
                .fetchPlan(FetchPlan.BASE)
                .one();
        int used = fresh.getUsedCount() == null ? 0 : fresh.getUsedCount();
        if (fresh.getMaxUses() != null && used >= fresh.getMaxUses()) {
            throw new ConflictException(reasonMessage(REASON_LIMIT_REACHED));
        }
        fresh.setUsedCount(used + 1);
        dataManager.unconstrained().save(fresh);
    }

    private String invalidReason(StudyGroupInvite invite, StudyGroup group, boolean alreadyMember) {
        if (!Boolean.TRUE.equals(invite.getActive())) {
            return REASON_REVOKED;
        }
        if (group == null || group.getStatus() == GroupStatus.CLOSED) {
            return REASON_GROUP_CLOSED;
        }
        OffsetDateTime expiresAt = invite.getExpiresAt();
        if (expiresAt != null && !expiresAt.isAfter(timeSource.now().toOffsetDateTime())) {
            return REASON_EXPIRED;
        }
        if (!alreadyMember && invite.getMaxUses() != null) {
            int used = invite.getUsedCount() == null ? 0 : invite.getUsedCount();
            if (used >= invite.getMaxUses()) {
                return REASON_LIMIT_REACHED;
            }
        }
        return null;
    }

    static String reasonMessage(String reason) {
        if (REASON_REVOKED.equals(reason)) {
            return "Приглашение отозвано";
        }
        if (REASON_EXPIRED.equals(reason)) {
            return "Срок приглашения истек";
        }
        if (REASON_LIMIT_REACHED.equals(reason)) {
            return "Лимит использований приглашения исчерпан";
        }
        if (REASON_GROUP_CLOSED.equals(reason)) {
            return "Группа закрыта";
        }
        return "Приглашение не найдено";
    }

    private Map<String, Object> invalid(Map<String, Object> out, String reason, String message) {
        out.put("valid", false);
        out.put("reason", reason);
        out.put("message", message);
        return out;
    }

    private void fillGroupPreview(Map<String, Object> out, StudyGroup group) {
        if (group == null) {
            return;
        }
        out.put("groupName", group.getName());
        List<Map<String, Object>> courses = courseSummaries(group.getId());
        out.put("courseCount", courses.size());
        List<String> names = new ArrayList<>();
        for (Map<String, Object> course : courses) {
            Object title = course.get("title");
            if (title != null) {
                names.add(title.toString());
            }
        }
        out.put("courseNames", names);
    }

    private List<Map<String, Object>> courseSummaries(UUID groupId) {
        List<GroupCourse> lines = dataManager.unconstrained().load(GroupCourse.class)
                .query("select c from uic_GroupCourse c where c.group.id = :g order by c.sortOrder")
                .parameter("g", groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .list();
        List<Map<String, Object>> courses = new ArrayList<>();
        for (GroupCourse line : lines) {
            if (line.getCourse() == null) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("courseId", line.getCourse().getId());
            row.put("title", line.getCourse().getTitle());
            courses.add(row);
        }
        return courses;
    }

    private StudyGroupInvite saveWithUniqueCode(StudyGroupInvite invite) {
        RuntimeException last = null;
        for (int i = 0; i < CODE_ATTEMPTS; i++) {
            invite.setCode(randomCode());
            try {
                return dataManager.unconstrained().save(invite);
            } catch (UniqueConstraintViolationException | DataIntegrityViolationException e) {
                last = e;
            }
        }
        throw new ConflictException(last == null
                ? "Не удалось создать уникальный код приглашения"
                : "Не удалось создать уникальный код приглашения");
    }

    private String randomCode() {
        StringBuilder code = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) {
            code.append(CODE_ALPHABET.charAt(random.nextInt(CODE_ALPHABET.length())));
        }
        return code.toString();
    }

    private void deactivateActive(UUID groupId) {
        List<StudyGroupInvite> active = dataManager.unconstrained().load(StudyGroupInvite.class)
                .query("select i from uic_StudyGroupInvite i where i.group.id = :g and i.active = true")
                .parameter("g", groupId)
                .fetchPlan(FetchPlan.BASE)
                .list();
        for (StudyGroupInvite invite : active) {
            invite.setActive(false);
            dataManager.unconstrained().save(invite);
        }
    }

    private StudyGroupInvite findActive(UUID groupId) {
        return dataManager.unconstrained().load(StudyGroupInvite.class)
                .query("select i from uic_StudyGroupInvite i where i.group.id = :g and i.active = true order by i.createdDate desc")
                .parameter("g", groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("group", FetchPlan.BASE))
                .optional()
                .orElse(null);
    }

    private StudyGroupInvite findByCode(String code) {
        return dataManager.unconstrained().load(StudyGroupInvite.class)
                .query("select i from uic_StudyGroupInvite i where i.code = :c")
                .parameter("c", code)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("group", g -> g.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE)))
                .optional()
                .orElse(null);
    }

    private boolean isMember(UUID groupId, UUID studentId) {
        Long count = dataManager.unconstrained().loadValue(
                        "select count(m) from uic_GroupMember m where m.group.id = :g and m.student.id = :s",
                        Long.class)
                .parameter("g", groupId)
                .parameter("s", studentId)
                .one();
        return count != null && count > 0;
    }

    private StudyGroup requireManage(UUID groupId) {
        if (groupId == null) {
            throw new ValidationException("Не задана группа");
        }
        StudyGroup group = dataManager.unconstrained().load(StudyGroup.class)
                .id(groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Группа не найдена"));
        if (!canManage(group)) {
            throw new AccessException("Приглашения может создавать владелец группы, директор или администратор");
        }
        return group;
    }

    public boolean canManage(StudyGroup group) {
        if (access.isAdmin() || access.isDirector()) {
            return true;
        }
        if (!access.isTrainer() || group == null || group.getId() == null) {
            return false;
        }
        StudyGroup loaded = dataManager.unconstrained().load(StudyGroup.class)
                .id(group.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .optional()
                .orElse(null);
        return loaded != null && loaded.getOwner() != null
                && access.username() != null
                && access.username().equals(loaded.getOwner().getUsername());
    }

    private User currentUser() {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .one();
    }

    private boolean hasStudentRole(String username) {
        if (username == null) {
            return false;
        }
        return dataManager.unconstrained().load(RoleAssignmentEntity.class)
                .query("select r from sec_RoleAssignmentEntity r where r.username = :u and r.roleCode = :c and r.roleType = 'resource'")
                .parameter("u", username)
                .parameter("c", StudentRole.CODE)
                .optional()
                .isPresent();
    }

    private static int indexOfAny(String value, char... chars) {
        int best = -1;
        for (char ch : chars) {
            int at = value.indexOf(ch);
            if (at >= 0 && (best < 0 || at < best)) {
                best = at;
            }
        }
        return best;
    }
}
