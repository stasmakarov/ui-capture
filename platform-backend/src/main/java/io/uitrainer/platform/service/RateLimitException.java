package io.uitrainer.platform.service;

/** Слишком много запросов: 429 в REST. */
public class RateLimitException extends RuntimeException {
    public RateLimitException(String message) {
        super(message);
    }
}
