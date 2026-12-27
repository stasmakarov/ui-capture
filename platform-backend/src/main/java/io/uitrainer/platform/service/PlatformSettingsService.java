package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.PlatformSettings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Чтение и запись единственной строки настроек платформы.
 * Если строки ещё нет (старая база до миграции), создаёт её с безопасными значениями по умолчанию.
 */
@Service
public class PlatformSettingsService {

    private final DataManager dataManager;
    private final CurrentUserAccess access;

    public PlatformSettingsService(DataManager dataManager, CurrentUserAccess access) {
        this.dataManager = dataManager;
        this.access = access;
    }

    public boolean requireFourEyesReview() {
        return Boolean.TRUE.equals(loadOrCreate().getRequireFourEyesReview());
    }

    public PlatformSettings loadOrCreate() {
        return dataManager.unconstrained().load(PlatformSettings.class)
                .id(PlatformSettings.SINGLETON_ID)
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElseGet(this::createDefault);
    }

    @Transactional
    public PlatformSettings save(PlatformSettings settings) {
        if (!access.isAdmin() && !"system".equals(access.username())) {
            throw new AccessException("Изменять настройки платформы может только администратор");
        }
        PlatformSettings stored = loadOrCreate();
        stored.setRequireFourEyesReview(settings.getRequireFourEyesReview());
        return dataManager.unconstrained().save(stored);
    }

    @Transactional
    public PlatformSettings setRequireFourEyesReview(boolean required) {
        PlatformSettings stored = loadOrCreate();
        stored.setRequireFourEyesReview(required);
        return dataManager.unconstrained().save(stored);
    }

    private PlatformSettings createDefault() {
        PlatformSettings created = dataManager.create(PlatformSettings.class);
        created.setId(PlatformSettings.SINGLETON_ID);
        created.setRequireFourEyesReview(false);
        return dataManager.unconstrained().save(created);
    }
}
