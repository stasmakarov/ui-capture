package io.uitrainer.platform.service;

import io.jmix.core.security.CurrentAuthentication;
import io.jmix.core.usersubstitution.CurrentUserSubstitution;
import io.uitrainer.platform.security.AdminRole;
import io.uitrainer.platform.security.DirectorRole;
import io.uitrainer.platform.security.ReviewerRole;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.security.TrainerRole;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.stereotype.Component;

/** Проверка ролей и имени: эффективный пользователь при замещении. */
@Component
public class CurrentUserAccess {

    private final CurrentAuthentication currentAuthentication;
    private final CurrentUserSubstitution substitution;

    public CurrentUserAccess(CurrentAuthentication currentAuthentication, CurrentUserSubstitution substitution) {
        this.currentAuthentication = currentAuthentication;
        this.substitution = substitution;
    }

    /** Замещаемый пользователь, если идёт замещение, иначе вошедший. */
    public String username() {
        return substitution.getEffectiveUser().getUsername();
    }

    /** Реально вошедший — для аудита и смены своего пароля. */
    public String authenticatedUsername() {
        return substitution.getAuthenticatedUser().getUsername();
    }

    /** Админ действует от имени другого пользователя. */
    public boolean isSubstituted() {
        String authenticated = authenticatedUsername();
        String effective = username();
        return authenticated != null && effective != null && !authenticated.equals(effective);
    }

    public boolean hasRole(String code) {
        for (GrantedAuthority authority : currentAuthentication.getAuthentication().getAuthorities()) {
            String name = authority.getAuthority();
            if (name == null) continue;
            if (name.equals(code) || name.equals("ROLE_" + code)) return true;
        }
        return false;
    }

    public boolean isAdmin() {
        return hasRole(AdminRole.CODE) || "system".equals(username());
    }

    public boolean isReviewer() {
        return hasRole(ReviewerRole.CODE);
    }

    public boolean isTrainer() {
        return hasRole(TrainerRole.CODE);
    }

    public boolean isDirector() {
        return hasRole(DirectorRole.CODE);
    }

    public boolean isStudent() {
        return hasRole(StudentRole.CODE);
    }
}
