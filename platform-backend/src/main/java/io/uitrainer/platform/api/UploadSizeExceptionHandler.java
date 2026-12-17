package io.uitrainer.platform.api;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

import java.util.Map;

/** Spring/Tomcat отвергли multipart сами: клиент всё равно получает 413, а не 500. */
@RestControllerAdvice
public class UploadSizeExceptionHandler {

    private final ImportUploadLimit uploadLimit;

    public UploadSizeExceptionHandler(ImportUploadLimit uploadLimit) {
        this.uploadLimit = uploadLimit;
    }

    @ExceptionHandler({MaxUploadSizeExceededException.class, UploadTooLargeException.class})
    public ResponseEntity<Map<String, Object>> tooLarge(Exception ignored) {
        return ApiJson.error(HttpStatus.PAYLOAD_TOO_LARGE, uploadLimit.tooLargeMessage());
    }
}
