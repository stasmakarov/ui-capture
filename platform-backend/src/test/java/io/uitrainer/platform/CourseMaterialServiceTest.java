package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.FileRef;
import io.jmix.core.FileStorage;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CourseMaterialRules;
import io.uitrainer.platform.service.CourseMaterialService;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class CourseMaterialServiceTest {

    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;
    @Autowired DemoDataInitializer demoData;
    @Autowired CourseMaterialService materials;
    @Autowired FileStorageLocator fileStorageLocator;

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void persistsFileAndLinkAndRejectsInvalidUploads() {
        Course course = course("mat-persist");
        CourseMaterial file = auth.withUser("trainer", () -> {
            CourseMaterial material = dataManager.create(CourseMaterial.class);
            material.setCourse(course);
            material.setType(CourseMaterialType.FILE);
            material.setTitle("Памятка");
            material.setFileRef(store("guide.pdf", "pdf-bytes"));
            return materials.save(material);
        });
        CourseMaterial link = auth.withUser("trainer", () -> {
            CourseMaterial material = dataManager.create(CourseMaterial.class);
            material.setCourse(course);
            material.setType(CourseMaterialType.LINK);
            material.setTitle("НПА");
            material.setExternalUrl("https://example.test/npa");
            return materials.save(material);
        });

        List<CourseMaterial> stored = materials.list(course.getId());
        assertThat(stored).extracting(CourseMaterial::getTitle).containsExactly("Памятка", "НПА");
        assertThat(file.getFileName()).isEqualTo("guide.pdf");
        assertThat(file.getFileSize()).isEqualTo(9L);
        assertThat(link.getExternalUrl()).isEqualTo("https://example.test/npa");

        auth.withUser("trainer", () -> {
            CourseMaterial badUrl = dataManager.create(CourseMaterial.class);
            badUrl.setCourse(course);
            badUrl.setType(CourseMaterialType.LINK);
            badUrl.setTitle("Плохая ссылка");
            badUrl.setExternalUrl("javascript:alert(1)");
            assertThatThrownBy(() -> materials.save(badUrl)).isInstanceOf(ValidationException.class);

            CourseMaterial exe = dataManager.create(CourseMaterial.class);
            exe.setCourse(course);
            exe.setType(CourseMaterialType.FILE);
            exe.setTitle("Вирус");
            exe.setFileRef(store("virus.exe", "MZ"));
            assertThatThrownBy(() -> materials.save(exe)).isInstanceOf(ValidationException.class);

            CourseMaterial html = dataManager.create(CourseMaterial.class);
            html.setCourse(course);
            html.setType(CourseMaterialType.FILE);
            html.setTitle("Страница");
            html.setFileRef(store("page.html", "<html></html>"));
            assertThatThrownBy(() -> materials.save(html)).isInstanceOf(ValidationException.class);

            CourseMaterial huge = dataManager.create(CourseMaterial.class);
            huge.setCourse(course);
            huge.setType(CourseMaterialType.FILE);
            huge.setTitle("Большой");
            huge.setFileRef(store("big.pdf", "x"));
            huge.setFileSize(CourseMaterialRules.MAX_FILE_BYTES + 1);
            assertThatThrownBy(() -> materials.save(huge)).isInstanceOf(ValidationException.class)
                    .hasMessageContaining("50 МБ");
            return null;
        });
    }

    @Test
    void reordersAndCleansFileOnDelete() {
        Course course = course("mat-order");
        CourseMaterial first = saveFile(course, "Первый", "one.pdf");
        CourseMaterial second = saveFile(course, "Второй", "two.pdf");
        FileRef storedFile = first.getFileRef();
        FileStorage storage = fileStorageLocator.getDefault();
        assertThat(storage.fileExists(storedFile)).isTrue();

        auth.withUser("trainer", () -> {
            materials.reorder(course.getId(), second.getId(), -1);
            return null;
        });
        assertThat(materials.list(course.getId())).extracting(CourseMaterial::getTitle)
                .containsExactly("Второй", "Первый");

        auth.withUser("trainer", () -> {
            materials.delete(first);
            return null;
        });
        assertThat(materials.list(course.getId())).extracting(CourseMaterial::getTitle)
                .containsExactly("Второй");
        assertThat(storage.fileExists(storedFile)).isFalse();
    }

    private CourseMaterial saveFile(Course course, String title, String fileName) {
        return auth.withUser("trainer", () -> {
            CourseMaterial material = dataManager.create(CourseMaterial.class);
            material.setCourse(course);
            material.setType(CourseMaterialType.FILE);
            material.setTitle(title);
            material.setFileRef(store(fileName, title));
            return materials.save(material);
        });
    }

    private FileRef store(String fileName, String content) {
        return fileStorageLocator.getDefault()
                .saveStream(fileName, new ByteArrayInputStream(content.getBytes(StandardCharsets.UTF_8)));
    }

    private Course course(String prefix) {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId(prefix));
            course.setTitle("Курс " + prefix);
            course.setOwner(user("trainer"));
            course.setContainsSensitiveData(false);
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
