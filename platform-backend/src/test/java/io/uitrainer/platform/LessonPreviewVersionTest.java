package io.uitrainer.platform;

import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.service.LessonProgressService;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class LessonPreviewVersionTest {

    @Test
    void unfinishedAttemptKeepsOwnVersionCompletedUsesPublished() {
        LessonVersion v1 = new LessonVersion();
        v1.setId(UUID.randomUUID());
        LessonVersion v2 = new LessonVersion();
        v2.setId(UUID.randomUUID());
        Lesson lesson = new Lesson();
        lesson.setPublishedVersion(v1);
        LessonAttempt attempt = new LessonAttempt();
        attempt.setLessonVersion(v1);

        assertThat(LessonProgressService.previewVersionId(lesson, null)).isEqualTo(v1.getId());
        assertThat(LessonProgressService.previewVersionId(lesson, attempt)).isEqualTo(v1.getId());

        lesson.setPublishedVersion(v2);
        assertThat(LessonProgressService.previewVersionId(lesson, attempt)).isEqualTo(v1.getId());

        attempt.setCompletedAt(OffsetDateTime.parse("2026-01-01T00:00:00Z"));
        assertThat(LessonProgressService.previewVersionId(lesson, attempt)).isEqualTo(v2.getId());
    }
}
