package io.uitrainer.platform;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.uitrainer.platform.service.LessonJsonValidator;
import io.uitrainer.platform.service.LessonPackageReader;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Сборка .lesson.zip в тестах — тот же формат, что `npx uitrainer package`. */
public final class TestPackages {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private TestPackages() {
    }

    public static String uniqueId(String prefix) {
        return prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
    }

    public static Map<String, byte[]> lessonFiles(String id, String title) {
        return lessonFiles(id, title, LessonJsonValidator.LESSON_SCHEMA_VERSION);
    }

    public static Map<String, byte[]> lessonFiles(String id, String title, int schemaVersion) {
        ObjectNode lesson = MAPPER.createObjectNode();
        lesson.put("schemaVersion", schemaVersion);
        lesson.put("id", id);
        lesson.put("title", title);
        lesson.put("description", "Тестовый урок");
        lesson.put("sourceSite", "https://example.org");
        ObjectNode viewport = lesson.putObject("viewport");
        viewport.put("width", 1280);
        viewport.put("height", 800);
        ArrayNode screens = lesson.putArray("screens");
        ObjectNode screen = screens.addObject();
        screen.put("id", "screen-1");
        screen.put("title", "Экран 1");
        screen.put("url", "https://example.org/screen-1");
        screen.put("html", "screens/screen-1.html");
        screen.put("screenshot", "original/screen-1.png");
        ObjectNode screenViewport = screen.putObject("viewport");
        screenViewport.put("width", 1280);
        screenViewport.put("height", 800);
        ArrayNode hotspots = screen.putArray("hotspots");
        ObjectNode hotspot = hotspots.addObject();
        hotspot.put("id", "hs-1");
        hotspot.put("kind", "button");
        hotspot.put("label", "Кнопка");
        hotspot.put("selector", "button");
        ObjectNode box = hotspot.putObject("box");
        box.put("x", 10);
        box.put("y", 20);
        box.put("width", 100);
        box.put("height", 30);
        ArrayNode steps = lesson.putArray("steps");
        for (int i = 1; i <= 3; i++) {
            ObjectNode step = steps.addObject();
            step.put("id", "step-" + i);
            step.put("index", i - 1);
            step.put("screenId", "screen-1");
            step.put("action", i == 2 ? "input" : "click");
            step.put("hotspotId", "hs-1");
            step.put("expectedValue", i == 2 ? "текст" : "");
            step.putNull("confirm");
            step.putNull("nextScreenId");
            step.put("instruction", "Шаг " + i + ": нажмите кнопку");
            step.put("hint", "");
            step.put("errorText", "");
        }
        ObjectNode meta = lesson.putObject("meta");
        meta.put("generatedAt", "2026-01-01T00:00:00.000Z");
        meta.put("generator", "test");
        meta.put("stepCount", 3);
        meta.put("manuallyEditedSteps", 0);
        meta.put("autoStepRatio", 1);
        meta.putArray("fidelity");
        meta.putArray("warnings");
        meta.put("defaultRenderMode", "dom");
        Map<String, byte[]> files = new LinkedHashMap<>();
        try {
            files.put("lesson.json", MAPPER.writerWithDefaultPrettyPrinter().writeValueAsBytes(lesson));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        files.put("screens/screen-1.html", "<html><body><button>Найти</button></body></html>".getBytes(StandardCharsets.UTF_8));
        files.put("original/screen-1.png", new byte[]{(byte) 0x89, 'P', 'N', 'G', 1, 2, 3});
        files.put("trainer.html", ("<!doctype html><title>" + title + "</title><h1>" + title + "</h1>").getBytes(StandardCharsets.UTF_8));
        return files;
    }

    public static Map<String, byte[]> screenshotLessonFiles(String id, String title) {
        ObjectNode lesson = MAPPER.createObjectNode();
        lesson.put("schemaVersion", LessonJsonValidator.LESSON_SCHEMA_VERSION);
        lesson.put("id", id);
        lesson.put("title", title);
        lesson.put("description", "Урок из скриншотов");
        lesson.put("sourceSite", "");
        ObjectNode viewport = lesson.putObject("viewport");
        viewport.put("width", 1280);
        viewport.put("height", 720);
        ArrayNode screens = lesson.putArray("screens");
        ObjectNode screen = screens.addObject();
        screen.put("id", "screen-1");
        screen.put("title", "Экран 1");
        screen.put("url", "");
        screen.put("html", "");
        screen.put("screenshot", "original/screen-1.png");
        ObjectNode screenViewport = screen.putObject("viewport");
        screenViewport.put("width", 1280);
        screenViewport.put("height", 720);
        ArrayNode hotspots = screen.putArray("hotspots");
        ObjectNode hotspot = hotspots.addObject();
        hotspot.put("id", "hs-screen-1-1");
        hotspot.put("kind", "select");
        hotspot.put("label", "Список");
        hotspot.put("selector", "");
        ObjectNode box = hotspot.putObject("box");
        box.put("x", 50);
        box.put("y", 60);
        box.put("width", 200);
        box.put("height", 40);
        ArrayNode options = hotspot.putArray("options");
        ObjectNode optA = options.addObject();
        optA.put("value", "a");
        optA.put("text", "Вариант A");
        ObjectNode optB = options.addObject();
        optB.put("value", "b");
        optB.put("text", "Вариант B");
        ArrayNode steps = lesson.putArray("steps");
        ObjectNode step = steps.addObject();
        step.put("id", "step-1");
        step.put("index", 0);
        step.put("screenId", "screen-1");
        step.put("action", "select");
        step.put("hotspotId", "hs-screen-1-1");
        step.put("expectedValue", "a");
        step.put("expectedText", "Вариант A");
        step.putNull("confirm");
        step.putNull("nextScreenId");
        step.put("instruction", "Выберите вариант A");
        step.put("hint", "");
        step.put("errorText", "");
        ObjectNode meta = lesson.putObject("meta");
        meta.put("generatedAt", "2026-12-19T00:00:00.000Z");
        meta.put("generator", "studio-screenshots");
        meta.put("stepCount", 1);
        meta.put("manuallyEditedSteps", 1);
        meta.put("autoStepRatio", 0);
        meta.putArray("fidelity");
        meta.putArray("warnings");
        meta.put("defaultRenderMode", "screenshot");
        meta.put("sourceKind", "screenshots");
        Map<String, byte[]> files = new LinkedHashMap<>();
        try {
            files.put("lesson.json", MAPPER.writerWithDefaultPrettyPrinter().writeValueAsBytes(lesson));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        files.put("original/screen-1.png", new byte[]{(byte) 0x89, 'P', 'N', 'G', 1, 2, 3});
        files.put("trainer.html", ("<!doctype html><title>" + title + "</title>").getBytes(StandardCharsets.UTF_8));
        return files;
    }

    public static byte[] zip(String id, String title, Map<String, byte[]> files) {
        return zip(id, title, files, null, null);
    }

    /** tamperPath — файл, чей хэш в манифесте будет неверным; extraPath — файл, которого нет в манифесте. */
    public static byte[] zip(String id, String title, Map<String, byte[]> files, String tamperPath, String extraPath) {
        ObjectNode manifest = MAPPER.createObjectNode();
        manifest.put("format", "ui-capture-lesson");
        manifest.put("formatVersion", 1);
        manifest.put("schemaVersion", LessonJsonValidator.LESSON_SCHEMA_VERSION);
        manifest.put("id", id);
        manifest.put("title", title);
        manifest.put("createdAt", "2026-11-04T00:00:00.000Z");
        ArrayNode list = manifest.putArray("files");
        files.keySet().stream().sorted().forEach(path -> {
            byte[] bytes = files.get(path);
            ObjectNode item = list.addObject();
            item.put("path", path);
            item.put("sha256", path.equals(tamperPath) ? "0".repeat(64) : LessonPackageReader.sha256(bytes));
            item.put("bytes", bytes.length);
        });
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write(MAPPER.writeValueAsBytes(manifest));
            zip.closeEntry();
            for (Map.Entry<String, byte[]> file : files.entrySet()) {
                zip.putNextEntry(new ZipEntry(file.getKey()));
                zip.write(file.getValue());
                zip.closeEntry();
            }
            if (extraPath != null) {
                zip.putNextEntry(new ZipEntry(extraPath));
                zip.write(new byte[]{1});
                zip.closeEntry();
            }
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return out.toByteArray();
    }

    public static byte[] validZip(String id, String title) {
        return zip(id, title, lessonFiles(id, title));
    }

    public static byte[] zipWithPassThreshold(String id, String title, int passThresholdPercent) {
        Map<String, byte[]> files = lessonFiles(id, title);
        try {
            ObjectNode lesson = (ObjectNode) MAPPER.readTree(files.get("lesson.json"));
            ((ObjectNode) lesson.get("meta")).put("passThresholdPercent", passThresholdPercent);
            files.put("lesson.json", MAPPER.writerWithDefaultPrettyPrinter().writeValueAsBytes(lesson));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return zip(id, title, files);
    }
}