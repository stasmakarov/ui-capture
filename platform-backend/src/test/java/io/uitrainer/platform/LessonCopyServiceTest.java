package io.uitrainer.platform;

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
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.LessonCopyService;
import io.uitrainer.platform.service.LessonImportService;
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
class LessonCopyServiceTest {

    @Autowired LessonCopyService copies;
    @Autowired LessonImportService importService;
    @Autowired SystemAuthenticator auth;
    @Autowired DataManager dataManager;
    @Autowired DemoDataInitializer demoData;
    @Autowired FileStorageLocator fileStorageLocator;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void duplicateCreatesDraftWithIndependentFiles() {
        Course course = course("Копия курса");
        UUID sourceId = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId("copy-src"), "Исходный урок"),
                course.getId(), "test").lesson().getId());
        Lesson source = loadLesson(sourceId);
        LessonVersion sourceVersion = source.getCurrentVersion();
        List<LessonAsset> sourceAssets = assets(sourceVersion.getId());
        assertThat(sourceAssets).isNotEmpty();

        Lesson copy = auth.withUser("trainer", () -> copies.duplicate(sourceId));
        assertThat(copy.getId()).isNotEqualTo(sourceId);
        assertThat(copy.getTitle()).isEqualTo("Исходный урок (копия)");
        assertThat(copy.getStatus()).isEqualTo(LessonStatus.DRAFT);
        assertThat(copy.getExternalId()).isNotEqualTo(source.getExternalId());
        assertThat(copy.getPublishedVersion()).isNull();
        assertThat(copy.getCurrentVersion()).isNotNull();

        LessonVersion copyVersion = dataManager.unconstrained().load(LessonVersion.class)
                .id(copy.getCurrentVersion().getId())
                .fetchPlan(FetchPlan.BASE)
                .one();
        assertThat(copyVersion.getContent()).contains(copy.getExternalId());
        List<LessonAsset> copyAssets = assets(copyVersion.getId());
        assertThat(copyAssets).hasSameSizeAs(sourceAssets);

        FileStorage storage = fileStorageLocator.getDefault();
        for (int i = 0; i < sourceAssets.size(); i++) {
            LessonAsset original = sourceAssets.get(i);
            LessonAsset cloned = copyAssets.stream()
                    .filter(item -> item.getPath().equals(original.getPath()))
                    .findFirst()
                    .orElseThrow();
            assertThat(cloned.getFile().toString()).isNotEqualTo(original.getFile().toString());
            assertThat(storage.fileExists(original.getFile())).isTrue();
            assertThat(storage.fileExists(cloned.getFile())).isTrue();
        }

        dataManager.unconstrained().remove(copyAssets.get(0));
        assertThat(storage.fileExists(sourceAssets.get(0).getFile())).isTrue();
    }

    @Test
    void studentCannotDuplicate() {
        Course course = course("Чужой курс");
        UUID sourceId = auth.withUser("trainer", () -> importService.importPackage(
                TestPackages.validZip(TestPackages.uniqueId("copy-deny"), "Закрытый урок"),
                course.getId(), "test").lesson().getId());
        assertThatThrownBy(() -> auth.withUser("student", () -> copies.duplicate(sourceId)))
                .isInstanceOf(AccessException.class);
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
            course.setCode(TestPackages.uniqueId("cpy"));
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
