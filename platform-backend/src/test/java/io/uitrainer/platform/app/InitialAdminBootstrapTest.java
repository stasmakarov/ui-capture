package io.uitrainer.platform.app;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class InitialAdminBootstrapTest {

    @Test
    void createsAdminWhenMissingAndPasswordIsSet() {
        assertThat(InitialAdminBootstrap.plan(false, null, "correct-horse-battery"))
                .isEqualTo(InitialAdminBootstrap.Plan.CREATE);
    }

    @Test
    void replacesKnownDemoPassword() {
        assertThat(InitialAdminBootstrap.plan(true, InitialAdminBootstrap.DEMO_PASSWORD, "correct-horse-battery"))
                .isEqualTo(InitialAdminBootstrap.Plan.REPLACE_DEMO);
    }

    @Test
    void leavesExistingPassword() {
        assertThat(InitialAdminBootstrap.plan(true, "{bcrypt}already-set", "correct-horse-battery"))
                .isEqualTo(InitialAdminBootstrap.Plan.LEAVE);
        assertThat(InitialAdminBootstrap.plan(true, "{bcrypt}already-set", ""))
                .isEqualTo(InitialAdminBootstrap.Plan.LEAVE);
        assertThat(InitialAdminBootstrap.plan(true, "{bcrypt}already-set", null))
                .isEqualTo(InitialAdminBootstrap.Plan.LEAVE);
    }

    @Test
    void refusesStartupWithoutPasswordWhenAdminIsMissing() {
        assertThatThrownBy(() -> InitialAdminBootstrap.plan(false, null, " "))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("UITRAINER_ADMIN_PASSWORD")
                .hasMessageContaining("8090");
    }

    @Test
    void refusesToKeepDemoPassword() {
        assertThatThrownBy(() -> InitialAdminBootstrap.plan(true, "{noop}admin", null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("UITRAINER_ADMIN_PASSWORD");
    }
}
