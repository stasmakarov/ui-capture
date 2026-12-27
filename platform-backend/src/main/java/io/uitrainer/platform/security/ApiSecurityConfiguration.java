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
 * Публичный каталог {@code /api/v1/public/**} открыт без входа (GET и POST {@code /register}).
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
                    if (path.startsWith("/api/preview/")) {
                        return false;
                    }
                    if (path.startsWith("/api/portal/") || path.startsWith("/api/public/")) {
                        return false;
                    }
                    if (path.startsWith("/api/v1/public/")) {
                        return true;
                    }
                    return path.startsWith("/api/") && !path.startsWith("/api/v1/");
                })
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/v1/public/**", "/api/public/**").permitAll()
                        .requestMatchers(org.springframework.http.HttpMethod.OPTIONS, "/api/v1/public/**", "/api/public/**").permitAll()
                        .requestMatchers(org.springframework.http.HttpMethod.POST, "/api/v1/public/register").permitAll()
                        .requestMatchers("/api/v1/public/**", "/api/public/**").denyAll()
                        .anyRequest().permitAll())
                .cors(org.springframework.security.config.Customizer.withDefaults())
                .csrf(csrf -> csrf.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS));
        return http.build();
    }
}
