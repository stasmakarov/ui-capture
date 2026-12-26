package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.core.usersubstitution.UserSubstitutionManager;
import io.jmix.securitydata.entity.UserSubstitutionEntity;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class StudyGroupListQueryTest {

    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;
    @Autowired UserSubstitutionManager substitutions;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void notClosedFilterKeepsCreatedAndActiveGroups() {
        String prefix = "flt-" + UUID.randomUUID().toString().substring(0, 8);
        StudyGroup created = saveGroup("trainer", prefix + "-created", GroupStatus.CREATED);
        StudyGroup active = saveGroup("trainer", prefix + "-active", GroupStatus.ACTIVE);
        StudyGroup closed = saveGroup("trainer", prefix + "-closed", GroupStatus.CLOSED);

        List<String> visible = auth.withUser("trainer", () -> dataManager.load(StudyGroup.class)
                .query("select g from uic_StudyGroup g where g.status <> :closed order by g.name")
                .parameter("closed", GroupStatus.CLOSED.getId())
                .list()
                .stream()
                .map(StudyGroup::getName)
                .toList());

        assertThat(visible).contains(created.getName(), active.getName());
        assertThat(visible).doesNotContain(closed.getName());

        List<String> withPlan = auth.withUser("trainer", () -> dataManager.load(StudyGroup.class)
                .query("select g from uic_StudyGroup g where g.status <> :closed order by g.name")
                .parameter("closed", GroupStatus.CLOSED.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("owner", FetchPlan.BASE)
                        .add("courses", FetchPlan.BASE)
                        .add("members", FetchPlan.BASE))
                .list()
                .stream()
                .map(StudyGroup::getName)
                .toList());
        assertThat(withPlan).contains(created.getName(), active.getName());
        assertThat(withPlan).doesNotContain(closed.getName());
    }

    @Test
    void substitutedTrainerSeesOwnOpenGroupsWithoutClosedOnes() {
        String prefix = "sub-" + UUID.randomUUID().toString().substring(0, 8);
        StudyGroup created = saveGroup("trainer2", prefix + "-created", GroupStatus.CREATED);
        StudyGroup active = saveGroup("trainer2", prefix + "-active", GroupStatus.ACTIVE);
        StudyGroup closed = saveGroup("trainer2", prefix + "-closed", GroupStatus.CLOSED);
        StudyGroup foreign = saveGroup("trainer", prefix + "-foreign", GroupStatus.ACTIVE);

        auth.withUser("admin", () -> {
            UserSubstitutionEntity row = dataManager.create(UserSubstitutionEntity.class);
            row.setUsername("admin");
            row.setSubstitutedUsername("trainer2");
            return dataManager.save(row);
        });

        List<String> visible = auth.withUser("admin", () -> {
            substitutions.substituteUser("trainer2");
            return dataManager.load(StudyGroup.class)
                    .query("select g from uic_StudyGroup g where g.status <> :closed order by g.name")
                    .parameter("closed", GroupStatus.CLOSED.getId())
                    .list()
                    .stream()
                    .map(StudyGroup::getName)
                    .toList();
        });

        assertThat(visible).contains(created.getName(), active.getName());
        assertThat(visible).doesNotContain(closed.getName(), foreign.getName());
    }

    private StudyGroup saveGroup(String ownerUsername, String name, GroupStatus status) {
        return auth.withUser(ownerUsername, () -> {
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName(name);
            group.setOwner(user(ownerUsername));
            group.setStatus(status);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            return dataManager.save(group);
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
