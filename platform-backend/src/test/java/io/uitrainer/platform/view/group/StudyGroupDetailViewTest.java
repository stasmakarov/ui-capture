package io.uitrainer.platform.view.group;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.tabs.Tab;
import com.vaadin.flow.component.tabs.TabSheet;
import com.vaadin.flow.router.RouteParameters;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.component.tabsheet.JmixTabSheet;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.StudyGroup;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@UiTest(authenticator = StudyGroupDetailViewTest.TrainerAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class StudyGroupDetailViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    DataManager dataManager;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void groupCardUsesFiveTabsAndStudentLabels() {
        StudyGroup group = dataManager.load(StudyGroup.class)
                .query("select g from uic_StudyGroup g where g.name = :n")
                .parameter("n", DemoDataInitializer.DEMO_GROUP_NAME)
                .one();
        viewNavigators.detailView(UiTestUtils.getCurrentView(), StudyGroup.class)
                .editEntity(group)
                .withViewClass(StudyGroupDetailView.class)
                .withRouteParameters(new RouteParameters("id", group.getId().toString()))
                .navigate();
        StudyGroupDetailView view = UiTestUtils.getCurrentView();
        Component tabsComponent = find(view, "groupTabs");
        assertThat(tabsComponent).isNotNull();
        List<String> labels = tabLabels(tabsComponent);
        assertThat(labels).containsExactly("Информация", "Студенты", "Курсы", "Приглашения", "Прогресс");
        assertThat(view.membersGrid()).isNotNull();
        assertThat(view.coursesGrid()).isNotNull();
        assertThat(labels).doesNotContain("Ученики");
        assertThat(view.invitesContent()).isNotNull();
        assertThat(find(view.invitesContent(), "generateInviteButton")).isNotNull();
    }

    private static List<String> tabLabels(Component tabsComponent) {
        List<String> labels = new ArrayList<>();
        if (tabsComponent instanceof JmixTabSheet jmixTabs) {
            for (int i = 0; i < jmixTabs.getTabCount(); i++) {
                labels.add(jmixTabs.getTabAt(i).getLabel());
            }
            return labels;
        }
        if (tabsComponent instanceof TabSheet tabs) {
            for (int i = 0; i < tabs.getTabCount(); i++) {
                Tab tab = tabs.getTabAt(i);
                labels.add(tab.getLabel());
            }
        }
        return labels;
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
