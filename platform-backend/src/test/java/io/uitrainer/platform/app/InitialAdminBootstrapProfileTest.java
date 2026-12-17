package io.uitrainer.platform.app;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.AdminRole;
import io.uitrainer.platform.view.login.LoginView;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class InitialAdminBootstrapProfileTest {

    @Autowired
    ObjectProvider<InitialAdminBootstrap> bootstrap;
    @Autowired
    Environment environment;
    @Autowired
    DataManager dataManager;
    @Autowired
    SystemAuthenticator systemAuthenticator;

    @Test
    void prodBootstrapStaysOutOfTestProfile() {
        assertThat(bootstrap.getIfAvailable()).isNull();
        assertThat(environment.getProperty("main.liquibase.contexts")).isEqualTo("test");
        assertThat(LoginView.showDemoHint(environment)).isFalse();
    }

    @Test
    void testProfileStillHasAdminRole() {
        systemAuthenticator.runWithSystem(() -> {
            User admin = dataManager.load(User.class)
                    .query("select u from User u where u.username = :u")
                    .parameter("u", "admin")
                    .one();
            assertThat(admin.getActive()).isTrue();
            boolean role = dataManager.load(RoleAssignmentEntity.class)
                    .query("select r from sec_RoleAssignmentEntity r where r.username = :u and r.roleCode = :c and r.roleType = 'resource'")
                    .parameter("u", "admin")
                    .parameter("c", AdminRole.CODE)
                    .optional()
                    .isPresent();
            assertThat(role).isTrue();
        });
    }
}
