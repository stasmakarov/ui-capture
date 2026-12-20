package io.uitrainer.platform.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.ConcurrentHashMap;

/** Простой in-memory лимит саморегистраций по IP. */
@Component
public class RegistrationRateLimiter {

    public static final String REJECT_MESSAGE =
            "Слишком много попыток регистрации с этого адреса. Подождите несколько минут и попробуйте снова.";

    private final int maxAttempts;
    private final long windowMs;
    private final ConcurrentHashMap<String, Deque<Long>> hits = new ConcurrentHashMap<>();

    public RegistrationRateLimiter(
            @Value("${uitrainer.auth.register-max-per-window:10}") int maxAttempts,
            @Value("${uitrainer.auth.register-window:PT10M}") Duration window) {
        this.maxAttempts = Math.max(1, maxAttempts);
        this.windowMs = window == null ? Duration.ofMinutes(10).toMillis() : Math.max(1L, window.toMillis());
    }

    public void check(String ip) {
        String key = ip == null || ip.isBlank() ? "unknown" : ip.trim();
        long now = System.currentTimeMillis();
        Deque<Long> queue = hits.computeIfAbsent(key, ignored -> new ArrayDeque<>());
        synchronized (queue) {
            while (!queue.isEmpty() && now - queue.peekFirst() >= windowMs) {
                queue.removeFirst();
            }
            if (queue.size() >= maxAttempts) {
                throw new RateLimitException(REJECT_MESSAGE);
            }
            queue.addLast(now);
        }
    }

    public void reset() {
        hits.clear();
    }
}
