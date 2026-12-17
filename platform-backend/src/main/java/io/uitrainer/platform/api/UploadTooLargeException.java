package io.uitrainer.platform.api;

import org.springframework.web.multipart.MaxUploadSizeExceededException;

/** Тело импорта больше настроенного предела. В ответ уходит 413, без остатка архива в памяти. */
public class UploadTooLargeException extends RuntimeException {

    private final long maxBytes;

    public UploadTooLargeException(long maxBytes) {
        super("Пакет больше допустимого размера");
        this.maxBytes = maxBytes;
    }

    public long maxBytes() {
        return maxBytes;
    }

    static boolean isSizeExceeded(Throwable error) {
        for (Throwable current = error; current != null; ) {
            if (current instanceof UploadTooLargeException || current instanceof MaxUploadSizeExceededException) return true;
            String name = current.getClass().getName();
            if (name.endsWith("SizeLimitExceededException") || name.endsWith("FileSizeLimitExceededException")) return true;
            Throwable next = current.getCause();
            if (next == current) return false;
            current = next;
        }
        return false;
    }
}
