package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.SelfRegistrationService;
import io.uitrainer.platform.service.UserProvisioning;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class SelfRegistrationServiceTest {

    @Autowired SelfRegistrationService registration;
    @Autowired DataManager dataManager;
    @Autowired DemoDataInitializer demoData;
    @Autowired UserProvisioning provisioning;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired io.jmix.core.security.SystemAuthenticator auth;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void createsStudentWithEmailEqualToUsername() {
        String email = uniqueEmail("reg");
        Map<String, Object> created = registration.register("Иван", "Петров", email.toUpperCase(), "+7999", "secret1", null);

        User user = dataManager.unconstrained().load(User.class).id((UUID) created.get("id")).one();
        assertThat(user.getUsername()).isEqualTo(email);
        assertThat(user.getEmail()).isEqualTo(email);
        assertThat(user.getFirstName()).isEqualTo("Иван");
        assertThat(user.getLastName()).isEqualTo("Петров");
        assertThat(user.getPhone()).isEqualTo("+7999");
        assertThat(user.getActive()).isTrue();
        assertThat(passwordEncoder.matches("secret1", user.getPassword())).isTrue();
        assertThat(auth.withSystem(() -> provisioning.resourceRoles(email))).contains(StudentRole.CODE, "ui-minimal");
    }

    @Test
    void duplicateEmailReturnsConflict() {
        String email = uniqueEmail("dup");
        registration.register("Иван", "Петров", email, null, "secret1", null);
        assertThatThrownBy(() -> registration.register("Пётр", "Иванов", email, null, "secret1", null))
                .isInstanceOf(ConflictException.class)
                .hasMessage(SelfRegistrationService.DUPLICATE_MESSAGE);
    }

    @Test
    void registersAndEnrollsOnOpenCourse() {
        Course course = openCourse();
        String email = uniqueEmail("enroll");
        Map<String, Object> created = registration.register("Анна", "Сидорова", email, null, "secret1", course.getId());
        assertThat(created.get("enrolled")).isEqualTo(true);

        User user = dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", email)
                .one();
        SelfEnrollment enrollment = dataManager.unconstrained().load(SelfEnrollment.class)
                .query("select e from uic_SelfEnrollment e where e.student.id = :s and e.course.id = :c")
                .parameter("s", user.getId())
                .parameter("c", course.getId())
                .one();
        assertThat(enrollment.getEnrolledAt()).isNotNull();
    }

    @Test
    void rejectsForeignEmail() {
        assertThatThrownBy(() -> registration.register("Иван", "Петров", "user@gmail.com", null, "secret1", null))
                .isInstanceOf(ValidationException.class);
    }

    private Course openCourse() {
        return auth.withUser("trainer", () -> {
            Course course = dataManager.create(Course.class);
            course.setCode(TestPackages.uniqueId("regc"));
            course.setTitle("Открытый курс регистрации");
            course.setOwner(dataManager.load(User.class).query("select u from User u where u.username = :u")
                    .parameter("u", "trainer").one());
            course.setPublicAccess(true);
            course.setContainsSensitiveData(false);
            course.setStatus(CourseStatus.PUBLISHED);
            return dataManager.save(course);
        });
    }

    private static String uniqueEmail(String prefix) {
        return prefix + "-" + UUID.randomUUID().toString().substring(0, 8) + "@example.ru";
    }
}
