package io.uitrainer.platform.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileRef;
import io.jmix.core.FileStorage;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.LifecycleTransition;
import io.uitrainer.platform.entity.StepRef;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Редактор шагов урока на платформе. Черновик текущей версии правится на месте.
 * Опубликованная, проверяемая и закрепленная версии остаются неизменными: для правки
 * создаётся новый черновик с копией файлов.
 */
@Service
public class LessonStepEditorService {

    private static final List<String> STEP_ACTIONS = List.of("input", "click", "select", "key");

    private final DataManager dataManager;
    private final CurrentUserAccess access;
    private final CourseAccessService courseAccess;
    private final LessonJsonValidator lessonJsonValidator;
    private final LessonVersionImmutability immutability;
    private final FileStorageLocator fileStorageLocator;
    private final TimeSource timeSource;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    @PersistenceContext
    private EntityManager entityManager;

    public LessonStepEditorService(DataManager dataManager, CurrentUserAccess access,
                                   CourseAccessService courseAccess, LessonJsonValidator lessonJsonValidator,
                                   LessonVersionImmutability immutability, FileStorageLocator fileStorageLocator,
                                   TimeSource timeSource, JdbcTemplate jdbc) {
        this.dataManager = dataManager;
        this.access = access;
        this.courseAccess = courseAccess;
        this.lessonJsonValidator = lessonJsonValidator;
        this.immutability = immutability;
        this.fileStorageLocator = fileStorageLocator;
        this.timeSource = timeSource;
        this.jdbc = jdbc;
    }

    public LessonStepEditorSnapshot load(UUID lessonId) {
        Lesson lesson = loadLesson(lessonId);
        assertCanView(lesson);
        LessonVersion version = requireCurrentVersion(lesson);
        ObjectNode lessonJson = parseLesson(version.getContent());
        boolean canEdit = canEdit(lesson);
        boolean editableInPlace = canEdit && canEditInPlace(lesson, version);
        return snapshot(lesson, version, lessonJson, canEdit, editableInPlace);
    }

    public boolean canEditInPlace(UUID lessonId) {
        Lesson lesson = loadLesson(lessonId);
        if (lesson.getCurrentVersion() == null) {
            return false;
        }
        return canEdit(lesson) && canEditInPlace(lesson, lesson.getCurrentVersion());
    }

    @Transactional
    public LessonStepEditorSnapshot openForEdit(UUID lessonId) {
        Lesson lesson = loadLesson(lessonId);
        assertCanEdit(lesson);
        LessonVersion version = requireCurrentVersion(lesson);
        if (canEditInPlace(lesson, version)) {
            return snapshot(lesson, version, parseLesson(version.getContent()), true, true);
        }
        return cloneCurrentToDraft(lessonId);
    }

    @Transactional
    public LessonStepEditorSnapshot cloneCurrentToDraft(UUID lessonId) {
        Lesson lesson = loadLesson(lessonId);
        assertCanEdit(lesson);
        if (lesson.getStatus() == LessonStatus.ARCHIVED) {
            throw new AccessException("Архивный урок нельзя редактировать");
        }
        LessonVersion source = requireCurrentVersion(lesson);
        if (canEditInPlace(lesson, source)) {
            return snapshot(lesson, source, parseLesson(source.getContent()), true, true);
        }
        source = dataManager.unconstrained().load(LessonVersion.class)
                .id(source.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("content").add("manifest"))
                .one();
        int nextNo = nextVersionNo(lesson);
        LessonVersion draft = copyVersion(lesson, source, nextNo);
        SaveContext save = new SaveContext();
        save.saving(draft);
        copyAssets(save, draft, source, lesson.getExternalId(), nextNo);
        copySteps(save, draft, source);

        LessonStatus from = lesson.getStatus();
        if (from == LessonStatus.REVIEW) {
            lesson.setStatus(LessonStatus.DRAFT);
        }
        LifecycleTransition transition = dataManager.create(LifecycleTransition.class);
        transition.setLesson(lesson);
        transition.setLessonVersion(draft);
        transition.setFromStatus(from);
        transition.setToStatus(lesson.getStatus());
        transition.setActor(access.username());
        transition.setAt(timeSource.now().toOffsetDateTime());
        transition.setComment("Создан черновик версии " + nextNo + " для правки шагов");
        save.saving(lesson, transition);
        LessonAccessListener.runLifecycleSave(() -> dataManager.unconstrained().save(save));

        Lesson saved = dataManager.unconstrained().load(Lesson.class).id(lesson.getId()).one();
        saved.setCurrentVersion(dataManager.unconstrained().getReference(LessonVersion.class, draft.getId()));
        LessonAccessListener.runLifecycleSave(() -> dataManager.unconstrained().save(saved));
        return load(lessonId);
    }

