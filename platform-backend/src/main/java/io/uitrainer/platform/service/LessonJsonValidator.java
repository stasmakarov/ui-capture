package io.uitrainer.platform.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Component;

import java.util.Set;

/**
 * Проверка lesson.json по тому же контракту, что {@code parseLesson} в lesson-schema/src/lesson.ts.
 */
@Component
public class LessonJsonValidator {

    public static final int LESSON_SCHEMA_VERSION = 1;

    private static final Set<String> HOTSPOT_KINDS = Set.of(
            "input", "textarea", "select", "button", "link", "tab", "clickable");
    private static final Set<String> STEP_ACTIONS = Set.of("input", "click", "select", "key");
    private static final Set<String> SOURCE_KINDS = Set.of("recording", "screenshots");
    private static final Set<String> DERIVED_OPS = Set.of("split", "merge");
    private static final Set<String> ANONYMIZATION_STATUSES = Set.of("pending", "done", "not_needed");

    public void validate(JsonNode lesson) {
        if (lesson == null || !lesson.isObject()) {
            throw new PackageException("Урок должен быть объектом");
        }
        JsonNode versionNode = lesson.get("schemaVersion");
        if (versionNode == null || !versionNode.isInt() || versionNode.asInt() != LESSON_SCHEMA_VERSION) {
            throw new PackageException("Неподдерживаемая версия схемы урока");
        }
        if (!lesson.path("screens").isArray() || lesson.path("screens").isEmpty()) {
            throw new PackageException("В уроке нет экранов");
        }
        if (!lesson.path("steps").isArray()) {
            throw new PackageException("В уроке нет списка шагов");
        }
        readString(lesson, "id");
        readString(lesson, "title");
        readString(lesson, "description");
        readString(lesson, "sourceSite");
        readViewport(lesson.get("viewport"));
        int index = 0;
        for (JsonNode screen : lesson.path("screens")) {
            validateScreen(screen);
        }
        for (JsonNode step : lesson.path("steps")) {
            validateStep(step, index++);
        }
        validateMeta(lesson.get("meta"), lesson.path("screens").size());
        validateAnonymization(lesson.get("anonymization"));
    }

    private void validateAnonymization(JsonNode anonymization) {
        if (anonymization == null || anonymization.isNull()) {
            return;
        }
        if (!anonymization.isObject()) {
            throw new PackageException("Поле anonymization задано неверно");
        }
        JsonNode status = anonymization.get("status");
        if (status == null || !status.isTextual() || !ANONYMIZATION_STATUSES.contains(status.asText())) {
            throw new PackageException("anonymization.status должен быть pending, done или not_needed");
        }
    }

    private void validateMeta(JsonNode meta, int screenCount) {
        if (meta == null || !meta.isObject()) {
            return;
        }
        JsonNode sourceKind = meta.get("sourceKind");
        if (sourceKind != null && !sourceKind.isNull()) {
            if (!sourceKind.isTextual() || !SOURCE_KINDS.contains(sourceKind.asText())) {
                throw new PackageException("meta.sourceKind должен быть recording или screenshots");
            }
        }
        JsonNode containsSensitiveData = meta.get("containsSensitiveData");
        if (containsSensitiveData != null && !containsSensitiveData.isNull() && !containsSensitiveData.isBoolean()) {
            throw new PackageException("meta.containsSensitiveData должен быть boolean");
        }
        JsonNode derivedFrom = meta.get("derivedFrom");
        if (derivedFrom != null && !derivedFrom.isNull()) {
            validateDerivedFrom(derivedFrom);
        }
        JsonNode importSource = meta.get("importSource");
        if (importSource != null && !importSource.isNull()) {
            validateImportSource(importSource, screenCount);
        }
        JsonNode courseId = meta.get("courseId");
        if (courseId != null && !courseId.isNull() && !courseId.isTextual()) {
            throw new PackageException("meta.courseId должен быть строкой");
        }
        JsonNode passThresholdPercent = meta.get("passThresholdPercent");
        if (passThresholdPercent != null && !passThresholdPercent.isNull()) {
            if (!passThresholdPercent.isNumber()
                    || passThresholdPercent.asDouble() < 0
                    || passThresholdPercent.asDouble() > 100) {
                throw new PackageException("Порог прохождения должен быть числом от 0 до 100");
            }
        }
    }

