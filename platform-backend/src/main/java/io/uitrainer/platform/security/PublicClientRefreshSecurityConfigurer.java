package io.uitrainer.platform.security;

import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.web.OAuth2ClientAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AuthenticationConverter;
import org.springframework.security.web.authentication.DelegatingAuthenticationConverter;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Configuration
public class PublicClientRefreshSecurityConfigurer {

    @Bean
    SmartInitializingSingleton publicClientRefreshChainCustomizer(Map<String, SecurityFilterChain> chains,
                                                                  RegisteredClientRepository clients) {
        return () -> {
            for (SecurityFilterChain chain : chains.values()) {
                for (var filter : chain.getFilters()) {
                    if (filter instanceof OAuth2ClientAuthenticationFilter clientFilter) {
                        addConverter(clientFilter);
                        addProvider(clientFilter, clients);
                    }
                }
            }
        };
    }

    private static void addConverter(OAuth2ClientAuthenticationFilter filter) {
        try {
            Field field = OAuth2ClientAuthenticationFilter.class.getDeclaredField("authenticationConverter");
            field.setAccessible(true);
            AuthenticationConverter current = (AuthenticationConverter) field.get(filter);
            List<AuthenticationConverter> converters = new ArrayList<>();
            converters.add(new PublicClientRefreshAuthenticationConverter());
            if (current instanceof DelegatingAuthenticationConverter delegating) {
                Field list = DelegatingAuthenticationConverter.class.getDeclaredField("delegates");
                list.setAccessible(true);
                @SuppressWarnings("unchecked")
                List<AuthenticationConverter> existing = (List<AuthenticationConverter>) list.get(delegating);
                converters.addAll(existing);
            } else if (current != null) {
                converters.add(current);
            }
            filter.setAuthenticationConverter(new DelegatingAuthenticationConverter(converters));
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Не удалось добавить конвертер refresh token публичного клиента", e);
        }
    }

    private static AuthenticationManager unwrap(AuthenticationManager manager) throws ReflectiveOperationException {
        AuthenticationManager current = manager;
        while (current != null && !(current instanceof ProviderManager)) {
            Field delegate = current.getClass().getDeclaredField("delegate");
            delegate.setAccessible(true);
            Object next = delegate.get(current);
            if (!(next instanceof AuthenticationManager authenticationManager) || authenticationManager == current) {
                break;
            }
            current = authenticationManager;
        }
        return current;
    }

    private static void addProvider(OAuth2ClientAuthenticationFilter filter, RegisteredClientRepository clients) {
        try {
            Field field = OAuth2ClientAuthenticationFilter.class.getDeclaredField("authenticationManager");
            field.setAccessible(true);
            AuthenticationManager manager = unwrap((AuthenticationManager) field.get(filter));
            if (manager instanceof ProviderManager providerManager) {
                providerManager.getProviders().add(0, new PublicClientRefreshAuthenticationProvider(clients));
            } else {
                throw new IllegalStateException("Не найден ProviderManager для client authentication: " + manager);
            }
        } catch (UnsupportedOperationException e) {
            throw new IllegalStateException("Список AuthenticationProvider недоступен для изменения", e);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Не удалось добавить провайдер refresh token публичного клиента", e);
        }
    }
}