    @Transactional
    public LessonStepEditorSnapshot save(UUID versionId, List<LessonStepPatch> patches) {
        LessonVersion version = loadVersion(versionId);
        Lesson lesson = loadLesson(version.getLesson().getId());
        assertCanEdit(lesson);
        assertEditableDraft(lesson, version);
        if (patches == null || patches.isEmpty()) {
            throw new ValidationException("В уроке должен остаться хотя бы один шаг");
        }
        ObjectNode lessonJson = parseLesson(version.getContent());
        applyPatches(lessonJson, patches);
        persistDraft(lesson, version, lessonJson);
        return load(lesson.getId());
    }

    @Transactional
    public LessonStepEditorSnapshot updateStep(UUID versionId, LessonStepPatch patch) {
        LessonStepEditorSnapshot current = loadByVersion(versionId);
        List<LessonStepPatch> patches = new ArrayList<>();
        boolean found = false;
        for (LessonStepEditorStep step : current.steps()) {
            if (step.id().equals(patch.stepId())) {
                patches.add(patch);
                found = true;
            } else {
                patches.add(LessonStepPatch.from(step));
            }
        }
        if (!found) {
            throw new ValidationException("Шаг не найден");
        }
        return save(versionId, patches);
    }

    @Transactional
    public LessonStepEditorSnapshot moveStep(UUID versionId, String stepId, int delta) {
        LessonStepEditorSnapshot current = loadByVersion(versionId);
        List<LessonStepPatch> patches = new ArrayList<>();
        int index = -1;
        for (int i = 0; i < current.steps().size(); i++) {
            patches.add(LessonStepPatch.from(current.steps().get(i)));
            if (current.steps().get(i).id().equals(stepId)) {
                index = i;
            }
        }
        if (index < 0) {
            throw new ValidationException("Шаг не найден");
        }
        int target = index + delta;
        if (target < 0 || target >= patches.size()) {
            return current;
        }
        LessonStepPatch moved = patches.remove(index);
        patches.add(target, moved);
        return save(versionId, patches);
    }

    @Transactional
    public LessonStepEditorSnapshot deleteStep(UUID versionId, String stepId) {
        LessonStepEditorSnapshot current = loadByVersion(versionId);
        if (current.steps().size() <= 1) {
            throw new ValidationException("В уроке должен остаться хотя бы один шаг");
        }
        List<LessonStepPatch> patches = new ArrayList<>();
        boolean found = false;
        for (LessonStepEditorStep step : current.steps()) {
            if (step.id().equals(stepId)) {
                found = true;
                continue;
            }
            patches.add(LessonStepPatch.from(step));
        }
        if (!found) {
            throw new ValidationException("Шаг не найден");
        }
        return save(versionId, patches);
    }

    public LessonAsset screenshotAsset(UUID versionId, String path) {
        if (path == null || path.isBlank()) {
            return null;
        }
        return dataManager.unconstrained().load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v and a.path = :p")
                .parameter("v", versionId)
                .parameter("p", path)
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElse(null);
    }

    public InputStream openAsset(LessonAsset asset) {
        return fileStorageLocator.getDefault().openStream(asset.getFile());
    }

    private LessonStepEditorSnapshot loadByVersion(UUID versionId) {
        LessonVersion version = loadVersion(versionId);
        return load(version.getLesson().getId());
    }

