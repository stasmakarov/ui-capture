package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileRef;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.event.EntityChangedEvent;
import io.jmix.core.event.EntitySavingEvent;
import io.jmix.core.security.AccessDeniedException;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseStatus;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
public class CourseMaterialListener {

    private final DataManager dataManager;
    private final CourseAccessService courseAccess;
    private final CourseMaterialService materials;
    private final FileStorageLocator fileStorageLocator;

    public CourseMaterialListener(DataManager dataManager, CourseAccessService courseAccess,
                                  CourseMaterialService materials, FileStorageLocator fileStorageLocator) {
        this.dataManager = dataManager;
        this.courseAccess = courseAccess;
        this.materials = materials;
        this.fileStorageLocator = fileStorageLocator;
    }

    @EventListener
    public void onSaving(EntitySavingEvent<CourseMaterial> event) {
        CourseMaterial material = event.getEntity();
        Course course = material.getCourse();
        if (course != null && course.getId() != null) {
            Course stored = dataManager.unconstrained().load(Course.class)
                    .id(course.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                    .optional()
                    .orElse(course);
            if (!courseAccess.canEdit(stored)) {
                throw new AccessDeniedException("entity", "uic_CourseMaterial", "update");
            }
            if (stored.getStatus() == CourseStatus.ARCHIVED) {
                throw new ConflictException(CourseLifecycleService.ARCHIVED_READ_ONLY);
            }
        }
        materials.fillFileMetadata(material);
        CourseMaterialRules.validate(material);
        if (event.isNewEntity() && (material.getSortOrder() == null || material.getSortOrder() == 0)
                && course != null && course.getId() != null) {
            material.setSortOrder(materials.nextSortOrder(course.getId()));
        }
    }

    @EventListener
    public void onChanged(EntityChangedEvent<CourseMaterial> event) {
        if (event.getType() == EntityChangedEvent.Type.DELETED) {
            removeQuietly(event.getChanges().getOldValue("fileRef"));
            return;
        }
        if (event.getType() == EntityChangedEvent.Type.UPDATED && event.getChanges().isChanged("fileRef")) {
            FileRef old = event.getChanges().getOldValue("fileRef");
            FileRef current = dataManager.unconstrained().load(CourseMaterial.class)
                    .id(event.getEntityId())
                    .optional()
                    .map(CourseMaterial::getFileRef)
                    .orElse(null);
            if (old != null && (current == null || !old.equals(current))) {
                removeQuietly(old);
            }
        }
    }

    private void removeQuietly(Object value) {
        if (!(value instanceof FileRef ref)) {
            return;
        }
        try {
            fileStorageLocator.getDefault().removeFile(ref);
        } catch (RuntimeException ignored) {
            /* файл мог уже отсутствовать */
        }
    }
}
