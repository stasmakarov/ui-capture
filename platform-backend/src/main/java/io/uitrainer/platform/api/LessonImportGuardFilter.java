package io.uitrainer.platform.api;

import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.service.StudioTokenService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * {@code POST /api/lessons/import}: Bearer-токен проверяется до чтения тела.
 * Фильтр первый в цепочке, чтобы multipart и разбор формы не прочитали архив у анонимного клиента.
 * Слишком длинный {@code Content-Length} отклоняется с 413, не открывая поток.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class LessonImportGuardFilter extends OncePerRequestFilter {

    static final String AUTHENTICATED_USER = "uitrainer.import.username";
    /** Тот же текст, что отдаёт контроллер, если фильтра нет. */
    public static final String UNAUTHORIZED_MESSAGE =
            "Нужен действующий токен студии в заголовке Authorization: Bearer …";

    private final StudioTokenService tokenService;
    private final SystemAuthenticator systemAuthenticator;
    private final ImportUploadLimit uploadLimit;

    public LessonImportGuardFilter(StudioTokenService tokenService, SystemAuthenticator systemAuthenticator,
                                   ImportUploadLimit uploadLimit) {
        this.tokenService = tokenService;
        this.systemAuthenticator = systemAuthenticator;
        this.uploadLimit = uploadLimit;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !isLessonImport(request);
    }

    static boolean isLessonImport(HttpServletRequest request) {
        if (!"POST".equalsIgnoreCase(request.getMethod())) return false;
        String path = request.getRequestURI();
        int semicolon = path.indexOf(';');
        if (semicolon >= 0) path = path.substring(0, semicolon);
        if (path.length() > 1 && path.endsWith("/")) path = path.substring(0, path.length() - 1);
        String context = request.getContextPath();
        if (context != null && !context.isEmpty() && path.startsWith(context)) path = path.substring(context.length());
        return "/api/lessons/import".equals(path);
    }

    static @Nullable String bearer(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header == null || !header.regionMatches(true, 0, "Bearer ", 0, 7)) return null;
        return header.substring(7).trim();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Optional<String> username = systemAuthenticator.withSystem(() -> tokenService.authenticate(bearer(request)));
        if (username.isEmpty()) {
            ApiJson.write(response, HttpStatus.UNAUTHORIZED, UNAUTHORIZED_MESSAGE);
            return;
        }
        request.setAttribute(AUTHENTICATED_USER, username.get());
        long declared = request.getContentLengthLong();
        if (declared > uploadLimit.maxBytes()) {
            ApiJson.write(response, HttpStatus.PAYLOAD_TOO_LARGE, uploadLimit.tooLargeMessage());
            return;
        }
        HttpServletRequest limited = limitBody(request);
        try {
            chain.doFilter(limited, response);
        } catch (RuntimeException | ServletException | IOException ex) {
            if (!response.isCommitted() && UploadTooLargeException.isSizeExceeded(ex)) {
                ApiJson.write(response, HttpStatus.PAYLOAD_TOO_LARGE, uploadLimit.tooLargeMessage());
                return;
            }
            throw ex;
        }
    }

    private HttpServletRequest limitBody(HttpServletRequest request) {
        return new HttpServletRequestWrapper(request) {
            private ServletInputStream limited;

            @Override
            public ServletInputStream getInputStream() throws IOException {
                if (limited == null) limited = LimitedByteReader.limit(request.getInputStream(), uploadLimit.maxBytes());
                return limited;
            }

            @Override
            public BufferedReader getReader() throws IOException {
                return new BufferedReader(new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
            }
        };
    }
}
