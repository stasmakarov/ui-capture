package io.uitrainer.platform.view.course;

import io.jmix.core.DataManager;
import io.jmix.flowui.component.combobox.EntityComboBox;
import io.jmix.flowui.kit.component.button.JmixButton;
import io.jmix.flowui.model.CollectionContainer;
import io.jmix.flowui.view.DialogMode;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewComponent;
import io.jmix.flowui.view.ViewController;
import io.jmix.flowui.view.ViewDescriptor;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.security.TrainerRole;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

@ViewController(id = PlatformViews.COURSE_TEACHER_PICKER)
@ViewDescriptor(path = "course-teacher-picker-view.xml")
@DialogMode(width = "32em")
public class CourseTeacherPickerView extends StandardView {

    @Autowired
    private DataManager dataManager;

    @ViewComponent
    private CollectionContainer<User> trainersDc;
    @ViewComponent
    private EntityComboBox<User> trainerField;
    @ViewComponent
    private JmixButton selectButton;
    @ViewComponent
    private JmixButton closeButton;

    private final Set<UUID> excluded = new HashSet<>();
    private User selected;

    public void setExcluded(Set<UUID> ids) {
        excluded.clear();
        if (ids != null) {
            excluded.addAll(ids);
        }
    }

    public User getSelected() {
        return selected;
    }

    @Subscribe
    public void onBeforeShow(BeforeShowEvent event) {
        List<User> trainers = dataManager.unconstrained().load(User.class)
                .query("select u from User u where u.username in "
                        + "(select r.username from sec_RoleAssignmentEntity r where r.roleCode = :c and r.roleType = 'resource') "
                        + "order by u.username")
                .parameter("c", TrainerRole.CODE)
                .fetchPlan(fp -> fp.add("username").add("firstName").add("lastName"))
                .list()
                .stream()
                .filter(user -> user.getId() != null && !excluded.contains(user.getId()))
                .toList();
        trainersDc.setItems(trainers);
        selectButton.addClickListener(e -> {
            selected = trainerField.getValue();
            if (selected != null) {
                close(io.jmix.flowui.view.StandardOutcome.SAVE);
            }
        });
        closeButton.addClickListener(e -> close(io.jmix.flowui.view.StandardOutcome.DISCARD));
    }
}
