package io.uitrainer.platform.app;

import org.junit.jupiter.api.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

class DevAdminChangelogTest {

    @Test
    void demoAdminSeedRunsOnlyInDevLiquibaseContext() throws Exception {
        Document document = changelog();
        NodeList changeSets = document.getElementsByTagName("changeSet");
        assertThat(changeSets.getLength()).isGreaterThanOrEqualTo(5);
        for (int i = 0; i < changeSets.getLength(); i++) {
            Element changeSet = (Element) changeSets.item(i);
            String id = changeSet.getAttribute("id");
            String context = changeSet.getAttribute("context");
            if ("1".equals(id) || "2".equals(id)) {
                assertThat(context).isEqualTo("!cuba");
            }
            if ("3".equals(id) || "4".equals(id) || "5".equals(id)) {
                assertThat(context).isEqualTo("dev");
            }
            if (changeSet.getTextContent().contains("{noop}admin")) {
                assertThat(context).isEqualTo("dev");
            }
        }
    }

    @Test
    void runtimeContextsKeepDevSeedOffProdAndTest() throws Exception {
        assertThat(resourceText("/application.properties"))
                .contains("main.liquibase.contexts=prod")
                .contains("uitrainer.admin.initial-password=${UITRAINER_ADMIN_PASSWORD:}");
        assertThat(resourceText("/application-dev.properties")).contains("main.liquibase.contexts=dev");
        assertThat(resourceText("/application-test.properties"))
                .contains("main.liquibase.contexts=test")
                .doesNotContain("{noop}admin");
    }

    @Test
    void deployEnvExampleRequiresAdminPasswordBeforePort() throws Exception {
        Path example = Path.of("..", "deploy", "app.env.example").toAbsolutePath().normalize();
        if (!Files.exists(example)) {
            example = Path.of("deploy", "app.env.example").toAbsolutePath().normalize();
        }
        String text = Files.readString(example, StandardCharsets.UTF_8);
        assertThat(text).contains("UITRAINER_ADMIN_PASSWORD=");
        assertThat(text).contains("8090");
        assertThat(text).doesNotContain("{noop}");
    }

    private static Document changelog() throws Exception {
        try (InputStream in = DevAdminChangelogTest.class.getResourceAsStream(
                "/io/uicapture/platform/liquibase/changelog/010-init-user.xml")) {
            assertThat(in).isNotNull();
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(false);
            return factory.newDocumentBuilder().parse(in);
        }
    }

    private static String resourceText(String path) throws Exception {
        try (InputStream in = DevAdminChangelogTest.class.getResourceAsStream(path)) {
            assertThat(in).as(path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
