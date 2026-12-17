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