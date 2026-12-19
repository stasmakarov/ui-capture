package io.uitrainer.platform.security;

import org.springframework.lang.Nullable;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;

import java.util.Map;

/** Отдельный тип аутентификации, чтобы не пересекаться с PKCE PublicClientAuthenticationProvider. */
public class PublicClientRefreshAuthenticationToken extends AbstractAuthenticationToken {

    private final Object principal;
    private final RegisteredClient registeredClient;
    private final Map<String, Object> additionalParameters;

    public PublicClientRefreshAuthenticationToken(String clientId, Map<String, Object> additionalParameters) {
        super(null);
        this.principal = clientId;
        this.registeredClient = null;
        this.additionalParameters = additionalParameters;
        setAuthenticated(false);
    }

    public PublicClientRefreshAuthenticationToken(RegisteredClient registeredClient) {
        super(null);
        this.principal = registeredClient.getClientId();
        this.registeredClient = registeredClient;
        this.additionalParameters = Map.of();
        setAuthenticated(true);
    }

    @Override
    public Object getCredentials() {
        return "";
    }

    @Override
    public Object getPrincipal() {
        return principal;
    }

    @Nullable
    public RegisteredClient getRegisteredClient() {
        return registeredClient;
    }

    public Map<String, Object> getAdditionalParameters() {
        return additionalParameters;
    }
}