    private void persistDraft(Lesson lesson, LessonVersion version, ObjectNode lessonJson) {
        try {
            lessonJsonValidator.validate(lessonJson);
        } catch (PackageException e) {
            throw new ValidationException(e.getMessage());
        }
        String json;
        try {
            json = mapper.writeValueAsString(lessonJson);
        } catch (Exception e) {
            throw new ValidationException("Не удалось сохранить lesson.json");
        }
        Integer schemaVersion = lessonJson.path("schemaVersion").isInt()
                ? lessonJson.path("schemaVersion").asInt()
                : version.getSchemaVersion();
        Integer passScore = LessonImportService.passScoreFromLesson(lessonJson);
        String sha = LessonPackageReader.sha256(json.getBytes(StandardCharsets.UTF_8));
        int stepCount = lessonJson.path("steps").size();
        // JSONB через JDBC: DataManager не записывает обновление неизменяемой ранее LessonVersion.
        jdbc.update(
                "update uic_lesson_version set content = cast(? as jsonb), content_sha256 = ?, step_count = ?, "
                        + "schema_version = ?, default_pass_score = ?, version = version + 1 where id = ?",
                json, sha, stepCount, schemaVersion, passScore, version.getId());

        List<StepRef> existing = dataManager.unconstrained().load(StepRef.class)
                .query("select s from uic_StepRef s where s.lessonVersion.id = :v")
                .parameter("v", version.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("lessonVersion", FetchPlan.INSTANCE_NAME))
                .list();
        SaveContext save = new SaveContext();
        existing.forEach(save::removing);
        int index = 0;
        LessonVersion versionRef = dataManager.unconstrained().getReference(LessonVersion.class, version.getId());
        for (JsonNode step : lessonJson.path("steps")) {
            StepRef ref = dataManager.create(StepRef.class);
            ref.setLessonVersion(versionRef);
            ref.setIndex(index++);
            ref.setStepId(step.path("id").asText("step-" + index));
            ref.setAction(step.path("action").asText(null));
            String instruction = step.path("instruction").asText("");
            ref.setInstructionShort(instruction.length() > 500 ? instruction.substring(0, 497) + "…" : instruction);
            save.saving(ref);
        }
        LessonVersionImmutability.runDraftEdit(() -> dataManager.unconstrained().save(save));
        if (entityManager != null) {
            entityManager.flush();
            entityManager.clear();
        }
    }

    private void applyPatches(ObjectNode lessonJson, List<LessonStepPatch> patches) {
        ArrayNode steps = (ArrayNode) lessonJson.get("steps");
        if (steps == null || !steps.isArray()) {
            throw new ValidationException("В уроке нет списка шагов");
        }
        Map<String, ObjectNode> byId = new LinkedHashMap<>();
        for (JsonNode step : steps) {
            if (step instanceof ObjectNode object) {
                byId.put(object.path("id").asText(), object);
            }
        }
        ArrayNode rewritten = mapper.createArrayNode();
        int index = 0;
        Set<String> updatedHotspots = new LinkedHashSet<>();
        for (LessonStepPatch patch : patches) {
            ObjectNode step = byId.get(patch.stepId());
            if (step == null) {
                throw new ValidationException("Шаг «" + patch.stepId() + "» не найден");
            }
            applyPatch(lessonJson, step, patch, updatedHotspots);
            step.put("index", index++);
            rewritten.add(step);
        }
        if (rewritten.isEmpty()) {
            throw new ValidationException("В уроке должен остаться хотя бы один шаг");
        }
        lessonJson.set("steps", rewritten);
        JsonNode meta = lessonJson.get("meta");
        if (meta instanceof ObjectNode metaObject) {
            metaObject.put("stepCount", rewritten.size());
            int edited = metaObject.path("manuallyEditedSteps").asInt(0);
            metaObject.put("manuallyEditedSteps", Math.max(edited, rewritten.size()));
        }
    }

