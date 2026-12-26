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
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * Кнопка «Записать в студии»: одноразовый тикет, ссылка {@code uitrainer://}
 * и запасной пинг локальной студии
 * на {@code http://127.0.0.1:44731}. Тикет привязан к курсу ({@code X-Course-Id} после обмена).
 */
@org.springframework.stereotype.Component
public class StudioLaunch {

    public static final String MODE_RECORD = "record";
    public static final String MODE_SCREENSHOTS = "screenshots";
    public static final String MODE_VIDEO = "video";
    private static final Set<String> MODES = Set.of(MODE_RECORD, MODE_SCREENSHOTS, MODE_VIDEO);

    /**
     * Сначала схема uitrainer://, затем ожидание фокуса, локальной студии или погашения тикета.
     * Сообщение «студия не найдена» только если за отведённое время ничего из этого не произошло.
     */
    static final String LAUNCH_JS = """
            const link = $0, server = $1, ticket = $2, course = $3, studio = $4, forceFallback = $5, mode = $6;
            return new Promise((resolve) => {
              let left = false;
              const markLeft = () => { left = true; };
              window.addEventListener('blur', markLeft);
              window.addEventListener('pagehide', markLeft);
              document.addEventListener('visibilitychange', () => { if (document.hidden) markLeft(); });
              let frame = null;
              if (!forceFallback) {
                frame = document.createElement('iframe');
                frame.style.display = 'none';
                frame.src = link;
                document.body.appendChild(frame);
              }
              const started = Date.now();
              const timeoutMs = forceFallback ? 8000 : 12000;
              const localAfterMs = forceFallback ? 0 : 1800;
              const cleanup = () => {
                window.removeEventListener('blur', markLeft);
                window.removeEventListener('pagehide', markLeft);
                if (frame) frame.remove();
              };
              const studioUp = async () => {
                const hosts = [];
                const addHost = (value) => {
                  if (value && hosts.indexOf(value) < 0) hosts.push(value);
                  if (value && value.indexOf('127.0.0.1') >= 0) {
                    const local = value.replace('127.0.0.1', 'localhost');
                    if (hosts.indexOf(local) < 0) hosts.push(local);
                  }
                };
                addHost(studio);
                try {
                  const parsed = new URL(studio);
                  if (parsed.port && parsed.port !== '44731') {
                    addHost(parsed.protocol + '//' + parsed.hostname + ':44731');
                  }
                } catch (e) {}
                const localFetch = async (url, mode) => {
                  const opts = { mode: mode, cache: 'no-store' };
                  try {
                    return await fetch(url, Object.assign({}, opts, { targetAddressSpace: 'loopback' }));
                  } catch (e) {
                    return await fetch(url, opts);
                  }
                };
                for (const host of hosts) {
                  try {
                    await localFetch(host + '/api/health', 'no-cors');
                    return host;
                  } catch (e) {}
                  try {
                    await localFetch(host + '/api/presence', 'cors');
                    return host;
                  } catch (e) {}
                }
                return null;
              };
              const ticketUsed = async () => {
                try {
                  const response = await fetch('/api/studio/launch-status?ticket=' + encodeURIComponent(ticket), { cache: 'no-store' });
                  if (!response.ok) return false;
                  const body = await response.json();
                  return !!body.used;
                } catch (e) {
                  return false;
                }
              };
              const openLocal = (host) => {
                const target = new URL(host);
                target.searchParams.set('server', server);
                target.searchParams.set('ticket', ticket);
                target.searchParams.set('course', course || '');
                target.searchParams.set('mode', mode || 'record');
                window.open(target.toString(), '_blank');
              };
              const desktopHandled = async () => {
                if (left && !forceFallback) return true;
                return await ticketUsed();
              };
              const tick = async () => {
                if (left && !forceFallback) { cleanup(); resolve('scheme'); return; }
                if (await ticketUsed()) { cleanup(); resolve('scheme'); return; }
                if (Date.now() - started >= localAfterMs) {
                  if (left && !forceFallback) { cleanup(); resolve('scheme'); return; }
                  const host = await studioUp();
                  if (await desktopHandled()) { cleanup(); resolve('scheme'); return; }
                  if (host) {
                    cleanup();
                    openLocal(host);
                    resolve('local');
                    return;
                  }
                }
                if (Date.now() - started >= timeoutMs) {
                  cleanup();
                  resolve(left && !forceFallback ? 'scheme' : 'none');
                  return;
                }
                setTimeout(tick, 400);
              };
              setTimeout(tick, forceFallback ? 50 : 300);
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
        return studioLink(server, ticket, courseId, MODE_RECORD);
    }

    public static String studioLink(String server, String ticket, String courseId, String mode) {
        return "uitrainer://new?course=" + enc(courseId)
                + "&server=" + enc(server)
                + "&ticket=" + enc(ticket)
                + "&mode=" + enc(normalizeMode(mode));
    }

    public static String normalizeMode(@Nullable String mode) {
        if (mode == null || mode.isBlank()) return MODE_RECORD;
        String value = mode.trim().toLowerCase(Locale.ROOT);
        return MODES.contains(value) ? value : MODE_RECORD;
    }

    public void launch(com.vaadin.flow.component.Component source, boolean forceFallback, @Nullable UUID courseId) {
        launch(source, forceFallback, courseId, MODE_RECORD);
    }

    public void launch(com.vaadin.flow.component.Component source, boolean forceFallback, @Nullable UUID courseId, @Nullable String mode) {
        String ticket = tokenService.issueTicket(courseId);
        String server = serverUrl();
        String course = courseId == null ? "" : courseId.toString();
        String createMode = normalizeMode(mode);
        String link = studioLink(server, ticket, course, createMode);
        String local = localStudioUrl();
        source.getUI().ifPresent(ui -> ui.getPage().executeJs(LAUNCH_JS, link, server, ticket, course, local, forceFallback, createMode)
                .then(String.class, result -> onLaunchResult(result, link, local, createMode)));
    }

    String localStudioUrl() {
        return studioLocalUrl.resolve();
    }

    private void onLaunchResult(String result, String link, String local, String mode) {
        if ("scheme".equals(result)) {
            Notification.show(successMessage(mode, true), 6000, Notification.Position.TOP_CENTER)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
        } else if ("local".equals(result)) {
            Notification.show(successMessage(mode, false), 6000, Notification.Position.TOP_CENTER)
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
                            + "<li>Установите и откройте студию, затем нажмите «Создать урок» ещё раз.</li>"
                            + "<li>Или выполните <code>npx uitrainer open-url \"…\"</code> со ссылкой ниже.</li></ol>"),
                    linkField);
            releases.current(StudioReleaseService.WIN).ifPresent(release -> dialog.add(StudioDownload.link(release)));
            dialog.setWidth("40em");
            dialog.getFooter().add(new Button("Закрыть", e -> dialog.close()));
            dialog.open();
        }
    }

    static String successMessage(String mode, boolean scheme) {
        String action = switch (normalizeMode(mode)) {
            case MODE_SCREENSHOTS -> "Соберите урок из скриншотов и нажмите «Опубликовать на сервер».";
            case MODE_VIDEO -> "Соберите урок из видео и нажмите «Опубликовать на сервер».";
            default -> "Запишите урок и нажмите «Опубликовать на сервер».";
        };
        if (scheme) {
            return "Студия открыта по ссылке uitrainer://. " + action;
        }
        return "Локальная студия получила задание и открыта в новой вкладке. " + action;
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
