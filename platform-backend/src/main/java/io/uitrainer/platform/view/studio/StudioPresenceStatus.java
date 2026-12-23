package io.uitrainer.platform.view.studio;

import io.uitrainer.platform.service.PackageException;
import io.uitrainer.platform.service.StudioReleaseService;
import org.springframework.lang.Nullable;

/** Текст блока присутствия студии по ответу браузерной проверки. */
public final class StudioPresenceStatus {

    public static final String CHECKING = "Проверяем студию…";
    public static final String MISSING = "Не найдена на этом компьютере (или не запущена)";
    public static final String OTHER_OS = "Студия для Windows, на этом компьютере установить нельзя";
    public static final String NOTHING_TO_INSTALL = "Устанавливать пока нечего";

    private StudioPresenceStatus() {
    }

    public record View(String status, @Nullable String updateHint, boolean offerInstall) {
    }

    public static View fromProbe(@Nullable String result, @Nullable String latestVersion) {
        if ("os:other".equals(result)) {
            return new View(OTHER_OS, null, false);
        }
        if (result != null && result.startsWith("ok:")) {
            String version = result.substring(3).trim();
            if (version.isEmpty()) {
                return missing();
            }
            if (latestVersion != null && olderThan(version, latestVersion)) {
                return new View(
                        "Запущена версия " + version + " — доступно обновление до " + latestVersion,
                        null,
                        true);
            }
            return new View("Установлена, версия " + version, null, false);
        }
        if ("found".equals(result)) {
            if (latestVersion != null && !latestVersion.isBlank()) {
                return new View(
                        "Студия найдена на этом компьютере — доступно обновление до " + latestVersion,
                        "Версию этой сборки платформа прочитать не может, обновите студию.",
                        true);
            }
            return new View("Студия найдена на этом компьютере", null, false);
        }
        return missing();
    }

    private static View missing() {
        return new View(MISSING, null, true);
    }

    static boolean olderThan(String studioVersion, String latestVersion) {
        try {
            return StudioReleaseService.compareVersions(studioVersion, latestVersion) < 0;
        } catch (PackageException ignored) {
            return false;
        }
    }
}
