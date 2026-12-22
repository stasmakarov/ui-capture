package io.uitrainer.platform.view.lesson;

import com.vaadin.flow.component.UI;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.icon.VaadinIcon;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.LessonPreviewService;
import io.uitrainer.platform.service.ValidationException;
import io.uitrainer.platform.view.main.MainView;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Кнопка «Превью»: токен и открытие `${UITRAINER_PORTAL_URL}/preview/{token}` в новой вкладке. */
public final class LessonPortalPreview {

    public static final String MISSING_PORTAL_URL =
            "Адрес портала ученика не задан. Укажите UITRAINER_PORTAL_URL, чтобы открыть превью.";

    private LessonPortalPreview() {
    }

    public static Button button(LessonPreviewService preview, String portalUrl, Lesson lesson) {
        return button(preview, portalUrl, lesson, lesson == null ? null : lesson.getCurrentVersion());
    }

    public static Button button(LessonPreviewService preview, String portalUrl, Lesson lesson, LessonVersion version) {
        Button button = new Button("Превью", VaadinIcon.EYE.create(), e -> open(preview, portalUrl, lesson, version));
        button.setId("lessonPreview");
        button.setEnabled(lesson != null && version != null && version.getId() != null);
        return button;
    }

    public static Button smallButton(LessonPreviewService preview, String portalUrl, Lesson lesson, LessonVersion version) {
        Button button = button(preview, portalUrl, lesson, version);
        button.addThemeVariants(ButtonVariant.LUMO_SMALL);
        if (version != null && version.getVersionNo() != null) {
            button.setId("preview-v" + version.getVersionNo());
        }
        return button;
    }

    public static void open(LessonPreviewService preview, String portalUrl, Lesson lesson, LessonVersion version) {
        String portal = MainView.normalizedUrl(portalUrl);
        if (portal == null) {
            Notification.show(MISSING_PORTAL_URL, 5000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_CONTRAST);
            return;
        }
        if (lesson == null || lesson.getId() == null) {
            Notification.show("Выберите урок для превью", 4000, Notification.Position.MIDDLE);
            return;
        }
        UUID versionId = version == null ? null : version.getId();
        if (versionId == null && lesson.getCurrentVersion() != null) {
            versionId = lesson.getCurrentVersion().getId();
        }
        if (versionId == null) {
            Notification.show("У урока ещё нет версии для превью", 4000, Notification.Position.MIDDLE);
            return;
        }
        try {
            LessonPreviewService.IssuedPreview issued = preview.issue(lesson.getId(), versionId);
            String url = portal + "/preview/" + URLEncoder.encode(issued.token(), StandardCharsets.UTF_8);
            UI ui = UI.getCurrent();
            if (ui != null) {
                ui.getPage().open(url, "_blank");
            }
        } catch (AccessException | ValidationException e) {
            Notification.show(e.getMessage(), 5000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
        }
    }
}
