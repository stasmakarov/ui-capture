package io.uitrainer.platform.view.student;

import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.BeforeEnterObserver;
import com.vaadin.flow.router.Route;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.Subscribe;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.CurrentUserAccess;
import io.uitrainer.platform.service.StudentDirectoryService;
import io.uitrainer.platform.service.UserProvisioning;
import io.uitrainer.platform.view.home.StudentList;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

/** Список студентов для преподавателя и администратора. */
@Route(value = "students", layout = MainView.class)
@ViewController(id = PlatformViews.STUDENT_LIST)
public class StudentListView extends StandardView implements BeforeEnterObserver {

    @Autowired
    private CurrentUserAccess access;
    @Autowired
    private UserProvisioning provisioning;
    @Autowired
    private StudentDirectoryService directory;

    private StudentList students;

    public StudentListView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
        getContent().setSpacing(true);
    }

    @Override
    public String getPageTitle() {
        return "Студенты";
    }

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        if (!access.isAdmin() && !access.isTrainer()) {
            event.forwardTo("");
        }
    }

    @Subscribe
    public void onInit(InitEvent event) {
        H2 title = new H2("Студенты");
        title.getStyle().set("margin", "0");
        students = new StudentList(provisioning, access, directory, this);
        students.reload();
        getContent().add(title, students);
        getContent().expand(students);
    }

    StudentList students() {
        return students;
    }
}
