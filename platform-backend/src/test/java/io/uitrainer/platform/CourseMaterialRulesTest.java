package io.uitrainer.platform;

import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import io.uitrainer.platform.service.CourseMaterialRules;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CourseMaterialRulesTest {

    @Test
    void rejectsJavascriptAndDataUrls() {
        CourseMaterial material = link("javascript:alert(1)");
        assertThatThrownBy(() -> CourseMaterialRules.validate(material))
                .isInstanceOf(ValidationException.class)
                .hasMessageContaining("http://");
        assertThatThrownBy(() -> CourseMaterialRules.validate(link("data:text/html,hi")))
                .isInstanceOf(ValidationException.class);
        assertThatThrownBy(() -> CourseMaterialRules.validate(link("file:///etc/passwd")))
                .isInstanceOf(ValidationException.class);
    }

    @Test
    void acceptsHttpAndHttps() {
        CourseMaterialRules.validate(link("https://example.test/npa"));
        CourseMaterialRules.validate(link("http://example.test/doc"));
    }

    @Test
    void rejectsExecutableAndHtmlUploads() {
        assertThatThrownBy(() -> CourseMaterialRules.assertAllowedFileName("virus.exe"))
                .isInstanceOf(ValidationException.class);
        assertThatThrownBy(() -> CourseMaterialRules.assertAllowedFileName("page.html"))
                .isInstanceOf(ValidationException.class);
        assertThatThrownBy(() -> CourseMaterialRules.assertAllowedFileName("icon.svg"))
                .isInstanceOf(ValidationException.class);
        CourseMaterialRules.assertAllowedFileName("guide.pdf");
        CourseMaterialRules.assertAllowedFileName("table.xlsx");
    }

    @Test
    void titleFromFileNameDropsExtension() {
        assertThat(CourseMaterialRules.titleFromFileName("Памятка курса.pdf")).isEqualTo("Памятка курса");
    }

    private static CourseMaterial link(String url) {
        CourseMaterial material = new CourseMaterial();
        material.setType(CourseMaterialType.LINK);
        material.setTitle("Ссылка");
        material.setExternalUrl(url);
        return material;
    }
}
