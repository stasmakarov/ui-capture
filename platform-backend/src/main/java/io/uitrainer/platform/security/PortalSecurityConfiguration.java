package io.uitrainer.platform.security;

import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import io.jmix.authserver.service.mapper.DefaultOAuth2TokenUserMixin;
import io.jmix.authserver.service.mapper.JdbcOAuth2AuthorizationServiceObjectMapperCustomizer;
import io.jmix.core.JmixSecurityFilterChainOrder;
import io.jmix.security.util.JmixHttpSecurityUtils;
import io.uitrainer.platform.entity.User;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.oauth2.server.authorization.config.annotation.web.configuration.OAuth2AuthorizationServerConfiguration;
import org.springframework.security.oauth2.server.authorization.token.DelegatingOAuth2TokenGenerator;
import org.springframework.security.oauth2.server.authorization.token.JwtEncodingContext;
import org.springframework.security.oauth2.server.authorization.token.JwtGenerator;
import org.springframework.security.oauth2.server.authorization.token.OAuth2AccessTokenGenerator;
import org.springframework.security.oauth2.server.authorization.token.OAuth2TokenCustomizer;
import org.springframework.security.oauth2.server.authorization.token.OAuth2TokenGenerator;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.List;

/**
 * Resource Server для {@code /api/v1/**}: проверка Bearer JWT.
 * {@code GET .../files/**} пропускается без JWT — контроллер принимает либо JWT, либо HMAC query token.
 */
@Configuration
@EnableConfigurationProperties(PortalProperties.class)
public class PortalSecurityConfiguration {

    @Bean
    @ConditionalOnMissingBean
    JwtDecoder portalJwtDecoder(JWKSource<SecurityContext> jwkSource) {
        return OAuth2AuthorizationServerConfiguration.jwtDecoder(jwkSource);
    }

    @Bean
    @ConditionalOnMissingBean
    JwtEncoder portalJwtEncoder(JWKSource<SecurityContext> jwkSource) {
        return new NimbusJwtEncoder(jwkSource);
    }

    /** JDBC-хранилище токенов сериализует principal; User должен быть в allowlist Jackson. */
    @Bean
    JdbcOAuth2AuthorizationServiceObjectMapperCustomizer tokenObjectMapperCustomizer() {
        return objectMapper -> objectMapper.addMixIn(User.class, DefaultOAuth2TokenUserMixin.class);
    }

    @Bean
    OAuth2TokenGenerator<?> portalTokenGenerator(JwtEncoder jwtEncoder,
                                                 org.springframework.beans.factory.ObjectProvider<OAuth2TokenCustomizer<JwtEncodingContext>> jwtCustomizer) {
        JwtGenerator jwtGenerator = new JwtGenerator(jwtEncoder);
        jwtCustomizer.ifAvailable(jwtGenerator::setJwtCustomizer);
        return new DelegatingOAuth2TokenGenerator(
                jwtGenerator,
                new OAuth2AccessTokenGenerator(),
                new PublicClientRefreshTokenGenerator());
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(PortalProperties properties) {
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(properties.getCorsAllowedOrigins());
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "OPTIONS"));
        cors.setAllowedHeaders(List.of("*"));
        cors.setExposedHeaders(List.of("ETag", "X-Asset-Token", "X-Asset-Token-Exp", "X-Asset-User", "Location"));
        cors.setAllowCredentials(true);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/v1/**", cors);
        source.registerCorsConfiguration("/oauth2/**", cors);
        source.registerCorsConfiguration("/.well-known/**", cors);
        source.registerCorsConfiguration("/as-login", cors);
        return source;
    }

    /**
     * Публичный каталог {@code /free}: без JWT, только чтение.
     * Цепочка раньше портальной, чтобы {@code /api/v1/public/**} не требовал Bearer.
     */
    @Bean
    @Order(JmixSecurityFilterChainOrder.AUTHSERVER_RESOURCE_SERVER - 6)
    SecurityFilterChain publicApiFilterChain(HttpSecurity http) throws Exception {
        http.securityMatcher("/api/v1/public/**")
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/api/v1/public/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/public/**").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/public/register").permitAll()
                        .anyRequest().denyAll())
                .csrf(csrf -> csrf.disable())
                .cors(Customizer.withDefaults())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS));
        JmixHttpSecurityUtils.configureAnonymous(http);
        return http.build();
    }

    @Bean
    @Order(JmixSecurityFilterChainOrder.AUTHSERVER_RESOURCE_SERVER - 5)
    SecurityFilterChain portalApiFilterChain(HttpSecurity http,
                                             JwtDecoder portalJwtDecoder,
                                             JmixJwtAuthenticationConverter jwtAuthenticationConverter) throws Exception {
        http.securityMatcher("/api/v1/**")
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/api/v1/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/public/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/lesson-versions/*/files/**").permitAll()
                        .anyRequest().authenticated())
                .oauth2ResourceServer(oauth -> oauth.jwt(jwt -> jwt
                        .decoder(portalJwtDecoder)
                        .jwtAuthenticationConverter(jwtAuthenticationConverter)))
                .csrf(csrf -> csrf.disable())
                .cors(Customizer.withDefaults())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS));
        JmixHttpSecurityUtils.configureAnonymous(http);
        return http.build();
    }

    @Bean
    @Order(JmixSecurityFilterChainOrder.AUTHSERVER_AUTHORIZATION_SERVER - 5)
    SecurityFilterChain openIdDiscoveryFilterChain(HttpSecurity http) throws Exception {
        http.securityMatcher("/.well-known/**")
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll())
                .csrf(csrf -> csrf.disable())
                .cors(Customizer.withDefaults());
        return http.build();
    }
}
