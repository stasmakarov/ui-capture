package io.uitrainer.platform.app;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.AdminRole;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Отдельная база: Liquibase с контекстом prod и создание admin из пароля окружения.
 */
@SpringBootTest
@ActiveProfiles("prod")
@TestPropertySource(properties = {
        "main.datasource.url=jdbc:postgresql://localhost:5432/uicapture_bootstrap?stringtype=unspecified",
        "main.datasource.username=jmix",
        "main.datasource.password=jmix",
        "main.liquibase.contexts=prod",
        "uitrainer.admin.initial-password=correct-horse-battery",
        "jmix.localfs.storage-dir=build/bootstrap-test-files",
        "vaadin.launch-browser=false"
})
class InitialAdminBootstrapStartupTest {

    private static final String INITIAL_PASSWORD = "correct-horse-battery";
    private static final String DATABASE = "uicapture_bootstrap";

    static {
        ensureDatabase();
    }

    /**
     * База не входит в docker-compose. Создаётся тем же admin-подключением, что и профиль dev
     * (по умолчанию jmix/jmix к postgres), если её ещё нет.
     */
    private static void ensureDatabase() {
        String adminUrl = System.getenv().getOrDefault(
                "UITRAINER_DEV_DBADMIN_URL", "jdbc:postgresql://localhost:5432/postgres");
        String adminUser = System.getenv().getOrDefault("UITRAINER_DEV_DBADMIN_USERNAME", "jmix");
        String adminPassword = System.getenv().getOrDefault("UITRAINER_DEV_DBADMIN_PASSWORD", "jmix");
        try (Connection connection = DriverManager.getConnection(adminUrl, adminUser, adminPassword);
             Statement statement = connection.createStatement()) {
            try (ResultSet existing = statement.executeQuery(
                    "SELECT 1 FROM pg_database WHERE datname = '" + DATABASE + "'")) {
                if (existing.next()) {
                    return;
                }
            }
            statement.execute("CREATE DATABASE " + DATABASE + " OWNER jmix");
        } catch (SQLException ex) {
            throw new IllegalStateException(
                    "Не удалось подготовить базу " + DATABASE + " через " + adminUser + " @ " + adminUrl, ex);
        }
    }

    @Autowired
    DataManager dataManager;
    @Autowired
    SystemAuthenticator systemAuthenticator;
    @Autowired
    PasswordEncoder passwordEncoder;
    @Autowired
    InitialAdminBootstrap bootstrap;

    @Test
    void prodContextCreatesAdminFromConfiguredPassword() {
        assertThat(bootstrap).isNotNull();
        systemAuthenticator.runWithSystem(() -> {
            User admin = dataManager.load(User.class)
                    .query("select u from User u where u.username = :u")
                    .parameter("u", "admin")
                    .one();
            assertThat(admin.getPassword()).doesNotContain("noop").isNotEqualTo(InitialAdminBootstrap.DEMO_PASSWORD);
            assertThat(passwordEncoder.matches(INITIAL_PASSWORD, admin.getPassword())).isTrue();
            assertThat(passwordEncoder.matches("admin", admin.getPassword())).isFalse();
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
