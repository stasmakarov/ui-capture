package io.uitrainer.platform.service;

import java.util.List;
import java.util.UUID;

/**
 * Состав диалога публикации курса: черновики, уроки с новой версией и уроки, которые будут пропущены.
 */
public record CoursePublishPlan(
        List<LessonItem> draftLessons,
        List<LessonItem> newerVersions,
        List<LessonItem> skippedWithoutPackage,
        List<LessonItem> skippedInReview
) {
    public boolean needsConfirmationDialog() {
        return !draftLessons.isEmpty()
                || !newerVersions.isEmpty()
                || !skippedWithoutPackage.isEmpty()
                || !skippedInReview.isEmpty();
    }

    public boolean hasPublishableLessonWork() {
        return !draftLessons.isEmpty() || !newerVersions.isEmpty();
    }

    public record LessonItem(UUID id, String title, Integer currentVersionNo, Integer publishedVersionNo) {
        public String label() {
            String name = title == null || title.isBlank() ? "Урок" : title;
            if (currentVersionNo != null && publishedVersionNo != null && currentVersionNo > publishedVersionNo) {
                return name + " (v" + publishedVersionNo + " → v" + currentVersionNo + ")";
            }
            if (currentVersionNo != null) {
                return name + " (v" + currentVersionNo + ")";
            }
            return name;
        }
    }
}
