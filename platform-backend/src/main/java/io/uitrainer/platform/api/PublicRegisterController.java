package io.uitrainer.platform.api;

import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.RateLimitException;
import io.uitrainer.platform.service.RegistrationRateLimiter;
import io.uitrainer.platform.service.SelfRegistrationService;
import io.uitrainer.platform.service.ValidationException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/public")
public class PublicRegisterController {

    private final SelfRegistrationService registration;
    private final RegistrationRateLimiter rateLimiter;

    public PublicRegisterController(SelfRegistrationService registration, RegistrationRateLimiter rateLimiter) {
        this.registration = registration;
        this.rateLimiter = rateLimiter;
    }

    public record RegisterRequest(String firstName, String lastName, String email, String phone,
                                  String password, UUID courseId, String inviteCode) {
    }

    @PostMapping("/register")
    public ResponseEntity<?> register(@RequestBody(required = false) RegisterRequest body,
                                      HttpServletRequest request) {
        try {
            if (body == null) {
                throw new ValidationException("Пустое тело запроса");
            }
            rateLimiter.check(clientIp(request));
            Map<String, Object> created = registration.register(
                    body.firstName(), body.lastName(), body.email(), body.phone(), body.password(),
                    body.courseId(), body.inviteCode());
            return ResponseEntity.status(HttpStatus.CREATED).body(created);
        } catch (RuntimeException e) {
            return error(e);
        }
    }

    static String clientIp(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            return forwarded.split(",")[0].trim();
        }
        String remote = request.getRemoteAddr();
        return remote == null || remote.isBlank() ? "unknown" : remote;
    }

    private ResponseEntity<Map<String, Object>> error(RuntimeException e) {
        if (e instanceof ValidationException) {
            return ApiJson.error(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        if (e instanceof ConflictException) {
            return ApiJson.error(HttpStatus.CONFLICT, e.getMessage());
        }
        if (e instanceof RateLimitException) {
            return ApiJson.error(HttpStatus.TOO_MANY_REQUESTS, e.getMessage());
        }
        if (e instanceof AccessException) {
            HttpStatus status = e.getMessage() != null && e.getMessage().contains("не найден")
                    ? HttpStatus.NOT_FOUND : HttpStatus.FORBIDDEN;
            return ApiJson.error(status, e.getMessage());
        }
        throw e;
    }
}
