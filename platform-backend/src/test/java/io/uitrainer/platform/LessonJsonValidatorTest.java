package io.uitrainer.platform;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.uitrainer.platform.service.LessonJsonValidator;
import io.uitrainer.platform.service.PackageException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class LessonJsonValidatorTest {

    private final LessonJsonValidator validator = new LessonJsonValidator();
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void acceptsScreenshotLessonWithEmptyHtmlAndHotspotOptions() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(
                TestPackages.screenshotLessonFiles("shot-valid", "Скриншоты").get("lesson.json"));
        assertThatCode(() -> validator.validate(lesson)).doesNotThrowAnyException();
    }

    @Test
    void rejectsInvalidSourceKind() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-bad-meta", "Скриншоты").get("lesson.json"));
        ((ObjectNode) lesson.get("meta")).put("sourceKind", "hybrid");
        assertThatThrownBy(() -> validator.validate(lesson))
                .isInstanceOf(PackageException.class)
                .hasMessageContaining("sourceKind");
    }

    @Test
    void rejectsMalformedHotspotOptions() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-bad-opt", "Скриншоты").get("lesson.json"));
        ((ObjectNode) lesson.withArray("screens").get(0).withArray("hotspots").get(0)).putArray("options").addObject().put("value", "only");
        assertThatThrownBy(() -> validator.validate(lesson))
                .isInstanceOf(PackageException.class)
                .hasMessageContaining("text");
    }

    @Test
    void acceptsLessonWithAnonymizationDone() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-anon", "Скриншоты").get("lesson.json"));
        ObjectNode anonymization = lesson.putObject("anonymization");
        anonymization.put("status", "done");
        anonymization.put("updatedAt", "2026-12-19T12:00:00.000Z");
        assertThatCode(() -> validator.validate(lesson)).doesNotThrowAnyException();
    }

    @Test
    void rejectsInvalidAnonymizationStatus() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-anon-bad", "Скриншоты").get("lesson.json"));
        lesson.putObject("anonymization").put("status", "wip");
        assertThatThrownBy(() -> validator.validate(lesson))
                .isInstanceOf(PackageException.class)
                .hasMessageContaining("anonymization.status");
    }

    @Test
    void acceptsDerivedFromAndContainsSensitiveData() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-derived", "Скриншоты").get("lesson.json"));
        ObjectNode meta = (ObjectNode) lesson.get("meta");
        meta.put("containsSensitiveData", true);
        ObjectNode derivedFrom = meta.putObject("derivedFrom");
        derivedFrom.put("op", "merge");
        derivedFrom.putArray("lessonIds").add("shot-a").add("shot-b");
        assertThatCode(() -> validator.validate(lesson)).doesNotThrowAnyException();
    }

    @Test
    void acceptsContainsSensitiveDataFalseAndSplitDerivedFrom() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-split", "Скриншоты").get("lesson.json"));
        ObjectNode meta = (ObjectNode) lesson.get("meta");
        meta.put("containsSensitiveData", false);
        ObjectNode derivedFrom = meta.putObject("derivedFrom");
        derivedFrom.put("op", "split");
        derivedFrom.putArray("lessonIds").add("shot-source");
        assertThatCode(() -> validator.validate(lesson)).doesNotThrowAnyException();
    }

    @Test
    void rejectsInvalidContainsSensitiveData() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-sensitive-bad", "Скриншоты").get("lesson.json"));
        ((ObjectNode) lesson.get("meta")).put("containsSensitiveData", "yes");
        assertThatThrownBy(() -> validator.validate(lesson))
                .isInstanceOf(PackageException.class)
                .hasMessageContaining("containsSensitiveData");
    }

    @Test
    void rejectsInvalidDerivedFrom() throws Exception {
        ObjectNode lesson = (ObjectNode) mapper.readTree(TestPackages.screenshotLessonFiles("shot-derived-bad", "Скриншоты").get("lesson.json"));
        ObjectNode derivedFrom = ((ObjectNode) lesson.get("meta")).putObject("derivedFrom");
        derivedFrom.put("op", "join");
        derivedFrom.putArray("lessonIds").add("shot-a");
        assertThatThrownBy(() -> validator.validate(lesson))
                .isInstanceOf(PackageException.class)
                .hasMessageContaining("derivedFrom.op");
    }
}