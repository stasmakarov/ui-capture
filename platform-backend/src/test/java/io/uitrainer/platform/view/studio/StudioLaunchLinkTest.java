package io.uitrainer.platform.view.studio;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class StudioLaunchLinkTest {

    @Test
    void studioLinkBindsCourseServerAndTicket() {
        assertThat(StudioLaunch.studioLink("http://localhost:8090", "uictk_abc", "6f0c"))
                .isEqualTo("uitrainer://new?course=6f0c&server=http%3A%2F%2Flocalhost%3A8090&ticket=uictk_abc&mode=record");
    }

    @Test
    void studioLinkCarriesCreateModeAndDefaultsUnknownToRecord() {
        assertThat(StudioLaunch.studioLink("http://localhost:8090", "uictk_abc", "6f0c", "screenshots"))
                .endsWith("&mode=screenshots");
        assertThat(StudioLaunch.studioLink("http://localhost:8090", "uictk_abc", "6f0c", "video"))
                .endsWith("&mode=video");
        assertThat(StudioLaunch.normalizeMode(null)).isEqualTo("record");
        assertThat(StudioLaunch.normalizeMode("unknown")).isEqualTo("record");
        assertThat(StudioLaunch.LAUNCH_JS).contains("launch-status");
        assertThat(StudioLaunch.LAUNCH_JS).contains("visibilitychange");
        assertThat(StudioLaunch.LAUNCH_JS).contains("12000");
        assertThat(StudioLaunch.LAUNCH_JS).contains("desktopHandled");
        assertThat(StudioLaunch.LAUNCH_JS).contains("if (await desktopHandled())");
    }

    @Test
    void missingCourseStaysAnEmptyParameter() {
        assertThat(StudioLaunch.studioLink("http://localhost:8090", "uictk_abc", ""))
                .startsWith("uitrainer://new?course=&server=");
    }
}
