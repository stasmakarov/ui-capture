package io.uitrainer.platform.view.studio;

import com.vaadin.flow.component.Html;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.html.Paragraph;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.server.VaadinServletRequest;
import io.uitrainer.platform.service.StudioReleaseService;
import io.uitrainer.platform.service.StudioTokenService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.lang.Nullable;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * Кнопка «Записать в студии»: одноразовый тикет, ссылка {@code uitrainer://}
 * и запасной пинг локальной студии
 * на {@code http://127.0.0.1:44731}. Тикет привязан к курсу ({@code X-Course-Id} после обмена).
 */
@org.springframework.stereotype.Component
public class StudioLaunch {

    /**
     * Сначала схема uitrainer://, затем (если окно не потеряло фокус) пинг локальной студии.
     * Задание передаётся в адресе страницы студии: чужая страница не может вызвать изменяющий API,
     * у студии свой секрет на этот запуск. Возвращает scheme | local | none.
     */
    static final String LAUNCH_JS = """
            const link = $0, server = $1, ticket = $2, course = $3, studio = $4, forceFallback = $5;
            return new Promise((resolve) => {
              let left = false;
              const onBlur = () => { left = true; };
              window.addEventListener('blur', onBlur);
              let frame = null;
              if (!forceFallback) {
                frame = document.createElement('iframe');
                frame.style.display = 'none';
                frame.src = link;
                document.body.appendChild(frame);
              }
              setTimeout(async () => {
                window.removeEventListener('blur', onBlur);
                if (frame) frame.remove();
                if (left && !forceFallback) { resolve('scheme'); return; }
                try {
                  await fetch(studio + '/api/health', { mode: 'no-cors', cache: 'no-store' });
                  const target = new URL(studio);
                  target.searchParams.set('server', server);
                  target.searchParams.set('ticket', ticket);
                  target.searchParams.set('course', course || '');
                  window.open(target.toString(), '_blank');
                  resolve('local');
                } catch (e) {
                  resolve('none');
                }
              }, forceFallback ? 50 : 1500);
            });
            """;

    private final StudioTokenService tokenService;
    private final StudioReleaseService releases;
    private final StudioLocalUrl studioLocalUrl;
    private final String publicUrl;

    public StudioLaunch(StudioTokenService tokenService,
                        StudioReleaseService releases,
                        StudioLocalUrl studioLocalUrl,
                        @Value("${uitrainer.public-url:}") String publicUrl) {
        this.tokenService = tokenService;
        this.releases = releases;
        this.studioLocalUrl = studioLocalUrl;
        this.publicUrl = publicUrl;
    }

    public static String studioLink(String server, String ticket, String courseId) {
        return "uitrainer://new?course=" + enc(courseId) + "&server=" + enc(server) + "&ticket=" + enc(ticket);
    }

    public void launch(com.vaadin.flow.component.Component source, boolean forceFallback, @Nullable UUID courseId) {
        String ticket = tokenService.issueTicket(courseId);
        String server = serverUrl();
        String course = courseId == null ? "" : courseId.toString();
        String link = studioLink(server, ticket, course);
        String local = localStudioUrl();
        source.getUI().ifPresent(ui -> ui.getPage().executeJs(LAUNCH_JS, link, server, ticket, course, local, forceFallback)
                .then(String.class, result -> onLaunchResult(result, link, local)));
    }

    String localStudioUrl() {
        return studioLocalUrl.resolve();
    }

    private void onLaunchResult(String result, String link, String local) {
        if ("scheme".equals(result)) {
            Notification.show("Студия открыта по ссылке uitrainer://. Запишите урок и нажмите «Опубликовать на сервер».", 6000, Notification.Position.TOP_CENTER)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
        } else if ("local".equals(result)) {
            Notification.show("Локальная студия получила задание и открыта в новой вкладке.", 6000, Notification.Position.TOP_CENTER)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
        } else {
            Dialog dialog = new Dialog();
            dialog.setHeaderTitle("Студия не найдена");
            TextField linkField = new TextField("Ссылка для студии (действует 5 минут)");
            linkField.setValue(link);
            linkField.setReadOnly(true);
            linkField.setWidthFull();
            String host = local.replace("http://", "");
            dialog.add(new Paragraph("Не удалось открыть uitrainer:// и не отвечает локальная студия на " + host + "."),
                    new Html("<ol><li>Скачайте студию для Windows кнопкой ниже или для разработки: <code>npx uitrainer studio</code>.</li>"
                            + "<li>Установите и откройте студию, затем нажмите «Записать в студии» ещё раз.</li>"
                            + "<li>Или выполните <code>npx uitrainer open-url \"…\"</code> со ссылкой ниже.</li></ol>"),
                    linkField);
            releases.current(StudioReleaseService.WIN).ifPresent(release -> dialog.add(StudioDownload.link(release)));
            dialog.setWidth("40em");
            dialog.getFooter().add(new Button("Закрыть", e -> dialog.close()));
            dialog.open();
        }
    }

    private String serverUrl() {
        if (publicUrl != null && !publicUrl.isBlank()) return publicUrl.replaceAll("/+$", "");
        HttpServletRequest request = VaadinServletRequest.getCurrent().getHttpServletRequest();
        int port = request.getServerPort();
        boolean defaultPort = (port == 80 && "http".equals(request.getScheme())) || (port == 443 && "https".equals(request.getScheme()));
        return request.getScheme() + "://" + request.getServerName() + (defaultPort ? "" : ":" + port) + request.getContextPath();
    }

    private static String enc(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