    private void applyPatch(ObjectNode lessonJson, ObjectNode step, LessonStepPatch patch,
                            Set<String> updatedHotspots) {
        if (patch.instruction() != null) {
            step.put("instruction", patch.instruction());
        }
        if (patch.hint() != null) {
            step.put("hint", patch.hint());
        }
        if (patch.expectedValue() != null) {
            step.put("expectedValue", patch.expectedValue());
        }
        if (patch.action() != null && !patch.action().isBlank()) {
            if (!STEP_ACTIONS.contains(patch.action())) {
                throw new ValidationException("Неизвестное действие шага");
            }
            step.put("action", patch.action());
        }
        ObjectNode hotspot = findHotspot(lessonJson, step.path("screenId").asText(), step.path("hotspotId").asText());
        if (hotspot == null) {
            return;
        }
        String hotspotKey = step.path("screenId").asText() + "/" + step.path("hotspotId").asText();
        if (updatedHotspots.contains(hotspotKey) || !hotspotChanged(hotspot, patch)) {
            return;
        }
        if (patch.hotspotLabel() != null) {
            hotspot.put("label", patch.hotspotLabel());
        }
        if (patch.boxX() != null || patch.boxY() != null || patch.boxWidth() != null || patch.boxHeight() != null) {
            ObjectNode box = hotspot.has("box") && hotspot.get("box").isObject()
                    ? (ObjectNode) hotspot.get("box")
                    : hotspot.putObject("box");
            if (patch.boxX() != null) {
                box.put("x", patch.boxX());
            }
            if (patch.boxY() != null) {
                box.put("y", patch.boxY());
            }
            if (patch.boxWidth() != null) {
                box.put("width", patch.boxWidth());
            }
            if (patch.boxHeight() != null) {
                box.put("height", patch.boxHeight());
            }
        }
        updatedHotspots.add(hotspotKey);
    }

    private boolean hotspotChanged(ObjectNode hotspot, LessonStepPatch patch) {
        if (patch.hotspotLabel() != null && !patch.hotspotLabel().equals(hotspot.path("label").asText(""))) {
            return true;
        }
        JsonNode box = hotspot.path("box");
        return differs(patch.boxX(), box.path("x"))
                || differs(patch.boxY(), box.path("y"))
                || differs(patch.boxWidth(), box.path("width"))
                || differs(patch.boxHeight(), box.path("height"));
    }

    private boolean differs(Double patchValue, JsonNode stored) {
        if (patchValue == null) {
            return false;
        }
        return !stored.isNumber() || Double.compare(stored.asDouble(), patchValue) != 0;
    }

    private LessonStepEditorSnapshot snapshot(Lesson lesson, LessonVersion version, ObjectNode lessonJson,
                                              boolean canEdit, boolean editableInPlace) {
        List<LessonStepEditorStep> steps = new ArrayList<>();
        int index = 0;
        for (JsonNode stepNode : lessonJson.path("steps")) {
            if (!(stepNode instanceof ObjectNode step)) {
                continue;
            }
            String screenId = step.path("screenId").asText("");
            ObjectNode screen = findScreen(lessonJson, screenId);
            ObjectNode hotspot = findHotspot(lessonJson, screenId, step.path("hotspotId").asText());
            JsonNode box = hotspot == null ? null : hotspot.get("box");
            JsonNode viewport = screen == null ? lessonJson.get("viewport") : screen.get("viewport");
            steps.add(new LessonStepEditorStep(
                    step.path("id").asText("step-" + (index + 1)),
                    step.path("index").isNumber() ? step.path("index").asInt() : index,
                    step.path("action").asText(""),
                    step.path("instruction").asText(""),
                    step.path("hint").asText(""),
                    step.path("expectedValue").asText(""),
                    screenId,
                    screen == null ? "" : screen.path("title").asText(""),
                    screen == null ? "" : screen.path("screenshot").asText(""),
                    viewport != null && viewport.path("width").isNumber() ? viewport.path("width").asInt(1280) : 1280,
                    viewport != null && viewport.path("height").isNumber() ? viewport.path("height").asInt(800) : 800,
                    step.path("hotspotId").asText(""),
                    hotspot == null ? "" : hotspot.path("label").asText(""),
                    hotspot == null ? "" : hotspot.path("kind").asText(""),
                    box != null && box.path("x").isNumber() ? box.path("x").asDouble() : 0,
                    box != null && box.path("y").isNumber() ? box.path("y").asDouble() : 0,
                    box != null && box.path("width").isNumber() ? box.path("width").asDouble() : 0,
                    box != null && box.path("height").isNumber() ? box.path("height").asDouble() : 0
            ));
            index++;
        }
        boolean needsClone = canEdit && !editableInPlace && lesson.getStatus() != LessonStatus.ARCHIVED;
        return new LessonStepEditorSnapshot(
                lesson.getId(),
                version.getId(),
                version.getVersionNo(),
                lesson.getTitle(),
                lesson.getStatus(),
                canEdit,
                editableInPlace,
                needsClone,
                steps
        );
    }

