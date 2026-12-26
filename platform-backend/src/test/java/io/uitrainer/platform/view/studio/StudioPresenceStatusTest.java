package io.uitrainer.platform.view.studio;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class StudioPresenceStatusTest {

    @Test
    void olderRunningStudioIsReportedWithUpdateHint() {
        StudioPresenceStatus.View view = StudioPresenceStatus.fromProbe("ok:0.7.0", "0.8.0");
        assertThat(view.status()).isEqualTo("Запущена версия 0.7.0 — доступно обновление до 0.8.0");
        assertThat(view.offerInstall()).isTrue();
        assertThat(view.status()).doesNotContain("Не найдена");
    }

    @Test
    void currentVersionStaysInstalled() {
        StudioPresenceStatus.View view = StudioPresenceStatus.fromProbe("ok:0.8.0", "0.8.0");
        assertThat(view.status()).isEqualTo("Установлена, версия 0.8.0");
        assertThat(view.offerInstall()).isFalse();
    }

    @Test
    void reachableStudioWithoutReadableVersionIsFound() {
        StudioPresenceStatus.View view = StudioPresenceStatus.fromProbe("found", "0.8.0");
        assertThat(view.status()).contains("Студия найдена");
        assertThat(view.status()).contains("0.8.0");
        assertThat(view.status()).doesNotContain("Не найдена");
    }

    @Test
    void missingStudioKeepsNotRunningWording() {
        StudioPresenceStatus.View view = StudioPresenceStatus.fromProbe("missing", "0.8.0");
        assertThat(view.status()).isEqualTo("Не найдена на этом компьютере (или не запущена)");
        assertThat(view.offerInstall()).isTrue();
    }

    @Test
    void probeJsFallsBackToHealthAndNoCors() {
        assertThat(StudioPresence.PROBE_JS).contains("/api/presence");
        assertThat(StudioPresence.PROBE_JS).contains("/api/health");
        assertThat(StudioPresence.PROBE_JS).contains("no-cors");
        assertThat(StudioPresence.PROBE_JS).contains("targetAddressSpace: 'loopback'");
        assertThat(StudioPresence.PROBE_JS).doesNotContain("targetAddressSpace: 'local'");
        assertThat(StudioPresence.PROBE_JS).contains("44731");
        assertThat(StudioLaunch.LAUNCH_JS).contains("targetAddressSpace: 'loopback'");
        assertThat(StudioLaunch.LAUNCH_JS).doesNotContain("targetAddressSpace: 'local'");
    }
}
