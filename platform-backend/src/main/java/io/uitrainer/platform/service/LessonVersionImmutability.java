package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.event.EntitySavingEvent;
import io.jmix.data.listener.BeforeDeleteEntityListener;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.StepRef;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * LessonVersion и ее файлы/шаги неизменяемы после публикации.
 * Черновик текущей версии можно править только через {@link #runDraftEdit(Runnable)}.
 */
@Component("uic_LessonVersionImmutability")
public class LessonVersionImmutability implements BeforeDeleteEntityListener<StepRef> {

    private static final ThreadLocal<Boolean> DRAFT_EDIT = new ThreadLocal<>();

    private final DataManager dataManager;

    public LessonVersionImmutability(DataManager dataManager) {
        this.dataManager = dataManager;
    }

    static void runDraftEdit(Runnable action) {
        DRAFT_EDIT.set(Boolean.TRUE);
        try {
            action.run();
        } finally {
            DRAFT_EDIT.remove();
        }
    }

    @EventListener
    void onVersionSaving(EntitySavingEvent<LessonVersion> event) {
        if (event.isNewEntity()) {
            return;
        }
        if (Boolean.TRUE.equals(DRAFT_EDIT.get()) && isEditableDraft(event.getEntity().getId())) {
            return;
        }
        throw new IllegalStateException("Версия урока неизменяема: загрузите новую версию из студии");
    }

    @EventListener
    void onAssetSaving(EntitySavingEvent<LessonAsset> event) {
        if (!event.isNewEntity()) {
            throw new IllegalStateException("Файлы версии урока неизменяемы");
        }
    }

    @EventListener
    void onStepSaving(EntitySavingEvent<StepRef> event) {
        if (event.isNewEntity()) {
            return;
        }
        if (Boolean.TRUE.equals(DRAFT_EDIT.get()) && isEditableDraft(versionIdOf(event.getEntity()))) {
            return;
        }
        throw new IllegalStateException("Шаги версии урока неизменяемы");
    }

    @Override
    public void onBeforeDelete(StepRef step) {
        if (Boolean.TRUE.equals(DRAFT_EDIT.get()) && isEditableDraft(versionIdOf(step))) {
            return;
        }
        throw new IllegalStateException("Шаги версии урока неизменяемы");
    }

    private UUID versionIdOf(StepRef step) {
        if (step.getLessonVersion() != null && step.getLessonVersion().getId() != null) {
            return step.getLessonVersion().getId();
        }
        if (step.getId() == null) {
            return null;
        }
        return dataManager.unconstrained().loadValue(
                        "select s.lessonVersion.id from uic_StepRef s where s.id = :id", UUID.class)
                .parameter("id", step.getId())
                .optional()
                .orElse(null);
    }

    boolean isEditableDraft(UUID versionId) {
        if (versionId == null) {
            return false;
        }
        LessonVersion version = dataManager.unconstrained().load(LessonVersion.class)
                .id(versionId)
                .fetchPlan(fp -> fp.addFetchPlan("_base").add("lesson", lp -> lp.addFetchPlan("_base")
                        .add("currentVersion", "_instance_name")
                        .add("publishedVersion", "_instance_name")))
                .optional()
                .orElse(null);
        if (version == null || version.getLesson() == null) {
            return false;
        }
        Lesson lesson = version.getLesson();
        if (lesson.getCurrentVersion() == null || !versionId.equals(lesson.getCurrentVersion().getId())) {
            return false;
        }
        if (lesson.getPublishedVersion() != null && versionId.equals(lesson.getPublishedVersion().getId())) {
            return false;
        }
        return !isReferencedByStudentsOrRevisions(versionId);
    }

    boolean isReferencedByStudentsOrRevisions(UUID versionId) {
        return count("select count(a) from uic_Attempt a where a.lessonVersion.id = :v", versionId) > 0
                || count("select count(a) from uic_LessonAttempt a where a.lessonVersion.id = :v", versionId) > 0
                || count("select count(c) from uic_LessonCompletion c where c.lessonVersion.id = :v", versionId) > 0
                || count("select count(r) from uic_CourseRevisionLesson r where r.lessonVersion.id = :v", versionId) > 0;
    }

    private long count(String query, UUID versionId) {
        Long value = dataManager.unconstrained().loadValue(query, Long.class)
                .parameter("v", versionId)
                .one();
        return value == null ? 0 : value;
    }
}