    private boolean canEditInPlace(Lesson lesson, LessonVersion version) {
        if (lesson.getStatus() != LessonStatus.DRAFT && lesson.getStatus() != LessonStatus.PUBLISHED) {
            return false;
        }
        if (lesson.getStatus() == LessonStatus.PUBLISHED
                && lesson.getPublishedVersion() != null
                && version.getId().equals(lesson.getPublishedVersion().getId())
                && (lesson.getCurrentVersion() == null || version.getId().equals(lesson.getCurrentVersion().getId()))) {
            return false;
        }
        return immutability.isEditableDraft(version.getId());
    }

    private void assertEditableDraft(Lesson lesson, LessonVersion version) {
        if (!canEditInPlace(lesson, version)) {
            throw new IllegalStateException("Опубликованную версию урока нельзя править на месте: создайте новый черновик");
        }
    }

    private LessonVersion copyVersion(Lesson lesson, LessonVersion source, int nextNo) {
        LessonVersion version = dataManager.create(LessonVersion.class);
        version.setLesson(lesson);
        version.setVersionNo(nextNo);
        version.setSchemaVersion(source.getSchemaVersion());
        version.setTitle(source.getTitle());
        version.setContent(source.getContent());
        version.setManifest(source.getManifest());
        version.setContentSha256(source.getContentSha256());
        version.setPackageSha256(source.getPackageSha256());
        version.setStepCount(source.getStepCount());
        version.setDefaultPassScore(source.getDefaultPassScore());
        version.setUploadedBy(access.authenticatedUsername());
        version.setStudioVersion(source.getStudioVersion());
        FileStorage storage = fileStorageLocator.getDefault();
        String prefix = lesson.getExternalId() + "-v" + nextNo + "-";
        version.setPackageFile(copyFile(storage, source.getPackageFile(), prefix + "package.lesson.zip"));
        version.setTrainerHtml(copyFile(storage, source.getTrainerHtml(), prefix + "trainer.html"));
        return version;
    }

