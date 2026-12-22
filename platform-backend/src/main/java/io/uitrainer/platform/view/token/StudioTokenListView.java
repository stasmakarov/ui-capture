package io.uitrainer.platform.view.token;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.router.Route;
import io.jmix.core.DataManager;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.StudioToken;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.StudioTokenService;
import io.uitrainer.platform.view.lesson.StatusBadges;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

/** Токены студии: просмотр и отзыв; администратор видит токены всех пользователей. */
@Route(value = "studio-tokens", layout = MainView.class)
@ViewController(id = PlatformViews.STUDIO_TOKENS)
public class StudioTokenListView extends StandardView {

    @Autowired
    private DataManager dataManager;
    @Autowired
    private StudioTokenService tokenService;
    @Autowired
    private CurrentUserAccess access;

    private final Grid<StudioToken> grid = new Grid<>(StudioToken.class, false);

    public StudioTokenListView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
    }

    @Override
    public String getPageTitle() {
        return "Токены студии";
    }

    @io.jmix.flowui.view.Subscribe
    public void onInit(InitEvent event) {
        boolean admin = access.isAdmin();
        if (admin) {
            grid.addColumn(t -> StudioTokenService.personName(t.getOwner())).setHeader("Владелец").setFlexGrow(1);
        }
        grid.addColumn(StudioToken::getName).setHeader("Название").setFlexGrow(2);
        grid.addColumn(t -> t.getPrefix() + "…").setHeader("Начало токена").setFlexGrow(1);
        grid.addColumn(t -> StatusBadges.date(t.getCreatedDate())).setHeader("Выпущен").setFlexGrow(1);
        grid.addColumn(t -> t.getExpiresAt() == null ? "бессрочно" : StatusBadges.date(t.getExpiresAt())).setHeader("Действует до").setFlexGrow(1);
        grid.addColumn(t -> StatusBadges.date(t.getLastUsedAt())).setHeader("Последнее использование").setFlexGrow(1);
        grid.addComponentColumn(t -> {
            Button revoke = new Button("Отозвать", e -> {
                tokenService.revoke(t.getId());
                Notification.show("Токен отозван: студия с ним больше не сможет публиковать уроки");
                reload();
            });
            revoke.addThemeVariants(ButtonVariant.LUMO_ERROR, ButtonVariant.LUMO_SMALL);
            return revoke;
        }).setFlexGrow(0).setWidth("9em");
        grid.setSizeFull();
        grid.setId("tokensGrid");

        getContent().add(grid);
        reload();
    }

    private void reload() {
        if (access.isAdmin()) {
            tokenService.purgeInactiveAll();
            grid.setItems(dataManager.unconstrained().load(StudioToken.class)
                    .query("select t from uic_StudioToken t order by t.createdDate desc")
                    .fetchPlan(fp -> fp.addFetchPlan("_base").add("owner", "_base"))
                    .list());
        } else {
            tokenService.purgeInactiveForCurrentUser();
            grid.setItems(dataManager.load(StudioToken.class)
                    .query("select t from uic_StudioToken t where t.owner.username = :u order by t.createdDate desc")
                    .parameter("u", access.username()).list());
        }
    }
}