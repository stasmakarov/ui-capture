package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.service.CourseTeacherAccessService;
import io.uitrainer.platform.view.course.CourseTeacherRow;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@ActiveProfiles("test")
class CourseTeacherAccessPersistenceTest {

    @Autowired CourseTeacherAccessService teacherAccess;
    @Autowired SystemAuthenticator auth;
    @Autowired DataManager dataManager;
    @Autowired DemoDataInitializer demoData;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void persistsOwnerCoauthorAndSharedTeacher() {
        Course course = auth.withUser("trainer", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId("teach"));
            created.setTitle("Доступ преподавателей");
            created.setOwner(user("trainer"));
            created.setContainsSensitiveData(false);
            created.setSharing(CourseSharing.NONE);
            return dataManager.save(created);
        });

        auth.withUser("trainer", () -> {
            Course loaded = teacherAccess.reload(course.getId());
            List<CourseTeacherRow> rows = new ArrayList<>(teacherAccess.rowsOf(loaded));

            CourseTeacherRow trainer2 = dataManager.create(CourseTeacherRow.class);
            trainer2.setTrainer(user("trainer2"));
            trainer2.setOwner(false);
            trainer2.setCoauthor(true);
            rows.add(trainer2);

            CourseTeacherRow reviewerAsLead = dataManager.create(CourseTeacherRow.class);
            reviewerAsLead.setTrainer(user("director"));
            reviewerAsLead.setOwner(false);
            reviewerAsLead.setCoauthor(false);
            rows.add(reviewerAsLead);

            teacherAccess.apply(loaded, rows, false);
            return dataManager.save(loaded);
        });

        auth.withUser("trainer", () -> {
            Course stored = teacherAccess.reload(course.getId());
            assertThat(stored.getOwner().getUsername()).isEqualTo("trainer");
            assertThat(stored.getSharing()).isEqualTo(CourseSharing.SELECTED);
            assertThat(stored.getCoauthors()).extracting(row -> row.getTrainer().getUsername()).containsExactly("trainer2");
            assertThat(stored.getSharedWith()).extracting(row -> row.getTrainer().getUsername()).containsExactly("director");
            assertThat(teacherAccess.rowsOf(stored)).hasSize(3);
            return null;
        });
    }

    @Test
    void rowsOfImportedCourseWithoutOwnerOmitsGhostRow() {
        Course course = auth.withUser("admin", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId("import"));
            created.setTitle("Импорт без владельца");
            created.setOwner(null);
            created.setContainsSensitiveData(false);
            created.setSharing(CourseSharing.NONE);
            return dataManager.save(created);
        });

        auth.withUser("admin", () -> {
            Course loaded = teacherAccess.reload(course.getId());
            assertThat(loaded.getOwner()).isNull();
            assertThat(teacherAccess.rowsOf(loaded)).isEmpty();
            return null;
        });
    }

    @Test
    void allTeachersCheckboxMapsToSharingAll() {
        Course course = auth.withUser("trainer", () -> {
            Course created = dataManager.create(Course.class);
            created.setCode(TestPackages.uniqueId("teach-all"));
            created.setTitle("Всем преподавателям");
            created.setOwner(user("trainer"));
            created.setContainsSensitiveData(false);
            return dataManager.save(created);
        });

        auth.withUser("trainer", () -> {
            Course loaded = teacherAccess.reload(course.getId());
            teacherAccess.apply(loaded, teacherAccess.rowsOf(loaded), true);
            return dataManager.save(loaded);
        });

        auth.withUser("trainer", () -> {
            assertThat(teacherAccess.reload(course.getId()).getSharing()).isEqualTo(CourseSharing.ALL_TEACHERS);
            return null;
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }
}
