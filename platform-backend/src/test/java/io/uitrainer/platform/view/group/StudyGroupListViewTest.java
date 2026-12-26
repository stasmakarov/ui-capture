package io.uitrainer.platform.view.group;

import com.vaadin.flow.component.Component;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.component.checkbox.JmixCheckbox;
import io.jmix.flowui.model.CollectionContainer;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.jmix.flowui.view.ViewControllerUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = StudyGroupListViewTest.TrainerAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class StudyGroupListViewTest {

    @Autowired ViewNavigators viewNavigators;
    @Autowired DemoDataInitializer demoData;
    @Autowired DataManager dataManager;
    @Autowired SystemAuthenticator auth;

    @BeforeEach
    void seed() {
        demoData.init();
    }

    @Test
    void defaultListShowsOpenGroupsAndHidesClosed() {
        String prefix = "ui-" + UUID.randomUUID().toString().substring(0, 8);
        StudyGroup created = saveGroup(prefix + "-created", GroupStatus.CREATED);
        StudyGroup active = saveGroup(prefix + "-active", GroupStatus.ACTIVE);
        StudyGroup closed = saveGroup(prefix + "-closed", GroupStatus.CLOSED);

        viewNavigators.view(UiTestUtils.getCurrentView(), StudyGroupListView.class).navigate();
        StudyGroupListView view = UiTestUtils.getCurrentView();
        List<String> names = containerNames(view);

        assertThat(names).contains(created.getName(), active.getName(), DemoDataInitializer.DEMO_GROUP_NAME);
        assertThat(names).doesNotContain(closed.getName());

        JmixCheckbox includeClosed = (JmixCheckbox) find(view, "includeClosedField");
        includeClosed.setValue(true);
        names = containerNames(view);
        assertThat(names).contains(created.getName(), active.getName(), closed.getName());

        includeClosed.setValue(false);
        names = containerNames(view);
        assertThat(names).contains(created.getName(), active.getName());
        assertThat(names).doesNotContain(closed.getName());
    }

    private static List<String> containerNames(StudyGroupListView view) {
        @SuppressWarnings("unchecked")
        CollectionContainer<StudyGroup> container =
                (CollectionContainer<StudyGroup>) ViewControllerUtils.getViewData(view).getContainer("groupsDc");
        return container.getItems().stream().map(StudyGroup::getName).toList();
    }

    private StudyGroup saveGroup(String name, GroupStatus status) {
        return auth.withUser("trainer", () -> {
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName(name);
            group.setOwner(user("trainer"));
            group.setStatus(status);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            return dataManager.save(group);
        });
    }

    private User user(String username) {
        return dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one();
    }

    private static Component find(Component root, String id) {
        if (id.equals(root.getId().orElse(null))) {
            return root;
        }
        return root.getChildren()
                .map(child -> find(child, id))
                .filter(component -> component != null)
                .findFirst()
                .orElse(null);
    }

    public static class TrainerAuthenticator implements UiTestAuthenticator {
        @Override
        public void setupAuthentication(ApplicationContext context) {
            context.getBean(DemoDataInitializer.class).init();
            context.getBean(SystemAuthenticator.class).begin("trainer");
        }

        @Override
        public void removeAuthentication(ApplicationContext context) {
            context.getBean(SystemAuthenticator.class).end();
        }
    }
}
