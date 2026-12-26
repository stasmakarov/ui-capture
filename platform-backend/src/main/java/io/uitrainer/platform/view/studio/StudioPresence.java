package io.uitrainer.platform.view.studio;

import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import io.uitrainer.platform.entity.StudioRelease;
import org.springframework.lang.Nullable;

/**
 * Блок кабинета: спрашивает локальную студию {@code GET /api/presence} из браузера.
 * Старые сборки без CORS определяются запасными запросами {@code /api/health}.
 */
public class StudioPresence extends VerticalLayout {

    static final String PROBE_JS = """
            return (async () => {
            const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
            const ua = navigator.userAgent || '';
            const win = /Win/i.test(p) || /Windows/i.test(ua);
            if (!win) return 'os:other';
            const studio = $0;
            const timeoutMs = 2500;
            const localFetch = async (url, mode) => {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), timeoutMs);
              const base = { cache: 'no-store', signal: ctrl.signal, mode: mode };
              try {
                try {
                  return await fetch(url, Object.assign({}, base, { targetAddressSpace: 'loopback' }));
                } catch (e) {
                  return await fetch(url, base);
                }
              } finally {
                clearTimeout(timer);
              }
            };
            const readVersion = async (response) => {
              if (!response || !response.ok) return null;
              try {
                const body = await response.json();
                if (body && body.studioVersion && (!body.app || body.app === 'uitrainer-studio' || body.ok === true)) {
                  return String(body.studioVersion);
                }
              } catch (e) {}
              return null;
            };
            const corsVersion = async (base, path) => {
              try { return await readVersion(await localFetch(base + path, 'cors')); }
              catch (e) { return null; }
            };
            const reachable = async (base, path) => {
              try { await localFetch(base + path, 'no-cors'); return true; }
              catch (e) { return false; }
            };
            const hosts = [];
            const addHost = (value) => {
              if (value && hosts.indexOf(value) < 0) hosts.push(value);
              if (value && value.indexOf('127.0.0.1') >= 0) {
                const local = value.replace('127.0.0.1', 'localhost');
                if (hosts.indexOf(local) < 0) hosts.push(local);
              } else if (value && value.indexOf('localhost') >= 0) {
                const ip = value.replace('localhost', '127.0.0.1');
                if (hosts.indexOf(ip) < 0) hosts.push(ip);
              }
            };
            addHost(studio);
            try {
              const parsed = new URL(studio);
              if (parsed.port && parsed.port !== '44731') {
                addHost(parsed.protocol + '//' + parsed.hostname + ':44731');
              }
            } catch (e) {}
            for (const host of hosts) {
              let version = await corsVersion(host, '/api/presence');
              if (!version) version = await corsVersion(host, '/api/health');
              if (version) return 'ok:' + version;
            }
            for (const host of hosts) {
              if (await reachable(host, '/api/presence')
                  || await reachable(host, '/api/health')
                  || await reachable(host, '/api/studio-info')) {
                return 'found';
              }
            }
            return 'missing';
            })();
            """;

    @Nullable
    private final StudioRelease release;
    private final Span status = new Span();

    public StudioPresence(@Nullable StudioRelease release, String localUrl) {
        this.release = release;
        setPadding(false);
        setSpacing(true);
        status.setId("studioPresenceStatus");
        add(status);
        if (release == null) {
            status.setText(StudioPresenceStatus.NOTHING_TO_INSTALL);
            return;
        }
        status.setText(StudioPresenceStatus.CHECKING);
        addAttachListener(event -> event.getUI().getPage().executeJs(PROBE_JS, localUrl)
                .then(String.class, this::applyResult));
    }

    private void applyResult(String result) {
        removeAll();
        add(status);
        String latest = release == null ? null : release.getVersionName();
        StudioPresenceStatus.View view = StudioPresenceStatus.fromProbe(result, latest);
        status.setText(view.status());
        if (view.updateHint() != null) {
            Span hint = new Span(view.updateHint());
            hint.getStyle().set("color", "var(--lumo-secondary-text-color)");
            hint.setId("studioPresenceUpdate");
            add(hint);
        } else if (result != null && result.startsWith("ok:") && latest != null
                && StudioPresenceStatus.olderThan(result.substring(3).trim(), latest)) {
            Span hint = new Span("Обновите студию, чтобы получить версию " + latest);
            hint.getStyle().set("color", "var(--lumo-secondary-text-color)");
            hint.setId("studioPresenceUpdate");
            add(hint);
        }
        if (view.offerInstall() && release != null) {
            add(StudioDownload.link(release, "Установить"));
        }
    }
}
