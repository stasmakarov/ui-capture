package io.uitrainer.platform.api;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * OIDC discovery. Jmix authorization server публикует OAuth metadata,
 * а этот контроллер отдаёт стандартный {@code /.well-known/openid-configuration}.
 */
@RestController
public class OpenIdConfigurationController {

    @GetMapping(value = "/.well-known/openid-configuration", produces = MediaType.APPLICATION_JSON_VALUE)
    public Map<String, Object> openidConfiguration(HttpServletRequest request) {
        String issuer = issuer(request);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("issuer", issuer);
        out.put("authorization_endpoint", issuer + "/oauth2/authorize");
        out.put("token_endpoint", issuer + "/oauth2/token");
        out.put("jwks_uri", issuer + "/oauth2/jwks");
        out.put("response_types_supported", List.of("code"));
        out.put("grant_types_supported", List.of("authorization_code", "refresh_token"));
        out.put("code_challenge_methods_supported", List.of("S256"));
        out.put("token_endpoint_auth_methods_supported", List.of("none"));
        out.put("subject_types_supported", List.of("public"));
        out.put("id_token_signing_alg_values_supported", List.of("RS256"));
        out.put("scopes_supported", List.of("portal"));
        return out;
    }

    private static String issuer(HttpServletRequest request) {
        String proto = request.getHeader("X-Forwarded-Proto");
        String host = request.getHeader("X-Forwarded-Host");
        if (proto == null || proto.isBlank()) {
            proto = request.getScheme();
        }
        if (host == null || host.isBlank()) {
            host = request.getServerName() + (request.getServerPort() == 80 || request.getServerPort() == 443
                    ? "" : ":" + request.getServerPort());
        }
        return proto + "://" + host;
    }
}
