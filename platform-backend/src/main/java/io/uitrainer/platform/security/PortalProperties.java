package io.uitrainer.platform.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

@ConfigurationProperties(prefix = "uitrainer.portal")
public class PortalProperties {

    private List<String> redirectUris = new ArrayList<>(List.of(
            "http://localhost:5174/callback",
            "http://127.0.0.1:5174/callback"));
    private List<String> corsAllowedOrigins = new ArrayList<>(List.of(
            "http://localhost:5174",
            "http://127.0.0.1:5174"));
    private String assetSignatureSecret = "";
    private Duration assetSignatureTtl = Duration.ofMinutes(15);

    public List<String> getRedirectUris() {
        return redirectUris;
    }

    public void setRedirectUris(List<String> redirectUris) {
        this.redirectUris = redirectUris;
    }

    public List<String> getCorsAllowedOrigins() {
        return corsAllowedOrigins;
    }

    public void setCorsAllowedOrigins(List<String> corsAllowedOrigins) {
        this.corsAllowedOrigins = corsAllowedOrigins;
    }

    public String getAssetSignatureSecret() {
        return assetSignatureSecret;
    }

    public void setAssetSignatureSecret(String assetSignatureSecret) {
        this.assetSignatureSecret = assetSignatureSecret;
    }

    public Duration getAssetSignatureTtl() {
        return assetSignatureTtl;
    }

    public void setAssetSignatureTtl(Duration assetSignatureTtl) {
        this.assetSignatureTtl = assetSignatureTtl;
    }
}
