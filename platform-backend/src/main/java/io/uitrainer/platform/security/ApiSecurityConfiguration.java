package io.uitrainer.platform.security;

import io.jmix.core.JmixSecurityFilterChainOrder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/**
 * REST для студии: без сессии и CSRF. Авторизация — токен студии в заголовке Bearer,
 * проверяется в контроллерах через StudioTokenService.
 * Пути {@code /api/v1/**} обслуживает отдельная цепочка портала с JWT.
 */
@Configuration
public class ApiSecurityConfiguration {

    @Bean
    @Order(JmixSecurityFilterChainOrder.FLOWUI - 10)
    SecurityFilterChain studioApiFilterChain(HttpSecurity http) throws Exception {
        http.securityMatcher(request -> {
                    String path = request.getRequestURI();
                    String context = request.getContextPath();
                    if (context != null && !context.isEmpty() && path.startsWith(context)) {
                        path = path.substring(context.length());
                    }
                    return path.startsWith("/api/") && !path.startsWith("/api/v1/");
                })
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll())
                .csrf(csrf -> csrf.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS));
        return http.build();
    }
}
