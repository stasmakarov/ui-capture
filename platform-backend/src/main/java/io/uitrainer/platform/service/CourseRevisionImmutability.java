package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.event.EntityChangedEvent;
import io.jmix.core.event.EntitySavingEvent;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Опубликованная и архивная ревизии неизменяемы: уроки можно добавлять, править и удалять
 * только пока {@code status == DRAFT}. Статус самой ревизии меняет {@link CourseRevisionService}.
 */
@Component
public class CourseRevisionImmutability {

    private final DataManager dataManager;

    public CourseRevisionImmutability(DataManager dataManager) {
        this.dataManager = dataManager;
    }

    @EventListener
    public void onRevisionSaving(EntitySavingEvent<CourseRevision> event) {
        CourseRevision revision = event.getEntity();
        if (event.isNewEntity()) {
            return;
        }
        CourseRevision stored = dataManager.unconstrained().load(CourseRevision.class)
                .id(revision.getId())
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElse(null);
        if (stored == null || stored.getStatus() == CourseRevisionStatus.DRAFT) {
            return;
        }
        boolean statusOnlyArchive = stored.getStatus() == CourseRevisionStatus.PUBLISHED
                && revision.getStatus() == CourseRevisionStatus.ARCHIVED;
        boolean reviewDecision = stored.getStatus() == CourseRevisionStatus.REVIEW
                && (revision.getStatus() == CourseRevisionStatus.PUBLISHED
                || revision.getStatus() == CourseRevisionStatus.DRAFT);
        if (statusOnlyArchive || reviewDecision) {
            return;
        }
        if (stored.getStatus() != revision.getStatus()
                || !java.util.Objects.equals(stored.getNotes(), revision.getNotes())
                || !java.util.Objects.equals(stored.getRevisionNumber(), revision.getRevisionNumber())
                || !java.util.Objects.equals(stored.getPublishedAt(), revision.getPublishedAt())) {
            throw new ConflictException("Опубликованная редакция неизменяема");
        }
    }

    @EventListener
    public void onLessonSaving(EntitySavingEvent<CourseRevisionLesson> event) {
        CourseRevisionLesson lesson = event.getEntity();
        CourseRevision revision = revisionOf(lesson);
        if (revision != null && revision.getStatus() != CourseRevisionStatus.DRAFT) {
            throw new ConflictException("Состав редакции можно менять только в черновике");
        }
    }

    @EventListener
    public void onLessonChanged(EntityChangedEvent<CourseRevisionLesson> event) {
        if (event.getType() != EntityChangedEvent.Type.DELETED) {
            return;
        }
        var ref = event.getChanges().getOldReferenceId("courseRevision");
        if (ref == null) {
            return;
        }
        CourseRevision revision = dataManager.unconstrained().load(CourseRevision.class)
                .id((java.util.UUID) ref.getValue())
                .optional()
                .orElse(null);
        if (revision != null && revision.getStatus() != CourseRevisionStatus.DRAFT) {
            throw new ConflictException("Состав редакции можно менять только в черновике");
        }
    }

    private CourseRevision revisionOf(CourseRevisionLesson lesson) {
        if (lesson.getCourseRevision() != null && lesson.getCourseRevision().getId() != null
                && lesson.getCourseRevision().getStatus() != null) {
            CourseRevision loaded = dataManager.unconstrained().load(CourseRevision.class)
                    .id(lesson.getCourseRevision().getId())
                    .fetchPlan(FetchPlan.BASE)
                    .optional()
                    .orElse(lesson.getCourseRevision());
            return loaded;
        }
        if (lesson.getId() == null) {
            return lesson.getCourseRevision();
        }
        CourseRevisionLesson stored = dataManager.unconstrained().load(CourseRevisionLesson.class)
                .id(lesson.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("courseRevision", FetchPlan.BASE))
                .optional()
                .orElse(null);
        return stored == null ? lesson.getCourseRevision() : stored.getCourseRevision();
    }
}
