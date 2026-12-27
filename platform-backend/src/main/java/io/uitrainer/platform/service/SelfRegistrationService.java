package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Service
public class SelfRegistrationService {

    public static final String DUPLICATE_MESSAGE =
            "Пользователь с таким email уже зарегистрирован. Войдите в аккаунт.";

    private final DataManager dataManager;
    private final UserProvisioning provisioning;
    private final RussianEmailValidator emails;
    private final SelfEnrollmentService enrollments;
    private final StudyGroupInviteService invites;
    private final SystemAuthenticator systemAuthenticator;

    public SelfRegistrationService(DataManager dataManager, UserProvisioning provisioning,
                                   RussianEmailValidator emails, SelfEnrollmentService enrollments,
                                   StudyGroupInviteService invites,
                                   SystemAuthenticator systemAuthenticator) {
        this.dataManager = dataManager;
        this.provisioning = provisioning;
        this.emails = emails;
        this.enrollments = enrollments;
        this.invites = invites;
        this.systemAuthenticator = systemAuthenticator;
    }

    @Transactional
    public Map<String, Object> register(String firstName, String lastName, String email, String phone,
                                        String password, UUID courseId) {
        return register(firstName, lastName, email, phone, password, courseId, null);
    }

    @Transactional
    public Map<String, Object> register(String firstName, String lastName, String email, String phone,
                                        String password, UUID courseId, String inviteCode) {
        if (firstName == null || firstName.isBlank() || lastName == null || lastName.isBlank()) {
            throw new ValidationException("Укажите имя и фамилию");
        }
        String normalized = emails.requireAllowed(email);
        if (password == null || password.length() < 6) {
            throw new ValidationException("Пароль должен содержать не меньше 6 символов");
        }
        if (emailTaken(normalized)) {
            throw new ConflictException(DUPLICATE_MESSAGE);
        }
        if (courseId != null) {
            enrollments.requireOpenCourse(courseId);
        }
        String normalizedInvite = inviteCode == null ? "" : StudyGroupInviteService.normalizeCode(inviteCode);
        if (!normalizedInvite.isEmpty()) {
            invites.requireRedeemable(normalizedInvite);
        }
        User created;
        try {
            created = systemAuthenticator.withSystem(() -> provisioning.createUser(
                    normalized, firstName.trim(), lastName.trim(), password, StudentRole.CODE));
        } catch (IllegalArgumentException e) {
            if (e.getMessage() != null && e.getMessage().contains("логином")) {
                throw new ConflictException(DUPLICATE_MESSAGE);
            }
            throw new ValidationException(e.getMessage());
        }
        created.setEmail(normalized);
        if (phone != null && !phone.isBlank()) {
            created.setPhone(phone.trim());
        }
        created.setActive(true);
        User saved = dataManager.unconstrained().save(created);
        boolean enrolled = false;
        if (courseId != null) {
            enrollments.enroll(saved, courseId);
            enrolled = true;
        }
        Map<String, Object> joined = null;
        if (!normalizedInvite.isEmpty()) {
            joined = invites.joinAs(saved, normalizedInvite);
            enrolled = true;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", saved.getId());
        out.put("username", saved.getUsername());
        out.put("email", saved.getEmail());
        out.put("firstName", saved.getFirstName());
        out.put("lastName", saved.getLastName());
        out.put("enrolled", enrolled);
        if (courseId != null) {
            out.put("courseId", courseId);
        }
        if (joined != null) {
            out.put("inviteCode", normalizedInvite);
            out.put("groupId", joined.get("groupId"));
            out.put("groupName", joined.get("groupName"));
            out.put("groupJoined", true);
        }
        return out;
    }

    private boolean emailTaken(String normalized) {
        Long count = dataManager.unconstrained().loadValue(
                        "select count(u) from User u where lower(u.username) = :e or lower(u.email) = :e",
                        Long.class)
                .parameter("e", normalized)
                .one();
        return count != null && count > 0;
    }
}