    private void validateDerivedFrom(JsonNode derivedFrom) {
        if (!derivedFrom.isObject()) {
            throw new PackageException("meta.derivedFrom задан неверно");
        }
        JsonNode op = derivedFrom.get("op");
        if (op == null || !op.isTextual() || !DERIVED_OPS.contains(op.asText())) {
            throw new PackageException("meta.derivedFrom.op должен быть split или merge");
        }
        JsonNode lessonIds = derivedFrom.get("lessonIds");
        if (lessonIds == null || !lessonIds.isArray() || lessonIds.isEmpty()) {
            throw new PackageException("meta.derivedFrom.lessonIds должен быть непустым массивом строк");
        }
        for (JsonNode lessonId : lessonIds) {
            if (lessonId == null || !lessonId.isTextual() || lessonId.asText().isEmpty()) {
                throw new PackageException("meta.derivedFrom.lessonIds должен быть непустым массивом строк");
            }
        }
    }

    private void validateImportSource(JsonNode importSource, int screenCount) {
        if (!importSource.isObject()) {
            throw new PackageException("meta.importSource задан неверно");
        }
        JsonNode kind = importSource.get("kind");
        if (kind == null || !kind.isTextual() || !"video".equals(kind.asText())) {
            throw new PackageException("meta.importSource.kind должен быть video");
        }
        JsonNode fileName = importSource.get("fileName");
        if (fileName != null && !fileName.isNull()) {
            if (!fileName.isTextual()) {
                throw new PackageException("meta.importSource.fileName должен быть строкой");
            }
            String name = fileName.asText();
            if (name.contains("/") || name.contains("\\")) {
                throw new PackageException("meta.importSource.fileName должен быть именем файла без пути");
            }
        }
        readNonNegative(importSource, "durationMs");
        readNonNegative(importSource, "width");
        readNonNegative(importSource, "height");
        readNonNegative(importSource, "fps");
        JsonNode range = importSource.get("range");
        if (range == null || !range.isObject()) {
            throw new PackageException("meta.importSource.range задан неверно");
        }
        readTimeInterval(range, "meta.importSource.range");
        JsonNode hasAudio = importSource.get("hasAudio");
        if (hasAudio == null || !hasAudio.isBoolean()) {
            throw new PackageException("meta.importSource.hasAudio должен быть boolean");
        }
        JsonNode timestamps = importSource.get("frameTimestampsMs");
        if (timestamps == null || !timestamps.isArray()) {
            throw new PackageException("meta.importSource.frameTimestampsMs должен быть массивом");
        }
        if (timestamps.size() > screenCount) {
            throw new PackageException("meta.importSource.frameTimestampsMs не должен быть длиннее списка экранов");
        }
        for (JsonNode item : timestamps) {
            if (item == null || !item.isNumber() || item.asDouble() < 0) {
                throw new PackageException("meta.importSource.frameTimestampsMs должен содержать числа ≥ 0");
            }
        }
        JsonNode crop = importSource.get("crop");
        if (crop != null && !crop.isNull()) {
            if (!crop.isObject()) {
                throw new PackageException("meta.importSource.crop задан неверно");
            }
            readNumber(crop, "x");
            readNumber(crop, "y");
            readNumber(crop, "width");
            readNumber(crop, "height");
        }
        JsonNode masks = importSource.get("masks");
        if (masks != null && !masks.isNull()) {
            if (!masks.isArray()) {
                throw new PackageException("meta.importSource.masks должен быть массивом");
            }
            int index = 0;
            for (JsonNode mask : masks) {
                validateImportMask(mask, index++);
            }
        }
    }

    private void validateImportMask(JsonNode mask, int index) {
        String label = "meta.importSource.masks[" + index + "]";
        if (mask == null || !mask.isObject()) {
            throw new PackageException(label + " задан неверно");
        }
        readNumber(mask, "x");
        readNumber(mask, "y");
        readNumber(mask, "width");
        readNumber(mask, "height");
        JsonNode mode = mask.get("mode");
        if (mode == null || mode.isNull()) {
            mode = mask.get("style");
        }
        if (mode == null || !mode.isTextual() || (!"blur".equals(mode.asText()) && !"fill".equals(mode.asText()))) {
            throw new PackageException(label + ".mode должен быть blur или fill");
        }
        JsonNode color = mask.get("color");
        if (color != null && !color.isNull() && !color.isTextual()) {
            throw new PackageException(label + ".color должен быть строкой");
        }
        boolean hasStart = mask.has("startMs") && !mask.get("startMs").isNull();
        boolean hasEnd = mask.has("endMs") && !mask.get("endMs").isNull();
        if (hasStart != hasEnd) {
            throw new PackageException(label + ": startMs и endMs задаются вместе");
        }
        if (hasStart) {
            readTimeInterval(mask, label);
        }
    }

