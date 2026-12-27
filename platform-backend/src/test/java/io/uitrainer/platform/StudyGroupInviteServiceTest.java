package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.StudyGroupInvite;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.GroupLifecycleService;
import io.uitrainer.platform.service.SelfRegistrationService;
import io.uitrainer.platform.service.StudyGroupInviteService;
import io.uitrainer.platform.service.UserProvisioning;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class StudyGroupInviteServiceTest {

    @Autowired StudyGroupInviteService invites;
    @Autowired GroupLifecycleService groupLifecycle;
    @Autowired SelfRegistrationService registration;
    @Autowired UserProvisioning provisioning;
    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void ownerCreatesInviteAndStudentJoinsOnce() {
        StudyGroup group = activeGroup("invite-join");
        StudyGroupInvite invite = auth.withUser("trainer", () -> invites.create(group.getId(), null, null));
        assertThat(invite.getCode()).hasSize(8);
        assertThat(invite.getActive()).isTrue();
        assertThat(invite.getUsedCount()).isZero();

        User extra = extraStudent("join");
        Map<String, Object> first = auth.withUser(extra.getUsername(), () -> invites.joinCurrent(invite.getCode().toLowerCase()));
        assertThat(first.get("created")).isEqualTo(true);
        assertThat(first.get("groupName")).isEqualTo(group.getName());
        assertThat(memberCount(group.getId(), extra.getId())).isEqualTo(1);
        assertThat(progressCount(group.getId(), extra.getId())).isEqualTo(1);
        assertThat(reload(invite).getUsedCount()).isEqualTo(1);

        Map<String, Object> second = auth.withUser(extra.getUsername(), () -> invites.joinCurrent(" " + invite.getCode() + " "));
        assertThat(second.get("created")).isEqualTo(false);
        assertThat(second.get("alreadyMember")).isEqualTo(true);
        assertThat(reload(invite).getUsedCount()).isEqualTo(1);
        assertThat(memberCount(group.getId(), extra.getId())).isEqualTo(1);
    }

    @Test
    void previewReportsExpiryRevocationLimitAndClosedGroup() {
        StudyGroup group = activeGroup("invite-preview");
        StudyGroupInvite invite = auth.withUser("trainer", () -> invites.create(group.getId(), null, 1));

        Map<String, Object> valid = invites.preview(invite.getCode());
        assertThat(valid.get("valid")).isEqualTo(true);
        assertThat(valid.get("groupName")).isEqualTo(group.getName());
        assertThat(valid.get("courseCount")).isEqualTo(1);

        User first = extraStudent("lim1");
        auth.withUser(first.getUsername(), () -> invites.joinCurrent(invite.getCode()));
        Map<String, Object> limited = invites.preview(invite.getCode());
        assertThat(limited.get("valid")).isEqualTo(false);
        assertThat(limited.get("reason")).isEqualTo(StudyGroupInviteService.REASON_LIMIT_REACHED);

        User second = extraStudent("lim2");
        assertThatThrownBy(() -> auth.withUser(second.getUsername(), () -> invites.joinCurrent(invite.getCode())))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("Лимит");

        StudyGroupInvite expired = auth.withUser("trainer", () -> invites.create(group.getId(), OffsetDateTime.now().plusDays(1), null));
        expired.setExpiresAt(OffsetDateTime.now().minusMinutes(1));
        auth.withSystem(() -> dataManager.save(expired));
        Map<String, Object> expiredPreview = invites.preview(expired.getCode());
        assertThat(expiredPreview.get("reason")).isEqualTo(StudyGroupInviteService.REASON_EXPIRED);

        StudyGroupInvite revoked = auth.withUser("trainer", () -> invites.create(group.getId(), null, null));
        auth.withUser("trainer", () -> invites.revoke(group.getId()));
        Map<String, Object> revokedPreview = invites.preview(revoked.getCode());
        assertThat(revokedPreview.get("reason")).isEqualTo(StudyGroupInviteService.REASON_REVOKED);

        StudyGroup closed = activeGroup("invite-closed");
        StudyGroupInvite closedInvite = auth.withUser("trainer", () -> invites.create(closed.getId(), null, null));
        auth.withUser("trainer", () -> groupLifecycle.close(closed.getId()));
        Map<String, Object> closedPreview = invites.preview(closedInvite.getCode());
        assertThat(closedPreview.get("reason")).isEqualTo(StudyGroupInviteService.REASON_GROUP_CLOSED);
        User late = extraStudent("closed");
        assertThatThrownBy(() -> auth.withUser(late.getUsername(), () -> invites.joinCurrent(closedInvite.getCode())))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("закрыта");
    }

    @Test
    void regenerateRevokesPreviousCode() {
        StudyGroup group = activeGroup("invite-regen");
        StudyGroupInvite first = auth.withUser("trainer", () -> invites.create(group.getId(), null, null));
        StudyGroupInvite second = auth.withUser("director", () -> invites.regenerate(group.getId(), null, 5));
        assertThat(second.getCode()).isNotEqualTo(first.getCode());
        assertThat(reload(first).getActive()).isFalse();
        assertThat(invites.preview(first.getCode()).get("reason")).isEqualTo(StudyGroupInviteService.REASON_REVOKED);
        assertThat(invites.preview(second.getCode()).get("valid")).isEqualTo(true);
    }

    @Test
    void otherTrainerCannotCreateInvite() {
        StudyGroup group = activeGroup("invite-owner");
        assertThatThrownBy(() -> auth.withUser("trainer2", () -> invites.create(group.getId(), null, null)))
                .isInstanceOf(AccessException.class);
    }

    @Test
    void registrationWithInviteEnrollsStudent() {
        StudyGroup group = activeGroup("invite-reg");
        StudyGroupInvite invite = auth.withUser("admin", () -> invites.create(group.getId(), null, null));
        String email = "inv-" + UUID.randomUUID().toString().substring(0, 8) + "@example.ru";
        Map<String, Object> created = registration.register("Анна", "Новикова", email, null, "secret1", null, invite.getCode());
        assertThat(created.get("groupJoined")).isEqualTo(true);
        assertThat(created.get("groupId")).isEqualTo(group.getId());
        User user = dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", email)
                .one();
        assertThat(memberCount(group.getId(), user.getId())).isEqualTo(1);
        assertThat(reload(invite).getUsedCount()).isEqualTo(1);
    }

    @Test
    void normalizeAcceptsUrlAndMixedCase() {
        assertThat(StudyGroupInviteService.normalizeCode(" ab-cd 12 ")).isEqualTo("ABCD12");
        assertThat(StudyGroupInviteService.normalizeCode("https://portal.test/join/xyZ9k2mn")).isEqualTo("XYZ9K2MN");
    }

    private StudyGroup activeGroup(String prefix) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("inv"));
            course.setTitle("Курс " + prefix);
            course.setOwner(user("trainer"));
            course.setStatus(CourseStatus.PUBLISHED);
            course.setContainsSensitiveData(false);
            course = dataManager.save(course);

            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName(prefix + "-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(user("trainer"));
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            group = dataManager.save(group);

            GroupCourse line = dataManager.create(GroupCourse.class);
            line.setGroup(group);
            line.setCourse(course);
            line.setSortOrder(1);
            dataManager.save(line);
            return groupLifecycle.activate(group.getId());
        });
    }

    private User extraStudent(String prefix) {
        String login = prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
        return auth.withSystem(() -> provisioning.createUser(login, "Имя", "Студент", login, StudentRole.CODE));
    }

    private StudyGroupInvite reload(StudyGroupInvite invite) {
        return dataManager.unconstrained().load(StudyGroupInvite.class).id(invite.getId()).one();
    }

    private long memberCount(UUID groupId, UUID studentId) {
        return dataManager.unconstrained().loadValue(
                        "select count(m) from uic_GroupMember m where m.group.id = :g and m.student.id = :s", Long.class)
                .parameter("g", groupId)
                .parameter("s", studentId)
                .one();
    }

    private long progressCount(UUID groupId, UUID studentId) {
        return dataManager.unconstrained().loadValue(
                        "select count(p) from uic_GroupCourseProgress p where p.group.id = :g and p.student.id = :s", Long.class)
                .parameter("g", groupId)
                .parameter("s", studentId)
                .one();
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
