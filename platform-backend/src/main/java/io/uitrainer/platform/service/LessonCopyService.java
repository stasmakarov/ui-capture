package io.uitrainer.platform.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileRef;
import io.jmix.core.FileStorage;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.LifecycleTransition;
import io.uitrainer.platform.entity.StepRef;
import io.uitrainer.platform.entity.User;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.InputStream;
import java.util.List;
import java.util.UUID;

/**
 * Дублирует урок в новый черновик. Файлы копируются в FileStorage отдельно,
 * чтобы правка или удаление копии не меняли исходный пакет.
 */
@Service
public class LessonCopyService {

    private final DataManager dataManager;
    private final FileStorageLocator fileStorageLocator;
    private final CurrentUserAccess access;
    private final CourseAccessService courseAccess;
    private final LessonOrderService lessonOrder;
    private final TimeSource timeSource;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    public LessonCopyService(DataManager dataManager, FileStorageLocator fileStorageLocator,
                             CurrentUserAccess access, CourseAccessService courseAccess,
                             LessonOrderService lessonOrder, TimeSource timeSource) {
        this.dataManager = dataManager;
        this.fileStorageLocator = fileStorageLocator;
        this.access = access;
        this.courseAccess = courseAccess;
        this.lessonOrder = lessonOrder;
        this.timeSource = timeSource;
    }

