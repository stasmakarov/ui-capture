package io.uitrainer.platform.view.home;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.checkbox.Checkbox;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.component.html.H3;
import com.vaadin.flow.component.html.Paragraph;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.tabs.Tab;
import com.vaadin.flow.component.tabs.TabSheet;
import com.vaadin.flow.component.textfield.EmailField;
import com.vaadin.flow.component.textfield.PasswordField;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.BeforeEnterObserver;
import com.vaadin.flow.router.QueryParameters;
import com.vaadin.flow.router.Route;
import com.vaadin.flow.router.RouteConfiguration;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.flowui.ViewNavigators;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudioToken;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.CourseAccessService;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.GroupProgressService;
import io.uitrainer.platform.service.StudioReleaseService;
import io.uitrainer.platform.service.StudioTokenService;
import io.uitrainer.platform.service.UserProfileService;
import io.uitrainer.platform.service.ValidationException;
import io.uitrainer.platform.view.group.StudyGroupListView;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import io.uitrainer.platform.view.studio.StudioLocalUrl;
import io.uitrainer.platform.view.studio.StudioPresence;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Кабинет преподавателя: профиль, курсы, группы и студия. */
@Route(value = "cabinet/trainer", layout = MainView.class)
@ViewController(id = PlatformViews.TRAINER_HOME)
public class TrainerHomeView extends StandardView implements BeforeEnterObserver {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private ViewNavigators viewNavigators;
    @Autowired
    private GroupProgressService groupProgress;
    @Autowired
    private CourseAccessService courseAccess;
    @Autowired
    private StudioReleaseService releases;
    @Autowired
    private StudioLocalUrl studioLocalUrl;
    @Autowired
    private UserProfileService profiles;
    @Autowired
    private StudioTokenService tokenService;
    @Autowired
    private CurrentUserAccess access;

    private TabSheet tabs;
    private Tab profileTab;
    private Tab coursesTab;
    private Tab groupsTab;
    private Tab studioTab;
    private boolean applyingTab;
    private String pendingTab = "profile";

    private final Grid<GroupProgressService.GroupSummary> groups = new Grid<>();
    private final Checkbox history = new Checkbox("История закрытых");
    private final Grid<Course> courses = new Grid<>(Course.class, false);
    private final Grid<StudioToken> tokens = new Grid<>(StudioToken.class, false);

    private TextField usernameField;
    private TextField firstNameField;
    private TextField lastNameField;
    private EmailField emailField;
    private TextField phoneField;
    private PasswordField currentPasswordField;
    private PasswordField newPasswordField;
    private PasswordField confirmPasswordField;
    private Map<UUID, String> courseRoles = Map.of();

