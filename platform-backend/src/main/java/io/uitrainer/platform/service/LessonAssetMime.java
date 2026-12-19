package io.uitrainer.platform.service;

import org.springframework.http.MediaType;
import org.springframework.lang.Nullable;

import java.util.Locale;

/** MIME по расширению файла пакета урока. */
public final class LessonAssetMime {

    private LessonAssetMime() {
    }

    public static String of(@Nullable String path) {
        if (path == null || path.isBlank()) {
            return MediaType.APPLICATION_OCTET_STREAM_VALUE;
        }
        String name = path.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        int dot = name.lastIndexOf('.');
        String ext = dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
        return switch (ext) {
            case "html", "htm" -> "text/html";
            case "css" -> "text/css";
            case "js" -> "text/javascript";
            case "json" -> MediaType.APPLICATION_JSON_VALUE;
            case "png" -> MediaType.IMAGE_PNG_VALUE;
            case "jpg", "jpeg" -> MediaType.IMAGE_JPEG_VALUE;
            case "gif" -> MediaType.IMAGE_GIF_VALUE;
            case "webp" -> "image/webp";
            case "svg" -> "image/svg+xml";
            case "wav" -> "audio/wav";
            case "mp3" -> "audio/mpeg";
            case "ogg" -> "audio/ogg";
            case "m4a" -> "audio/mp4";
            case "mp4" -> "video/mp4";
            case "webm" -> "video/webm";
            case "woff" -> "font/woff";
            case "woff2" -> "font/woff2";
            case "ttf" -> "font/ttf";
            case "txt" -> MediaType.TEXT_PLAIN_VALUE;
            case "xml" -> MediaType.APPLICATION_XML_VALUE;
            case "pdf" -> MediaType.APPLICATION_PDF_VALUE;
            default -> MediaType.APPLICATION_OCTET_STREAM_VALUE;
        };
    }
}