    private void copyAssets(SaveContext save, LessonVersion version, LessonVersion source, String externalId, int nextNo) {
        FileStorage storage = fileStorageLocator.getDefault();
        String prefix = externalId + "-v" + nextNo + "-";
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

    private int nextVersionNo(Lesson lesson) {
        Integer max = dataManager.unconstrained().loadValue(
                        "select max(v.versionNo) from uic_LessonVersion v where v.lesson = :l", Integer.class)
                .parameter("l", lesson)
                .one();
        return max == null ? 1 : max + 1;
    }

    private ObjectNode parseLesson(String content) {
        if (content == null || content.isBlank()) {
            throw new ValidationException("У версии нет lesson.json");
        }
        try {
            JsonNode node = mapper.readTree(content);
            if (!(node instanceof ObjectNode object)) {
                throw new ValidationException("lesson.json должен быть объектом");
            }
            return object;
        } catch (ValidationException e) {
            throw e;
        } catch (Exception e) {
            throw new ValidationException("Не удалось прочитать lesson.json");
        }
    }

    private ObjectNode findScreen(ObjectNode lessonJson, String screenId) {
        for (JsonNode screen : lessonJson.path("screens")) {
            if (screen instanceof ObjectNode object && screenId.equals(object.path("id").asText())) {
                return object;
            }
        }
        return null;
    }

    private ObjectNode findHotspot(ObjectNode lessonJson, String screenId, String hotspotId) {
        ObjectNode screen = findScreen(lessonJson, screenId);
        if (screen == null) {
            return null;
        }
        for (JsonNode hotspot : screen.path("hotspots")) {
            if (hotspot instanceof ObjectNode object && hotspotId.equals(object.path("id").asText())) {
                return object;
            }
        }
        return null;
    }

    private Lesson loadLesson(UUID lessonId) {
        if (lessonId == null) {
            throw new ValidationException("Не задан урок");
        }
        return dataManager.unconstrained().load(Lesson.class)
                .id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("author", FetchPlan.BASE)
                        .add("course", cp -> cp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                        .add("currentVersion", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Урок не найден"));
    }

    private LessonVersion loadVersion(UUID versionId) {
        if (versionId == null) {
            throw new ValidationException("Не задана версия урока");
        }
        return dataManager.unconstrained().load(LessonVersion.class)
                .id(versionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("lesson", FetchPlan.BASE).add("content"))
                .optional()
                .orElseThrow(() -> new AccessException("Версия урока не найдена"));
    }

    private LessonVersion requireCurrentVersion(Lesson lesson) {
        if (lesson.getCurrentVersion() == null) {
            throw new ValidationException("У урока нет загруженной версии");
        }
        return dataManager.unconstrained().load(LessonVersion.class)
                .id(lesson.getCurrentVersion().getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("content").add("lesson", FetchPlan.BASE))
                .one();
    }

    private void assertCanView(Lesson lesson) {
        if (access.isAdmin() || access.isReviewer() || access.isDirector()) {
            return;
        }
        if (canEdit(lesson)) {
            return;
        }
        throw new AccessException("Нет доступа к редактору шагов");
    }

    private void assertCanEdit(Lesson lesson) {
        if (!canEdit(lesson)) {
            throw new AccessException("Редактировать шаги могут автор урока, владелец курса, директор и администратор");
        }
        Course course = lesson.getCourse();
        if (course != null && course.getStatus() == CourseStatus.ARCHIVED) {
            throw new AccessException(CourseLifecycleService.ARCHIVED_READ_ONLY);
        }
        if (lesson.getStatus() == LessonStatus.ARCHIVED) {
            throw new AccessException("Архивный урок нельзя редактировать");
        }
    }

    boolean canEdit(Lesson lesson) {
        if (access.isAdmin() || access.isDirector()) {
            return true;
        }
        if (!access.isTrainer()) {
            return false;
        }
        if (lesson.getCourse() == null) {
            return lesson.getAuthor() != null && access.username().equals(lesson.getAuthor().getUsername());
        }
        return courseAccess.canEdit(lesson.getCourse());
    }

    public record LessonStepEditorSnapshot(
            UUID lessonId,
            UUID versionId,
            int versionNo,
            String lessonTitle,
            LessonStatus lessonStatus,
            boolean canEdit,
            boolean editableInPlace,
            boolean needsClone,
            List<LessonStepEditorStep> steps
    ) {
    }

    public record LessonStepEditorStep(
            String id,
            int index,
            String action,
            String instruction,
            String hint,
            String expectedValue,
            String screenId,
            String screenTitle,
            String screenshotPath,
            int viewportWidth,
            int viewportHeight,
            String hotspotId,
            String hotspotLabel,
            String hotspotKind,
            double boxX,
            double boxY,
            double boxWidth,
            double boxHeight
    ) {
    }

    public record LessonStepPatch(
            String stepId,
            String instruction,
            String hint,
            String expectedValue,
            String action,
            String hotspotLabel,
            Double boxX,
            Double boxY,
            Double boxWidth,
            Double boxHeight
    ) {
        public static LessonStepPatch from(LessonStepEditorStep step) {
            return new LessonStepPatch(
                    step.id(),
                    step.instruction(),
                    step.hint(),
                    step.expectedValue(),
                    step.action(),
                    step.hotspotLabel(),
                    step.boxX(),
                    step.boxY(),
                    step.boxWidth(),
                    step.boxHeight()
            );
        }
    }
}
