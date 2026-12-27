package io.uitrainer.platform.api;

import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.StudyGroupInviteService;
import io.uitrainer.platform.service.ValidationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** Публичный предпросмотр приглашения в группу: {@code GET /api/v1/public/invites/{code}}. */
@RestController
@RequestMapping("/api/v1/public")
public class PublicInviteController {

    private final StudyGroupInviteService invites;

    public PublicInviteController(StudyGroupInviteService invites) {
        this.invites = invites;
    }

    @GetMapping("/invites/{code}")
    public ResponseEntity<?> preview(@PathVariable("code") String code) {
        try {
            return ResponseEntity.ok(invites.preview(code));
        } catch (RuntimeException e) {
            if (e instanceof ValidationException) {
                return ApiJson.error(HttpStatus.BAD_REQUEST, e.getMessage());
            }
            if (e instanceof AccessException) {
                return ApiJson.error(HttpStatus.NOT_FOUND, e.getMessage());
            }
            throw e;
        }
    }
}
