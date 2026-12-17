package io.uitrainer.platform.app;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.AdminRole;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.core.Ordered;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * Первый администратор вне профилей dev и test.
 * Пароль берётся из {@code UITRAINER_ADMIN_PASSWORD} ({@code uitrainer.admin.initial-password}),
 * в журнал не пишется и в репозиторий не кладётся.
 * <p>
 * Если пользователя {@code admin} нет — создаёт его. Если пароль всё ещё демо-литерал
 * {@code {noop}admin} из старого changeset — заменяет. Любой другой пароль не трогает,
 * даже когда переменная по-прежнему задана. Пустое значение, когда пользователь нужен
 * или демо-пароль ещё действует, останавливает запуск.
 */
@Component
@Profile("!dev & !test")
@Order(Ordered.HIGHEST_PRECEDENCE)
public class InitialAdminBootstrap implements ApplicationRunner {

    static final String DEMO_PASSWORD = "{noop}admin";
    static final String USERNAME = "admin";
    private static final String RESOURCE = "resource";

    private static final Logger log = LoggerFactory.getLogger(InitialAdminBootstrap.class);

    private final DataManager dataManager;
    private final SystemAuthenticator systemAuthenticator;
    private final PasswordEncoder passwordEncoder;
    private final String initialPassword;

    public InitialAdminBootstrap(DataManager dataManager,
                                 SystemAuthenticator systemAuthenticator,
                                 PasswordEncoder passwordEncoder,
                                 @Value("${uitrainer.admin.initial-password:}") String initialPassword) {
        this.dataManager = dataManager;
        this.systemAuthenticator = systemAuthenticator;
        this.passwordEncoder = passwordEncoder;
        this.initialPassword = initialPassword;
    }

    @Override
    public void run(ApplicationArguments args) {
        systemAuthenticator.runWithSystem(this::ensureAdmin);
    }

    void ensureAdmin() {
        User admin = dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", USERNAME)
                .optional()
                .orElse(null);
        Plan plan = plan(admin != null, admin == null ? null : admin.getPassword(), initialPassword);
        if (plan == Plan.CREATE) {
            admin = dataManager.create(User.class);
            admin.setUsername(USERNAME);
            admin.setFirstName("Администратор");
            admin.setPassword(passwordEncoder.encode(initialPassword));
            admin.setActive(true);
            admin = dataManager.save(admin);
            log.info("Создан пользователь admin. Пароль взят из UITRAINER_ADMIN_PASSWORD и в журнал не пишется.");
        } else if (plan == Plan.REPLACE_DEMO) {
            admin.setPassword(passwordEncoder.encode(initialPassword));
            admin = dataManager.save(admin);
            log.warn("У пользователя admin заменён известный демо-пароль. Новое значение в журнал не пишется.");
        }
        if (admin != null) {
            ensureAdminRole(admin.getUsername());
        }
    }

    /**
     * @param userExists        учётка admin уже есть
     * @param storedPassword    текущий пароль или null, если учётки нет
     * @param configuredPassword значение UITRAINER_ADMIN_PASSWORD
     */
    static Plan plan(boolean userExists, String storedPassword, String configuredPassword) {
        boolean needsPassword = !userExists || DEMO_PASSWORD.equals(storedPassword);
        if (!needsPassword) {
            return Plan.LEAVE;
        }
        if (configuredPassword == null || configuredPassword.isBlank()) {
            throw new IllegalStateException(
                    "Не задан UITRAINER_ADMIN_PASSWORD. Задайте пароль пользователя admin до запуска и до открытия порта 8090.");
        }
        return userExists ? Plan.REPLACE_DEMO : Plan.CREATE;
    }

    private void ensureAdminRole(String username) {
        boolean exists = dataManager.load(RoleAssignmentEntity.class)
                .query("select r from sec_RoleAssignmentEntity r where r.username = :u and r.roleCode = :c and r.roleType = :t")
                .parameter("u", username)
                .parameter("c", AdminRole.CODE)
                .parameter("t", RESOURCE)
                .optional()
                .isPresent();
        if (exists) {
            return;
        }
        RoleAssignmentEntity assignment = dataManager.create(RoleAssignmentEntity.class);
        assignment.setUsername(username);
        assignment.setRoleCode(AdminRole.CODE);
        assignment.setRoleType(RESOURCE);
        dataManager.save(assignment);
    }

    enum Plan {
        CREATE,
        REPLACE_DEMO,
        LEAVE
    }
}
