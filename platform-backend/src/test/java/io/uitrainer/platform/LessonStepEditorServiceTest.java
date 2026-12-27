package io.uitrainer.platform;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileStorage;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.StepRef;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.LessonImportService;
import io.uitrainer.platform.service.LessonJsonValidator;
import io.uitrainer.platform.service.LessonLifecycleService;
import io.uitrainer.platform.service.LessonStepEditorService;
import io.uitrainer.platform.service.LessonStepEditorService.LessonStepEditorSnapshot;
import io.uitrainer.platform.service.LessonStepEditorService.LessonStepPatch;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class LessonStepEditorServiceTest {

    @Autowired LessonStepEditorService editor;
    @Autowired LessonImportService importService;
    @Autowired LessonLifecycleService lifecycle;
    @Autowired LessonJsonValidator validator;
    @Autowired SystemAuthenticator auth;
    @Autowired DataManager dataManager;
    @Autowired DemoDataInitializer demoData;
    @Autowired FileStorageLocator fileStorageLocator;

    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void draftEditsUpdateJsonStepRefsAndKeepUnknownFields() throws Exception {
        UUID richId = importDraftWithExtras("edit-rich");
        LessonVersion rich = currentVersion(richId);

        LessonStepEditorSnapshot loaded = auth.withUser("trainer", () -> editor.load(richId));
        assertThat(loaded.editableInPlace()).isTrue();
        assertThat(loaded.steps()).hasSize(3);
        assertThat(loaded.steps().get(1).expectedValue()).isEqualTo("текст");

        LessonStepPatch edited = new LessonStepPatch(
                "step-2",
                "Введите новое значение",
                "Подсказка автора",
                "новое",
                "input",
                "Поле поиска",
                15.0, 25.0, 140.0, 36.0);
        LessonStepEditorSnapshot saved = auth.withUser("trainer", () -> editor.updateStep(rich.getId(), edited));
        assertThat(saved.steps().get(1).instruction()).isEqualTo("Введите новое значение");
        assertThat(saved.steps().get(1).hint()).isEqualTo("Подсказка автора");
        assertThat(saved.steps().get(1).expectedValue()).isEqualTo("новое");
        assertThat(saved.steps().get(1).hotspotLabel()).isEqualTo("Поле поиска");
        assertThat(saved.steps().get(1).boxX()).isEqualTo(15.0);
        assertThat(saved.steps().get(1).boxWidth()).isEqualTo(140.0);

        LessonVersion after = currentVersion(richId);
        JsonNode json = mapper.readTree(after.getContent());
        validator.validate(json);
        assertThat(json.path("customStudioFlag").asText()).isEqualTo("keep-me");
        assertThat(json.path("steps").get(1).path("audio").asText()).isEqualTo("audio/step-2.mp3");
        assertThat(json.path("screens").get(0).path("scroll").path("y").asInt()).isEqualTo(12);
        assertThat(json.path("steps").get(1).path("instruction").asText()).isEqualTo("Введите новое значение");
        assertThat(json.path("screens").get(0).path("hotspots").get(0).path("box").path("height").asDouble()).isEqualTo(36.0);

        List<StepRef> refs = stepRefs(after.getId());
        assertThat(refs).extracting(StepRef::getStepId).containsExactly("step-1", "step-2", "step-3");
        assertThat(refs.get(1).getInstructionShort()).isEqualTo("Введите новое значение");
        assertThat(refs.get(1).getIndex()).isEqualTo(1);
    }

    @Test
    void reorderAndDeleteKeepAtLeastOneStepAndSyncProjection() {
        UUID lessonId = importDraft("edit-order");
        UUID versionId = currentVersion(lessonId).getId();

        LessonStepEditorSnapshot moved = auth.withUser("trainer", () -> editor.moveStep(versionId, "step-3", -1));
        assertThat(moved.steps()).extracting(step -> step.id()).containsExactly("step-1", "step-3", "step-2");
        assertThat(stepRefs(versionId)).extracting(StepRef::getStepId).containsExactly("step-1", "step-3", "step-2");
        assertThat(stepRefs(versionId)).extracting(StepRef::getIndex).containsExactly(0, 1, 2);

        LessonStepEditorSnapshot deleted = auth.withUser("trainer", () -> editor.deleteStep(versionId, "step-1"));
        assertThat(deleted.steps()).extracting(step -> step.id()).containsExactly("step-3", "step-2");
        assertThat(currentVersion(lessonId).getStepCount()).isEqualTo(2);

        auth.withUser("trainer", () -> editor.deleteStep(versionId, "step-3"));
        assertThatThrownBy(() -> auth.withUser("trainer", () -> editor.deleteStep(versionId, "step-2")))
                .isInstanceOf(ValidationException.class)
                .hasMessageContaining("хотя бы один шаг");
        assertThat(stepRefs(versionId)).hasSize(1);
    }

    @Test
    void publishedVersionCannotBeEditedInPlace() {
        UUID lessonId = importDraft("edit-published");
        auth.withUser("trainer", () -> lifecycle.transition(lessonId, LessonStatus.PUBLISHED, null));
        Lesson published = loadLesson(lessonId);
        UUID publishedVersionId = published.getPublishedVersion().getId();
        String before = currentVersion(lessonId).getContent();

        LessonStepEditorSnapshot snapshot = auth.withUser("trainer", () -> editor.load(lessonId));
        assertThat(snapshot.editableInPlace()).isFalse();
        assertThat(snapshot.needsClone()).isTrue();

        LessonStepPatch patch = new LessonStepPatch(
                "step-1", "Нельзя", "", "", "click", "Кнопка", 1.0, 1.0, 10.0, 10.0);
        assertThatThrownBy(() -> auth.withUser("trainer", () -> editor.updateStep(publishedVersionId, patch)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("черновик");
        assertThat(currentVersion(lessonId).getContent()).isEqualTo(before);
        assertThat(loadLesson(lessonId).getPublishedVersion().getId()).isEqualTo(publishedVersionId);
    }

    @Test
    void clonePublishedVersionThenEditWithoutMutatingPublished() throws Exception {
        UUID lessonId = importDraft("edit-clone");
        auth.withUser("trainer", () -> lifecycle.transition(lessonId, LessonStatus.PUBLISHED, null));
        Lesson published = loadLesson(lessonId);
        UUID publishedVersionId = published.getPublishedVersion().getId();
        String publishedContent = dataManager.unconstrained().load(LessonVersion.class)
                .id(publishedVersionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("content"))
                .one()
                .getContent();
        List<LessonAsset> publishedAssets = assets(publishedVersionId);
        FileStorage storage = fileStorageLocator.getDefault();

        LessonStepEditorSnapshot draft = auth.withUser("trainer", () -> editor.cloneCurrentToDraft(lessonId));
        assertThat(draft.editableInPlace()).isTrue();
        assertThat(draft.versionNo()).isEqualTo(2);
        Lesson afterClone = loadLesson(lessonId);
        assertThat(afterClone.getStatus()).isEqualTo(LessonStatus.PUBLISHED);
        assertThat(afterClone.getPublishedVersion().getId()).isEqualTo(publishedVersionId);
        assertThat(afterClone.getCurrentVersion().getId()).isNotEqualTo(publishedVersionId);

        LessonStepPatch patch = new LessonStepPatch(
                "step-1", "Черновик после публикации", "hint", "", "click", "Новая кнопка", 11.0, 22.0, 80.0, 24.0);
        auth.withUser("trainer", () -> editor.updateStep(draft.versionId(), patch));

        LessonVersion publishedAfter = dataManager.unconstrained().load(LessonVersion.class)
                .id(publishedVersionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("content"))
                .one();
        assertThat(publishedAfter.getContent()).isEqualTo(publishedContent);
        JsonNode draftJson = mapper.readTree(currentVersion(lessonId).getContent());
        assertThat(draftJson.path("steps").get(0).path("instruction").asText()).isEqualTo("Черновик после публикации");
        validator.validate(draftJson);

        List<LessonAsset> draftAssets = assets(draft.versionId());
        assertThat(draftAssets).hasSameSizeAs(publishedAssets);
        for (LessonAsset original : publishedAssets) {
            LessonAsset cloned = draftAssets.stream()
                    .filter(item -> item.getPath().equals(original.getPath()))
                    .findFirst()
                    .orElseThrow();
            assertThat(cloned.getFile().toString()).isNotEqualTo(original.getFile().toString());
            assertThat(storage.fileExists(original.getFile())).isTrue();
            assertThat(storage.fileExists(cloned.getFile())).isTrue();
        }
        assertThat(stepRefs(publishedVersionId)).extracting(StepRef::getInstructionShort)
                .containsExactly("Шаг 1: нажмите кнопку", "Шаг 2: нажмите кнопку", "Шаг 3: нажмите кнопку");
        assertThat(stepRefs(draft.versionId()).get(0).getInstructionShort()).isEqualTo("Черновик после публикации");
    }

    @Test
    void studentCannotEditSteps() {
        UUID lessonId = importDraft("edit-deny");
        assertThatThrownBy(() -> auth.withUser("student", () -> editor.load(lessonId)))
                .isInstanceOf(AccessException.class);
        assertThatThrownBy(() -> auth.withUser("student", () -> editor.openForEdit(lessonId)))
                .isInstanceOf(AccessException.class);
    }

    @Test
    void unpublishedDraftThatWasPublishedRequiresClone() {
        UUID lessonId = importDraft("edit-unpublish");
        auth.withUser("trainer", () -> lifecycle.transition(lessonId, LessonStatus.PUBLISHED, null));
        auth.withUser("trainer", () -> lifecycle.transition(lessonId, LessonStatus.DRAFT, null));
        Lesson lesson = loadLesson(lessonId);
        assertThat(lesson.getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(lesson.getCurrentVersion().getId()).isEqualTo(lesson.getPublishedVersion().getId());
        LessonStepEditorSnapshot snapshot = auth.withUser("trainer", () -> editor.load(lessonId));
        assertThat(snapshot.editableInPlace()).isFalse();
        assertThat(snapshot.needsClone()).isTrue();
    }

    private UUID importDraft(String prefix) {
        Course course = course("Курс " + prefix);
        return auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId(prefix), "Урок " + prefix),
                course.getId(), "test").lesson().getId());
    }

    private UUID importDraftWithExtras(String prefix) throws Exception {
        Course course = course("Курс " + prefix);
        String id = TestPackages.uniqueId(prefix);
        var files = TestPackages.lessonFiles(id, "Урок " + prefix);
        ObjectNode lesson = (ObjectNode) mapper.readTree(files.get("lesson.json"));
        lesson.put("customStudioFlag", "keep-me");
        ((ObjectNode) lesson.path("steps").get(1)).put("audio", "audio/step-2.mp3");
        ((ObjectNode) lesson.path("screens").get(0)).putObject("scroll").put("x", 0).put("y", 12);
        files.put("lesson.json", mapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(lesson));
        files.put("audio/step-2.mp3", new byte[]{1, 2, 3, 4});
        return auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.zip(id, "Урок " + prefix, files),
                course.getId(), "test").lesson().getId());
    }

    private LessonVersion currentVersion(UUID lessonId) {
        Lesson lesson = loadLesson(lessonId);
        return dataManager.unconstrained().load(LessonVersion.class)
                .id(lesson.getCurrentVersion().getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("content"))
                .one();
    }

    private List<StepRef> stepRefs(UUID versionId) {
        return dataManager.unconstrained().load(StepRef.class)
                .query("select s from uic_StepRef s where s.lessonVersion.id = :v order by s.index")
                .parameter("v", versionId)
                .list();
    }

    private List<LessonAsset> assets(UUID versionId) {
        return dataManager.unconstrained().load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v order by a.path")
                .parameter("v", versionId)
                .fetchPlan(FetchPlan.BASE)
                .list();
    }

    private Lesson loadLesson(UUID id) {
        return dataManager.unconstrained().load(Lesson.class).id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("currentVersion", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE))
                .one();
    }

    private Course course(String title) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("stp"));
            course.setTitle(title);
            course.setOwner(user("trainer"));
            return dataManager.save(course);
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
