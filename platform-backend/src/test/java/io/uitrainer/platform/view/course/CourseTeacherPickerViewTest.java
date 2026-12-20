package io.uitrainer.platform.view.course;

import io.jmix.flowui.DialogWindows;
import io.jmix.flowui.component.combobox.EntityComboBox;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = CourseTeacherPickerViewTest.AdminAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class CourseTeacherPickerViewTest {

    @Autowired
    DialogWindows dialogWindows;
    @Autowired
    DemoDataInitializer demoData;

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void opensWithoutDataBindingError() {
        var dialog = dialogWindows.view(UiTestUtils.getCurrentView(), CourseTeacherPickerView.class).build();
        dialog.open();
        CourseTeacherPickerView picker = dialog.getView();
        assertThat(picker).isNotNull();
        EntityComboBox<User> trainerField = UiTestUtils.getComponent(picker, "trainerField");
        assertThat(trainerField).isNotNull();
        assertThat(trainerField.isEnabled()).isTrue();
        dialog.close();
    }

    public static class AdminAuthenticator implements UiTestAuthenticator {
        @Override
        public void setupAuthentication(ApplicationContext context) {
            context.getBean(DemoDataInitializer.class).init();
            context.getBean(io.jmix.core.security.SystemAuthenticator.class).begin("admin");
        }

        @Override
        public void removeAuthentication(ApplicationContext context) {
            context.getBean(io.jmix.core.security.SystemAuthenticator.class).end();
        }
    }
}