    private void readTimeInterval(JsonNode source, String label) {
        readNonNegative(source, "startMs");
        readNonNegative(source, "endMs");
        if (!(source.get("startMs").asDouble() < source.get("endMs").asDouble())) {
            throw new PackageException(label + ": нужно 0 <= startMs < endMs");
        }
    }

    private void readNonNegative(JsonNode source, String key) {
        JsonNode value = source.get(key);
        if (value == null || !value.isNumber() || Double.isNaN(value.doubleValue()) || value.asDouble() < 0) {
            throw new PackageException("Поле «" + key + "» должно быть числом ≥ 0");
        }
    }

    private void validateScreen(JsonNode screen) {
        if (screen == null || !screen.isObject()) {
            throw new PackageException("Экран задан неверно");
        }
        if (!screen.path("hotspots").isArray()) {
            throw new PackageException("У экрана нет hotspot");
        }
        JsonNode viewport = screen.get("viewport");
        if (viewport == null || !viewport.isObject()) {
            throw new PackageException("У экрана не задан viewport");
        }
        readNumber(viewport, "width");
        readNumber(viewport, "height");
        readString(screen, "id");
        readString(screen, "title");
        readString(screen, "url");
        readString(screen, "html");
        readString(screen, "screenshot");
        for (JsonNode hotspot : screen.path("hotspots")) {
            validateHotspot(hotspot);
        }
    }

    private void validateHotspot(JsonNode value) {
        if (value == null || !value.isObject()) {
            throw new PackageException("Hotspot задан неверно");
        }
        String kind = value.path("kind").asText("");
        if (!HOTSPOT_KINDS.contains(kind)) {
            throw new PackageException("Неизвестный тип hotspot");
        }
        readString(value, "id");
        readString(value, "label");
        readString(value, "selector");
        readBox(value.get("box"));
        JsonNode options = value.get("options");
        if (options != null && !options.isNull()) {
            if (!options.isArray()) {
                throw new PackageException("Поле options hotspot должно быть массивом");
            }
            for (JsonNode option : options) {
                validateSelectOption(option);
            }
        }
    }

    private void validateSelectOption(JsonNode option) {
        if (option == null || !option.isObject()) {
            throw new PackageException("Элемент options задан неверно");
        }
        readString(option, "value");
        readString(option, "text");
    }

    private void validateStep(JsonNode value, int index) {
        if (value == null || !value.isObject()) {
            throw new PackageException("Шаг " + (index + 1) + " задан неверно");
        }
        String action = value.path("action").asText("");
        if (!STEP_ACTIONS.contains(action)) {
            throw new PackageException("Неизвестное действие в шаге " + (index + 1));
        }
        JsonNode confirm = value.get("confirm");
        if (confirm != null && !confirm.isNull()) {
            String confirmText = confirm.asText();
            if (!"match".equals(confirmText) && !"enter".equals(confirmText)) {
                throw new PackageException("Поле confirm в шаге " + (index + 1) + " задано неверно");
            }
        }
        readString(value, "id");
        readString(value, "screenId");
        readString(value, "hotspotId");
        readString(value, "instruction");
    }

    private void readViewport(JsonNode viewport) {
        if (viewport == null || !viewport.isObject()) {
            return;
        }
        readNumber(viewport, "width");
        readNumber(viewport, "height");
    }

    private void readBox(JsonNode value) {
        if (value == null || !value.isObject()) {
            throw new PackageException("Рамка hotspot задана неверно");
        }
        for (String key : new String[]{"x", "y", "width", "height"}) {
            readNumber(value, key);
        }
    }

    private String readString(JsonNode source, String key) {
        JsonNode value = source.get(key);
        if (value == null || !value.isTextual()) {
            throw new PackageException("Поле «" + key + "» должно быть строкой");
        }
        return value.asText();
    }

    private void readNumber(JsonNode source, String key) {
        JsonNode value = source.get(key);
        if (value == null || !value.isNumber() || Double.isNaN(value.doubleValue())) {
            throw new PackageException("Координата «" + key + "» должна быть числом");
        }
    }
}