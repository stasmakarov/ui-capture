package io.uitrainer.platform.api;

import io.uitrainer.platform.service.LessonPackageReader;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.unit.DataSize;

/**
 * Потолок сырого тела {@code POST /api/lessons/import}.
 * По умолчанию совпадает с {@link LessonPackageReader#MAX_TOTAL_BYTES}: больше этого архив всё равно не примется.
 */
@Component
public class ImportUploadLimit {

    private final long maxBytes;

    public ImportUploadLimit(@Value("${uitrainer.import.max-upload-size:300MB}") String maxUploadSize) {
        long bytes = DataSize.parse(maxUploadSize).toBytes();
        if (bytes <= 0) throw new IllegalArgumentException("uitrainer.import.max-upload-size должен быть больше 0");
        this.maxBytes = bytes;
    }

    public long maxBytes() {
        return maxBytes;
    }

    public String tooLargeMessage() {
        return tooLargeMessage(maxBytes);
    }

    public static String tooLargeMessage(long maxBytes) {
        long megabyte = 1024L * 1024L;
        if (maxBytes % megabyte == 0) return "Пакет больше " + (maxBytes / megabyte) + " МБ";
        long kilobyte = 1024L;
        if (maxBytes % kilobyte == 0) return "Пакет больше " + (maxBytes / kilobyte) + " КБ";
        return "Пакет больше " + maxBytes + " байт";
    }
}
