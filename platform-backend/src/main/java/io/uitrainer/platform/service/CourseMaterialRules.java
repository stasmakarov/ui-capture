package io.uitrainer.platform.service;

import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import org.springframework.lang.Nullable;

import java.net.URI;
import java.util.Locale;
import java.util.Set;

/** Правила проверки материалов курса: тип файла, размер и схема внешней ссылки. */
public final class CourseMaterialRules {

    public static final long MAX_FILE_BYTES = 50L * 1024 * 1024;

    public static final Set<String> ALLOWED_EXTENSIONS = Set.of(
            "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv",
            "png", "jpg", "jpeg", "webp", "zip", "rar", "7z", "odt", "ods", "rtf");

    public static final Set<String> BLOCKED_EXTENSIONS = Set.of(
            "exe", "bat", "sh", "html", "htm", "svg", "js", "mjs", "cmd", "com",
            "msi", "dll", "jar", "php", "jsp", "asp", "aspx", "cgi", "ps1", "vbs");

    private CourseMaterialRules() {
    }

    public static void validate(CourseMaterial material) {
        if (material == null) {
            throw new ValidationException("Материал не задан");
        }
        String title = material.getTitle() == null ? "" : material.getTitle().trim();
        if (title.isEmpty()) {
            throw new ValidationException("Укажите название материала");
        }
        if (title.length() > 255) {
            throw new ValidationException("Название не длиннее 255 символов");
        }
        material.setTitle(title);
        if (material.getDescription() != null) {
            String description = material.getDescription().trim();
            if (description.length() > 1000) {
                throw new ValidationException("Описание не длиннее 1000 символов");
            }
            material.setDescription(description.isEmpty() ? null : description);
        }
        if (material.getSortOrder() == null) {
            material.setSortOrder(0);
        }
        CourseMaterialType type = material.getType();
        if (type == null) {
            throw new ValidationException("Укажите тип материала");
        }
        if (type == CourseMaterialType.FILE) {
            validateFile(material);
        } else {
            validateLink(material);
        }
    }

    public static void validateFile(CourseMaterial material) {
        if (material.getFileRef() == null) {
            throw new ValidationException("Загрузите файл");
        }
        String fileName = firstNonBlank(material.getFileName(), material.getFileRef().getFileName());
        if (fileName == null || fileName.isBlank()) {
            throw new ValidationException("Не задано имя файла");
        }
        assertAllowedFileName(fileName);
        if (material.getFileSize() != null && material.getFileSize() > MAX_FILE_BYTES) {
            throw new ValidationException("Размер файла не больше 50 МБ");
        }
        material.setExternalUrl(null);
    }

    public static void validateLink(CourseMaterial material) {
        String url = material.getExternalUrl() == null ? "" : material.getExternalUrl().trim();
        if (url.isEmpty()) {
            throw new ValidationException("Укажите адрес ссылки");
        }
        if (url.length() > 2048) {
            throw new ValidationException("Адрес ссылки не длиннее 2048 символов");
        }
        assertHttpUrl(url);
        material.setExternalUrl(url);
        material.setFileRef(null);
        material.setFileName(null);
        material.setContentType(null);
        material.setFileSize(null);
    }

    public static void assertAllowedFileName(String fileName) {
        String extension = extensionOf(fileName);
        if (extension.isEmpty()) {
            throw new ValidationException("Файл должен иметь расширение");
        }
        if (BLOCKED_EXTENSIONS.contains(extension) || !ALLOWED_EXTENSIONS.contains(extension)) {
            throw new ValidationException("Тип файла не поддерживается");
        }
        String lower = fileName.toLowerCase(Locale.ROOT);
        for (String blocked : BLOCKED_EXTENSIONS) {
            if (lower.contains("." + blocked + ".")) {
                throw new ValidationException("Тип файла не поддерживается");
            }
        }
    }

    public static void assertHttpUrl(String url) {
        URI uri;
        try {
            uri = URI.create(url);
        } catch (IllegalArgumentException e) {
            throw new ValidationException("Некорректный адрес ссылки");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!"http".equals(scheme) && !"https".equals(scheme)) {
            throw new ValidationException("Ссылка должна начинаться с http:// или https://");
        }
        if (uri.getHost() == null || uri.getHost().isBlank()) {
            throw new ValidationException("Некорректный адрес ссылки");
        }
    }

    public static String extensionOf(@Nullable String fileName) {
        if (fileName == null) {
            return "";
        }
        String name = fileName.trim();
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        int dot = name.lastIndexOf('.');
        if (dot < 0 || dot == name.length() - 1) {
            return "";
        }
        return name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    public static String titleFromFileName(@Nullable String fileName) {
        if (fileName == null || fileName.isBlank()) {
            return "";
        }
        String name = fileName.trim();
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            name = name.substring(0, dot);
        }
        return name.trim();
    }

    public static boolean inlineContentType(@Nullable String contentType) {
        if (contentType == null) {
            return false;
        }
        String mime = contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return "application/pdf".equals(mime)
                || "image/png".equals(mime)
                || "image/jpeg".equals(mime)
                || "image/webp".equals(mime);
    }

    public static String sanitizeFileName(@Nullable String fileName) {
        String name = fileName == null || fileName.isBlank() ? "file" : fileName.trim();
        name = name.replace('\\', '_').replace('/', '_').replace("\"", "").replace("\r", "").replace("\n", "");
        return name.isBlank() ? "file" : name;
    }

    @Nullable
    private static String firstNonBlank(@Nullable String first, @Nullable String second) {
        if (first != null && !first.isBlank()) {
            return first;
        }
        return second;
    }
}
