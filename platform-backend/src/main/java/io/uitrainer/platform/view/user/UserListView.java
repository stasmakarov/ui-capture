package io.uitrainer.platform.view.user;

import com.vaadin.flow.router.Route;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.view.*;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.view.GridCheckboxes;
import io.uitrainer.platform.view.main.MainView;

@PrimaryListView(User.class)
@Route(value = "users", layout = MainView.class)
@ViewController(id = PlatformViews.USER_LIST)
@ViewDescriptor(path = "user-list-view.xml")
@LookupComponent("usersDataGrid")
@DialogMode(width = "64em")
public class UserListView extends StandardListView<User> {

    @ViewComponent
    private DataGrid<User> usersDataGrid;

    @Subscribe
    public void onInit(InitEvent event) {
        var active = usersDataGrid.getColumnByKey("active");
        if (active != null) {
            usersDataGrid.removeColumn(active);
        }
        usersDataGrid.addComponentColumn(user -> GridCheckboxes.readOnly(user.getActive()))
                .setHeader("Активен")
                .setKey("activeCheckbox")
                .setAutoWidth(true)
                .setFlexGrow(0);
    }
}
