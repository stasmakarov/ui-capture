package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.LifecycleTransition;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Component;

import java.util.Objects;
import java.util.UUID;

/** Правила обязательной проверки в четыре глаза и определение автора черновика. */
@Component
public class FourEyesReview {

    public static final String BLOCKED =
            "Включен режим проверки в четыре глаза: автор не может самостоятельно публиковать свой черновик — публикацию должен подтвердить другой проверяющий.";
    public static final String HINT =
            "Включен режим проверки в четыре глаза: публикацию должен подтвердить другой проверяющий.";

    private final PlatformSettingsService settings;
    private final CurrentUserAccess access;
    private final DataManager dataManager;

    public FourEyesReview(PlatformSettingsService settings, CurrentUserAccess access, DataManager dataManager) {
        this.settings = settings;
        this.access = access;
        this.dataManager = dataManager;
    }

    public boolean required() {
        return settings.requireFourEyesReview();
    }

    public boolean canApproveAsOtherReviewer() {
        return access.isAdmin() || access.isReviewer() || access.isDirector();
    }

    public boolean isLessonAuthor(Lesson lesson) {
        if (lesson == null) {
            return false;
        }
        String username = access.username();
        if (username == null) {
            return false;
        }
        if (same(username, usernameOf(lesson.getAuthor())) || same(username, lesson.getCreatedBy())) {
            return true;
        }
        LessonVersion current = lesson.getCurrentVersion();
        if (current != null && (same(username, current.getUploadedBy()) || same(username, current.getCreatedBy()))) {
            return true;
        }
        return same(username, lastSubmitter(lesson.getId()));
    }

    public boolean isCourseAuthor(Course course) {
        if (course == null) {
            return false;
        }
        String username = access.username();
        if (username == null) {
            return false;
        }
        return same(username, usernameOf(course.getOwner()))
                || same(username, course.getCreatedBy())
                || same(username, course.getSubmittedBy());
    }

    public boolean isRevisionAuthor(CourseRevision revision) {
        if (revision == null) {
            return false;
        }
        String username = access.username();
        if (username == null) {
            return false;
        }
        if (same(username, revision.getCreatedBy()) || same(username, revision.getSubmittedBy())) {
            return true;
        }
        return isCourseAuthor(revision.getCourse());
    }

    public boolean lessonSelfApproved(Lesson lesson) {
        return isLessonAuthor(lesson);
    }

    @Nullable
    public String lastSubmitter(@Nullable UUID lessonId) {
        if (lessonId == null) {
            return null;
        }
        return dataManager.unconstrained().load(LifecycleTransition.class)
                .query("select t from uic_LifecycleTransition t where t.lesson.id = :l and t.toStatus = :to order by t.at desc")
                .parameter("l", lessonId)
                .parameter("to", LessonStatus.REVIEW.getId())
                .maxResults(1)
                .optional()
                .map(LifecycleTransition::getActor)
                .orElse(null);
    }

    private static boolean same(@Nullable String left, @Nullable String right) {
        return left != null && right != null && Objects.equals(left, right);
    }

    @Nullable
    private static String usernameOf(@Nullable User user) {
        return user == null ? null : user.getUsername();
    }
}