    @Transactional
    public Lesson duplicate(UUID lessonId) {
        if (lessonId == null) {
            throw new ValidationException("Не задан урок");
        }
        if (!access.isAdmin() && !access.isTrainer()) {
            throw new AccessException("Дублировать урок могут тренеры и администраторы");
        }
        Lesson source = dataManager.unconstrained().load(Lesson.class)
                .id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("author", FetchPlan.BASE)
                        .add("course", fpCourse -> fpCourse.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                        .add("currentVersion", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Урок не найден"));
        assertCanCopy(source);

        User author = dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .one();

        String copyTitle = copyTitle(source.getTitle());
        String copyExternalId = uniqueExternalId();
        Lesson copy = dataManager.create(Lesson.class);
        copy.setExternalId(copyExternalId);
        copy.setTitle(copyTitle);
        copy.setSourceSite(source.getSourceSite());
        copy.setAuthor(author);
        copy.setStatus(LessonStatus.DRAFT);
        copy.setCourse(source.getCourse());
        copy.setSortOrder(source.getCourse() == null ? 1 : lessonOrder.nextSortOrder(source.getCourse()));

        LessonVersion sourceVersion = source.getCurrentVersion() != null
                ? source.getCurrentVersion()
                : source.getPublishedVersion();
        SaveContext save = new SaveContext();
        save.saving(copy);

        LessonVersion version = null;
        if (sourceVersion != null) {
            sourceVersion = dataManager.unconstrained().load(LessonVersion.class)
                    .id(sourceVersion.getId())
                    .fetchPlan(FetchPlan.BASE)
                    .one();
            version = copyVersion(copy, sourceVersion, copyExternalId, copyTitle);
            save.saving(version);
            copyAssets(save, version, sourceVersion, copyExternalId);
            copySteps(save, version, sourceVersion);
        }

        LifecycleTransition transition = dataManager.create(LifecycleTransition.class);
        transition.setLesson(copy);
        transition.setLessonVersion(version);
        transition.setFromStatus(null);
        transition.setToStatus(LessonStatus.DRAFT);
        transition.setActor(access.username());
        transition.setAt(timeSource.now().toOffsetDateTime());
        transition.setComment("Урок скопирован из «" + source.getTitle() + "»");
        save.saving(transition);

        LessonVersion savedVersion = version;
        LessonAccessListener.runLifecycleSave(() -> dataManager.unconstrained().save(save));
        if (savedVersion != null) {
            Lesson saved = dataManager.unconstrained().load(Lesson.class).id(copy.getId()).one();
            saved.setCurrentVersion(dataManager.unconstrained().getReference(LessonVersion.class, savedVersion.getId()));
            LessonAccessListener.runLifecycleSave(() -> dataManager.unconstrained().save(saved));
        }
        return dataManager.unconstrained().load(Lesson.class)
                .id(copy.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("currentVersion", FetchPlan.BASE)
                        .add("author", FetchPlan.BASE))
                .one();
    }

    private void assertCanCopy(Lesson lesson) {
        Course course = lesson.getCourse();
        if (course != null && course.getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
            throw new AccessException(CourseLifecycleService.ARCHIVED_READ_ONLY);
        }
        if (access.isAdmin()) {
            return;
        }
        if (course != null) {
            if (!courseAccess.canEdit(course)) {
                throw new AccessException("Недостаточно прав, чтобы дублировать урок этого курса");
            }
            if (course.getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
                throw new AccessException(CourseLifecycleService.ARCHIVED_READ_ONLY);
            }
            return;
        }
        if (lesson.getAuthor() == null || !access.username().equals(lesson.getAuthor().getUsername())) {
            throw new AccessException("Дублировать можно только свой урок");
        }
    }

    private LessonVersion copyVersion(Lesson copy, LessonVersion source, String copyExternalId, String copyTitle) {
        LessonVersion version = dataManager.create(LessonVersion.class);
        version.setLesson(copy);
        version.setVersionNo(1);
        version.setSchemaVersion(source.getSchemaVersion());
        version.setTitle(copyTitle);
        version.setContent(rewriteLessonJson(source.getContent(), copyExternalId, copyTitle));
        version.setManifest(source.getManifest());
        version.setContentSha256(source.getContentSha256());
        version.setPackageSha256(source.getPackageSha256());
        version.setStepCount(source.getStepCount());
        version.setDefaultPassScore(source.getDefaultPassScore());
        version.setUploadedBy(access.authenticatedUsername());
        version.setStudioVersion(source.getStudioVersion());
        FileStorage storage = fileStorageLocator.getDefault();
        String prefix = copyExternalId + "-v1-";
        version.setPackageFile(copyFile(storage, source.getPackageFile(), prefix + "package.lesson.zip"));
        version.setTrainerHtml(copyFile(storage, source.getTrainerHtml(), prefix + "trainer.html"));
        return version;
    }

    private void copyAssets(SaveContext save, LessonVersion version, LessonVersion source, String copyExternalId) {
        FileStorage storage = fileStorageLocator.getDefault();
        String prefix = copyExternalId + "-v1-";
        List<LessonAsset> assets = dataManager.unconstrained().load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v")
                .parameter("v", source.getId())
                .fetchPlan(FetchPlan.BASE)
                .list();
        for (LessonAsset original : assets) {
            FileRef copied = copyFile(storage, original.getFile(), prefix + original.getPath().replace('/', '_'));
            if (copied == null) {
                continue;
            }
            LessonAsset asset = dataManager.create(LessonAsset.class);
            asset.setLessonVersion(version);
            asset.setPath(original.getPath());
            asset.setSha256(original.getSha256());
            asset.setBytes(original.getBytes());
            asset.setMime(original.getMime());
            asset.setFile(copied);
            save.saving(asset);
        }
    }

    private void copySteps(SaveContext save, LessonVersion version, LessonVersion source) {
        List<StepRef> steps = dataManager.unconstrained().load(StepRef.class)
                .query("select s from uic_StepRef s where s.lessonVersion.id = :v order by s.index")
                .parameter("v", source.getId())
                .list();
        for (StepRef original : steps) {
            StepRef step = dataManager.create(StepRef.class);
            step.setLessonVersion(version);
            step.setIndex(original.getIndex());
            step.setStepId(original.getStepId());
            step.setAction(original.getAction());
            step.setInstructionShort(original.getInstructionShort());
            save.saving(step);
        }
    }

    private FileRef copyFile(FileStorage storage, FileRef source, String fileName) {
        if (source == null) {
            return null;
        }
        try (InputStream in = storage.openStream(source)) {
            return storage.saveStream(fileName, in);
        } catch (Exception e) {
            throw new ValidationException("Не удалось скопировать файл урока");
        }
    }

    private String rewriteLessonJson(String content, String copyExternalId, String copyTitle) {
        if (content == null || content.isBlank()) {
            return content;
        }
        try {
            JsonNode node = mapper.readTree(content);
            if (node instanceof ObjectNode object) {
                object.put("id", copyExternalId);
                object.put("title", copyTitle);
                return mapper.writeValueAsString(object);
            }
        } catch (Exception ignored) {
            return content;
        }
        return content;
    }

    private String uniqueExternalId() {
        for (int i = 0; i < 8; i++) {
            String candidate = "copy-" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            Long count = dataManager.unconstrained().loadValue(
                            "select count(l) from uic_Lesson l where l.externalId = :id", Long.class)
                    .parameter("id", candidate)
                    .one();
            if (count == null || count == 0) {
                return candidate;
            }
        }
        return "copy-" + UUID.randomUUID().toString().replace("-", "").substring(0, 20);
    }

    static String copyTitle(String title) {
        String base = title == null || title.isBlank() ? "Урок" : title.trim();
        String suffix = " (копия)";
        if (base.endsWith(suffix)) {
            return base;
        }
        return base + suffix;
    }
}