    public TrainerHomeView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
        getContent().setSpacing(true);
    }

    @Override
    public String getPageTitle() {
        return "Кабинет преподавателя";
    }

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        pendingTab = event.getLocation().getQueryParameters().getSingleParameter("tab").orElse("profile");
        selectTab(pendingTab);
    }

    @io.jmix.flowui.view.Subscribe
    public void onInit(InitEvent event) {
        H2 title = new H2("Кабинет преподавателя");
        title.getStyle().set("margin", "0");
        Span lead = new Span("Профиль, курсы, группы и студия.");
        lead.getStyle().set("color", "var(--lumo-secondary-text-color)");

        tabs = new TabSheet();
        tabs.setId("trainerTabs");
        tabs.setWidthFull();
        profileTab = tabs.add("Профиль", profilePane());
        coursesTab = tabs.add("Мои курсы", coursesPane());
        groupsTab = tabs.add("Мои группы", groupsPane());
        studioTab = tabs.add("Студия", studioPane());
        profileTab.setId("tab-profile");
        coursesTab.setId("tab-courses");
        groupsTab.setId("tab-groups");
        studioTab.setId("tab-studio");
        tabs.addSelectedChangeListener(e -> {
            if (applyingTab) {
                return;
            }
            String key = keyOf(e.getSelectedTab());
            writeTab(key);
            refreshTab(key);
        });
        getContent().add(title, lead, tabs);
        getContent().expand(tabs);
        selectTab(pendingTab);
    }

    private void selectTab(String key) {
        if (tabs == null) {
            return;
        }
        applyingTab = true;
        try {
            tabs.setSelectedTab(tabOf(key));
        } finally {
            applyingTab = false;
        }
    }

    private Tab tabOf(String key) {
        return switch (key) {
            case "courses" -> coursesTab;
            case "groups" -> groupsTab;
            case "studio" -> studioTab;
            default -> profileTab;
        };
    }

    private String keyOf(Tab tab) {
        if (tab == coursesTab) {
            return "courses";
        }
        if (tab == groupsTab) {
            return "groups";
        }
        if (tab == studioTab) {
            return "studio";
        }
        return "profile";
    }

    private void writeTab(String key) {
        getUI().ifPresent(ui -> {
            String path = RouteConfiguration.forSessionScope().getUrl(TrainerHomeView.class);
            ui.getPage().getHistory().replaceState(null,
                    path + "?" + new QueryParameters(Map.of("tab", List.of(key))).getQueryString());
        });
    }

    private void refreshTab(String key) {
        switch (key) {
            case "courses" -> reloadCourses();
            case "groups" -> reloadGroups();
            case "studio" -> reloadTokens();
            default -> fillProfile();
        }
    }

    private VerticalLayout profilePane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setWidthFull();

        usernameField = new TextField("Логин");
        usernameField.setId("profileUsername");
        usernameField.setReadOnly(true);
        usernameField.setWidth("24em");
        firstNameField = new TextField("Имя");
        firstNameField.setId("profileFirstName");
        firstNameField.setWidth("24em");
        lastNameField = new TextField("Фамилия");
        lastNameField.setId("profileLastName");
        lastNameField.setWidth("24em");
        emailField = new EmailField("Email");
        emailField.setId("profileEmail");
        emailField.setReadOnly(true);
        emailField.setWidth("24em");
        phoneField = new TextField("Телефон");
        phoneField.setId("profilePhone");
        phoneField.setWidth("24em");
        phoneField.setMaxLength(UserProfileService.PHONE_MAX_LENGTH);

        Button save = new Button("Сохранить", e -> saveProfile());
        save.setId("saveProfile");
        save.addThemeVariants(ButtonVariant.LUMO_PRIMARY);

        H3 passwordTitle = new H3("Сменить пароль");
        passwordTitle.getStyle().set("margin", "1em 0 0");
        currentPasswordField = new PasswordField("Текущий пароль");
        currentPasswordField.setId("currentPassword");
        currentPasswordField.setWidth("24em");
        newPasswordField = new PasswordField("Новый пароль");
        newPasswordField.setId("newPassword");
        newPasswordField.setWidth("24em");
        confirmPasswordField = new PasswordField("Повторите новый пароль");
        confirmPasswordField.setId("confirmPassword");
        confirmPasswordField.setWidth("24em");
        Button changePassword = new Button("Сменить пароль", e -> changePassword());
        changePassword.setId("changePassword");

        box.add(usernameField, firstNameField, lastNameField, emailField, phoneField, save,
                passwordTitle, currentPasswordField, newPasswordField, confirmPasswordField, changePassword);
        fillProfile();
        return box;
    }

    private void fillProfile() {
        if (usernameField == null) {
            return;
        }
        User user = profiles.currentUser();
        String username = nullToEmpty(user.getUsername());
        String email = nullToEmpty(user.getEmail());
        boolean emailIsLogin = !email.isBlank() && username.equalsIgnoreCase(email);
        usernameField.setVisible(!emailIsLogin);
        usernameField.setValue(username);
        emailField.setLabel(emailIsLogin ? "Email (логин)" : "Email");
        firstNameField.setValue(nullToEmpty(user.getFirstName()));
        lastNameField.setValue(nullToEmpty(user.getLastName()));
        emailField.setValue(email);
        phoneField.setValue(nullToEmpty(user.getPhone()));
    }

    private void saveProfile() {
        try {
            profiles.updateProfile(firstNameField.getValue(), lastNameField.getValue(), phoneField.getValue());
            fillProfile();
            notifySuccess("Профиль сохранён");
        } catch (ValidationException | AccessException ex) {
            notifyError(ex.getMessage());
        }
    }

    private void changePassword() {
        try {
            profiles.changePassword(currentPasswordField.getValue(), newPasswordField.getValue(),
                    confirmPasswordField.getValue());
            currentPasswordField.clear();
            newPasswordField.clear();
            confirmPasswordField.clear();
            notifySuccess("Пароль изменён");
        } catch (ValidationException | AccessException ex) {
            notifyError(ex.getMessage());
        }
    }

    private VerticalLayout coursesPane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setSizeFull();

        Button createCourse = new Button("Создать курс", e -> viewNavigators.detailView(this, Course.class)
                .newEntity()
                .withBackwardNavigation(true)
                .navigate());
        createCourse.setId("createCourse");
        createCourse.addThemeVariants(ButtonVariant.LUMO_PRIMARY);

        courses.setId("trainerCourses");
        courses.setWidthFull();
        courses.setMinHeight("12em");
        courses.addColumn(Course::getTitle).setHeader("Курс").setFlexGrow(2);
        courses.addColumn(Course::getCode).setHeader("Код").setFlexGrow(1);
        courses.addColumn(c -> courseRoles.getOrDefault(c.getId(), "")).setHeader("Роль").setFlexGrow(1);
        courses.addItemClickListener(e -> viewNavigators.detailView(this, Course.class)
                .editEntity(e.getItem())
                .withBackwardNavigation(true)
                .navigate());
        reloadCourses();
        box.add(createCourse, courses);
        box.expand(courses);
        return box;
    }

    private void reloadCourses() {
        List<Course> courseItems = dataManager.load(Course.class)
                .query("select c from uic_Course c order by c.title")
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .list();
        courseRoles = courseAccess.roleLabels(courseItems);
        courses.setItems(courseItems);
        courses.getDataProvider().refreshAll();
    }

    private VerticalLayout groupsPane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setSizeFull();

        Button createGroup = new Button("Создать группу", e -> viewNavigators.detailView(this, StudyGroup.class)
                .newEntity()
                .withBackwardNavigation(true)
                .navigate());
        createGroup.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        createGroup.setId("createGroup");
        Button allGroups = new Button("Все группы", e -> viewNavigators.view(this, StudyGroupListView.class).navigate());
        allGroups.setId("allGroups");
        history.setId("showClosedGroups");
        history.addValueChangeListener(e -> reloadGroups());
        HorizontalLayout actions = new HorizontalLayout(createGroup, allGroups, history);
        actions.setAlignItems(FlexComponent.Alignment.CENTER);
        actions.getStyle().set("flex-wrap", "wrap");

        groups.setId("trainerGroups");
        groups.setWidthFull();
        groups.setMinHeight("12em");
        groups.addColumn(row -> row.group().getName()).setHeader("Группа").setFlexGrow(2);
        groups.addColumn(row -> row.group().getStatus() == null ? "" : statusLabel(row.group().getStatus())).setHeader("Статус").setFlexGrow(1);
        groups.addColumn(GroupProgressService.GroupSummary::members).setHeader("Ученики").setWidth("8em").setFlexGrow(0);
        groups.addColumn(GroupProgressService.GroupSummary::progressLabel).setHeader("Прогресс").setFlexGrow(1);
        groups.addItemClickListener(e -> viewNavigators.detailView(this, StudyGroup.class)
                .editEntity(e.getItem().group())
                .withBackwardNavigation(true)
                .navigate());
        reloadGroups();
        box.add(actions, groups);
        box.expand(groups);
        return box;
    }

    private void reloadGroups() {
        boolean includeClosed = Boolean.TRUE.equals(history.getValue());
        List<StudyGroup> list;
        if (includeClosed) {
            list = dataManager.load(StudyGroup.class)
                    .query("select g from uic_StudyGroup g order by g.name")
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE))
                    .list();
        } else {
            list = dataManager.load(StudyGroup.class)
                    .query("select g from uic_StudyGroup g where g.status <> :closed order by g.name")
                    .parameter("closed", GroupStatus.CLOSED.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE))
                    .list();
        }
        groups.setItems(groupProgress.summarize(list).values());
    }

    private VerticalLayout studioPane() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setWidthFull();
        box.add(studioBlock());
        box.add(tokensBlock());
        return box;
    }

    private VerticalLayout studioBlock() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        H3 heading = new H3("Студия");
        heading.getStyle().set("margin", "0");
        box.add(heading);
        var current = releases.current(StudioReleaseService.WIN);
        if (current.isEmpty()) {
            box.add(new Span("Студия ещё не загружена, обратитесь к администратору"));
        } else {
            box.add(new Span("Версия " + current.get().getVersionName()));
            box.add(new StudioPresence(current.get(), studioLocalUrl.resolve()));
        }
        return box;
    }

    private VerticalLayout tokensBlock() {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setWidthFull();
        H3 heading = new H3("Токены студии");
        heading.getStyle().set("margin", "0");
        heading.setId("studioTokensTitle");
        box.add(heading);
        box.add(new Paragraph("Личные токены связывают студию на вашем компьютере с платформой. "
                + "Отозвать можно только свой токен."));

        tokens.setId("studioTokens");
        tokens.setWidthFull();
        tokens.setMinHeight("10em");
        tokens.addColumn(StudioToken::getName).setHeader("Устройство/название").setFlexGrow(2);
        tokens.addColumn(t -> StatusBadges.date(t.getCreatedDate())).setHeader("Создан").setWidth("12em").setFlexGrow(0);
        tokens.addColumn(t -> StatusBadges.date(t.getLastUsedAt())).setHeader("Последнее использование").setWidth("14em").setFlexGrow(1);
        tokens.addColumn(t -> t.getExpiresAt() == null ? "бессрочно" : StatusBadges.date(t.getExpiresAt()))
                .setHeader("Истекает").setWidth("12em").setFlexGrow(0);
        tokens.addComponentColumn(token -> {
            Button revoke = new Button("Отозвать", e -> confirmRevoke(token));
            revoke.addThemeVariants(ButtonVariant.LUMO_ERROR, ButtonVariant.LUMO_SMALL);
            revoke.setId("revokeToken");
            return revoke;
        }).setFlexGrow(0).setWidth("9em");
        reloadTokens();
        box.add(tokens);
        return box;
    }

    private void confirmRevoke(StudioToken token) {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle("Отозвать токен");
        dialog.add(new Paragraph("Отозвать токен «" + token.getName() + "»? Студия с ним больше не сможет публиковать уроки."));
        Button cancel = new Button("Отмена", e -> dialog.close());
        Button confirm = new Button("Отозвать", e -> {
            try {
                tokenService.revoke(token.getId());
                dialog.close();
                notifySuccess("Токен отозван");
                reloadTokens();
            } catch (AccessException ex) {
                notifyError(ex.getMessage());
            }
        });
        confirm.setId("confirmRevokeToken");
        confirm.addThemeVariants(ButtonVariant.LUMO_ERROR, ButtonVariant.LUMO_PRIMARY);
        dialog.getFooter().add(cancel, confirm);
        dialog.open();
    }

    void reloadTokens() {
        tokenService.purgeInactiveForCurrentUser();
        tokens.setItems(dataManager.load(StudioToken.class)
                .query("select t from uic_StudioToken t where t.owner.username = :u order by t.createdDate desc")
                .parameter("u", access.username())
                .list());
    }

    List<StudioToken> visibleTokens() {
        return tokens.getListDataView().getItems().toList();
    }

    private static String statusLabel(GroupStatus status) {
        return switch (status) {
            case CREATED -> "Создана";
            case ACTIVE -> "Активна";
            case CLOSED -> "Закрыта";
        };
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    private static void notifySuccess(String text) {
        Notification.show(text, 4000, Notification.Position.TOP_CENTER)
                .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
    }

    private static void notifyError(String text) {
        String message = text == null || text.isBlank() ? "Не удалось выполнить действие" : text;
        Notification.show(message, 5000, Notification.Position.TOP_CENTER)
                .addThemeVariants(NotificationVariant.LUMO_ERROR);
    }
}
