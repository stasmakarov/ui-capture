package io.uitrainer.platform.view.home;

import com.vaadin.flow.component.Component;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.tabs.Tab;
import com.vaadin.flow.component.tabs.TabSheet;
import com.vaadin.flow.component.textfield.TextField;
import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.testassist.FlowuiTestAssistConfiguration;
import io.jmix.flowui.testassist.UiTest;
import io.jmix.flowui.testassist.UiTestAuthenticator;
import io.jmix.flowui.testassist.UiTestUtils;
import io.uitrainer.platform.UiTrainerPlatformApplication;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.StudioToken;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.StudioTokenService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@UiTest(authenticator = TrainerHomeViewTest.TrainerAuthenticator.class)
@SpringBootTest(classes = {UiTrainerPlatformApplication.class, FlowuiTestAssistConfiguration.class})
@ActiveProfiles("test")
class TrainerHomeViewTest {

    @Autowired
    ViewNavigators viewNavigators;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    StudioTokenService tokenService;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DataManager dataManager;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void cabinetHasFourTabsWithoutHeaderActionsOrLessonCounters() {
        TrainerHomeView view = openCabinet();
        TabSheet tabs = (TabSheet) find(view, "trainerTabs");
        assertThat(tabs).isNotNull();
        assertThat(tabs.getTabCount()).isEqualTo(4);
        assertThat(tabLabels(tabs)).containsExactly("Профиль", "Мои курсы", "Мои группы", "Студия");

        assertThat(find(view, "counter-draft")).isNull();
        assertThat(find(view, "counter-published")).isNull();
        assertThat(find(view, "counter-review")).isNull();
        assertThat(find(view, "counter-returned")).isNull();

        TextField username = (TextField) find(view, "profileUsername");
        assertThat(username).isNotNull();
        assertThat(username.isReadOnly()).isTrue();
        assertThat(username.getValue()).isEqualTo("trainer");
        assertThat(username.getLabel()).isEqualTo("Логин (email)");
        assertThat(find(view, "profileFirstName")).isInstanceOf(TextField.class);
        assertThat(find(view, "profileLastName")).isInstanceOf(TextField.class);
        assertThat(find(view, "profileEmail")).isNull();
        assertThat(find(view, "profilePhone")).isInstanceOf(TextField.class);
        assertThat(find(view, "saveProfile")).isNotNull();
        assertThat(find(view, "currentPassword")).isNull();
        assertThat(find(view, "newPassword")).isNull();
        assertThat(find(view, "confirmPassword")).isNull();
        Button changePassword = (Button) find(view, "changePassword");
        assertThat(changePassword).isNotNull();
        assertThat(changePassword.getText()).isEqualTo("Сменить пароль");
        assertThat(changePassword.isEnabled()).isTrue();
        assertThat(find(view, "changePasswordHint")).isNotNull();
        assertThat(find(view, "changePasswordHint").isVisible()).isFalse();
        assertThat(find(view, "timeZoneId")).isNull();
        assertThat(all(view, Checkbox.class).stream().map(Checkbox::getLabel).toList())
                .doesNotContain("Активен");

        tabs.setSelectedIndex(1);
        Button createCourse = (Button) find(view, "createCourse");
        assertThat(createCourse).isNotNull();
        assertThat(find(view, "trainerCourses")).isNotNull();

        tabs.setSelectedIndex(2);
        Button createGroup = (Button) find(view, "createGroup");
        assertThat(createGroup).isNotNull();
        assertThat(find(view, "trainerGroups")).isNotNull();
        assertThat(find(view, "allGroups")).isNotNull();
        assertThat(find(view, "showClosedGroups")).isNotNull();

        tabs.setSelectedIndex(3);
        assertThat(find(view, "studioTokens")).isNotNull();
        assertThat(find(view, "studioTokensTitle")).isNotNull();
    }

    @Test
    void studioTabShowsAndRevokesOnlyOwnTokens() {
        String ownName = "own-" + UUID.randomUUID().toString().substring(0, 8);
        String foreignName = "foreign-" + UUID.randomUUID().toString().substring(0, 8);
        StudioTokenService.IssuedToken own = auth.withUser("trainer", () -> tokenService.issueToken(ownName, null));
        StudioTokenService.IssuedToken foreign = auth.withUser("trainer2", () -> tokenService.issueToken(foreignName, null));

        TrainerHomeView view = openCabinet();
        TabSheet tabs = (TabSheet) find(view, "trainerTabs");
        tabs.setSelectedIndex(3);
        view.reloadTokens();

        @SuppressWarnings("unchecked")
        Grid<StudioToken> grid = (Grid<StudioToken>) find(view, "studioTokens");
        List<String> names = grid.getListDataView().getItems().map(StudioToken::getName).toList();
        assertThat(names).contains(ownName);
        assertThat(names).doesNotContain(foreignName);
        assertThat(view.visibleTokens()).extracting(StudioToken::getId).contains(own.token().getId());
        assertThat(view.visibleTokens()).extracting(StudioToken::getId).doesNotContain(foreign.token().getId());

        assertThatThrownBy(() -> auth.withUser("trainer", () -> {
            tokenService.revoke(foreign.token().getId());
            return null;
        }))
                .isInstanceOf(AccessException.class)
                .hasMessage("Отозвать можно только свой токен");
        assertThat(auth.withSystem(() -> dataManager.load(StudioToken.class).id(foreign.token().getId()).optional()))
                .isPresent();

        auth.withUser("trainer", () -> {
            tokenService.revoke(own.token().getId());
            return null;
        });
        view.reloadTokens();
        assertThat(view.visibleTokens()).extracting(StudioToken::getId).doesNotContain(own.token().getId());
        assertThat(auth.withSystem(() -> dataManager.load(StudioToken.class).id(own.token().getId()).optional()))
                .isEmpty();
    }

    private TrainerHomeView openCabinet() {
        viewNavigators.view(UiTestUtils.getCurrentView(), TrainerHomeView.class).navigate();
        return UiTestUtils.getCurrentView();
    }

    private static List<String> tabLabels(TabSheet tabs) {
        List<String> labels = new ArrayList<>();
        for (int i = 0; i < tabs.getTabCount(); i++) {
            Tab tab = tabs.getTabAt(i);
            labels.add(tab.getLabel());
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

    private static <T extends Component> List<T> all(Component root, Class<T> type) {
        List<T> found = new ArrayList<>();
        collect(root, type, found);
        return found;
    }

    private static <T extends Component> void collect(Component root, Class<T> type, List<T> found) {
        if (type.isInstance(root)) {
            found.add(type.cast(root));
        }
        root.getChildren().forEach(child -> collect(child, type, found));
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
