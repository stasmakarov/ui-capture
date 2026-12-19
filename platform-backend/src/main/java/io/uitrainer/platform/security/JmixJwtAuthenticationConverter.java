package io.uitrainer.platform.security;

import io.jmix.core.security.UserRepository;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.stereotype.Component;

/**
 * JWT {@code sub} → пользователь Jmix, чтобы {@code CurrentAuthentication} и {@code CurrentUserAccess}
 * видели ту же учётку, что и Vaadin-вход.
 */
@Component
public class JmixJwtAuthenticationConverter implements Converter<Jwt, AbstractAuthenticationToken> {

    private final UserRepository userRepository;

    public JmixJwtAuthenticationConverter(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    @Override
    public AbstractAuthenticationToken convert(Jwt jwt) {
        String username = jwt.getSubject();
        if (username == null || username.isBlank()) {
            throw new InvalidBearerTokenException("В токене нет субъекта");
        }
        try {
            UserDetails user = userRepository.loadUserByUsername(username);
            UsernamePasswordAuthenticationToken authentication =
                    new UsernamePasswordAuthenticationToken(user, jwt, user.getAuthorities());
            authentication.setDetails(jwt);
            return authentication;
        } catch (UsernameNotFoundException e) {
            throw new InvalidBearerTokenException("Пользователь токена не найден");
        }
    }
}
