package io.uitrainer.platform.view.user;

import com.vaadin.flow.router.Route;
import io.jmix.flowui.component.grid.DataGrid;
import io.jmix.flowui.view.*;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.view.GridCheckboxes;
import io.uitrainer.platform.view.main.MainView;

import java.util.Comparator;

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
        usersDataGrid.addColumn(User::getLastFirstName)
                .setHeader("Фамилия и имя")
                .setKey("lastFirstName")
                .setComparator(Comparator
                        .comparing((User u) -> nullable(u.getLastName()), String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(u -> nullable(u.getFirstName()), String.CASE_INSENSITIVE_ORDER))
                .setFlexGrow(1);

        var active = usersDataGrid.getColumnByKey("active");
        if (active != null) {
            usersDataGrid.removeColumn(active);
        }
        usersDataGrid.addComponentColumn(user -> GridCheckboxes.readOnly(user.getActive()))
                .setHeader("Активен")
                .setKey("activeCheckbox")
                .setAutoWidth(true)
                .setFlexGrow(0);

        usersDataGrid.setColumnOrder(
                usersDataGrid.getColumnByKey("username"),
                usersDataGrid.getColumnByKey("lastFirstName"),
                usersDataGrid.getColumnByKey("email"),
                usersDataGrid.getColumnByKey("activeCheckbox"));
    }

    private static String nullable(String value) {
        return value == null ? "" : value;
    }
}
