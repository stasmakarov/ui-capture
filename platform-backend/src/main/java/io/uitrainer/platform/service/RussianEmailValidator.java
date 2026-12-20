package io.uitrainer.platform.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.IDN;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Проверка email при саморегистрации: российские зоны {@code .ru}, {@code .рф}, {@code .su}, {@code .рус}
 * и явно разрешённые домены вроде {@code vk.com}. Punycode и Unicode считаются одним доменом.
 */
@Component
public class RussianEmailValidator {

    public static final String REJECT_MESSAGE =
            "Для регистрации используйте email в российской доменной зоне (.ru, .рф, .su) или vk.com";

    private static final Pattern LOCAL = Pattern.compile("^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$");

    private final boolean russianOnly;
    private final List<String> allowedTlds;
    private final Set<String> allowedDomains;

    public RussianEmailValidator(
            @Value("${uitrainer.auth.russian-email-only:true}") boolean russianOnly,
            @Value("${uitrainer.auth.allowed-email-tlds:.ru,.su,.рф,.рус}") String tlds,
            @Value("${uitrainer.auth.allowed-email-domains:vk.com}") String domains) {
        this.russianOnly = russianOnly;
        this.allowedTlds = parseTlds(tlds);
        this.allowedDomains = parseDomains(domains);
    }

    public String normalize(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    public String requireAllowed(String email) {
        String normalized = normalize(email);
        if (!isValidSyntax(normalized)) {
            throw new ValidationException("Укажите корректный email");
        }
        if (russianOnly && !isAllowedDomain(normalized)) {
            throw new ValidationException(REJECT_MESSAGE);
        }
        return normalized;
    }

    public boolean isAllowed(String email) {
        try {
            requireAllowed(email);
            return true;
        } catch (ValidationException e) {
            return false;
        }
    }

    boolean isValidSyntax(String email) {
        if (email == null || email.isBlank()) {
            return false;
        }
        int at = email.indexOf('@');
        if (at <= 0 || at != email.lastIndexOf('@') || at == email.length() - 1) {
            return false;
        }
        String local = email.substring(0, at);
        String domain = email.substring(at + 1);
        if (local.length() > 64 || domain.length() > 253) {
            return false;
        }
        if (!LOCAL.matcher(local).matches() || local.startsWith(".") || local.endsWith(".") || local.contains("..")) {
            return false;
        }
        return isValidDomain(domain);
    }

    private boolean isAllowedDomain(String email) {
        String domain = email.substring(email.indexOf('@') + 1);
        String unicode = toUnicode(domain);
        String ascii = toAscii(domain);
        for (String allowed : allowedDomains) {
            if (unicode.equals(allowed) || ascii.equals(toAscii(allowed))) {
                return true;
            }
        }
        for (String tld : allowedTlds) {
            if (endsWithTld(unicode, tld) || endsWithTld(ascii, toAscii(tld))) {
                return true;
            }
        }
        return false;
    }

    private static boolean endsWithTld(String domain, String tld) {
        if (domain == null || tld == null || domain.isBlank() || tld.isBlank()) {
            return false;
        }
        String suffix = tld.startsWith(".") ? tld : "." + tld;
        return domain.equals(suffix.substring(1)) || domain.endsWith(suffix);
    }

    private static boolean isValidDomain(String domain) {
        String ascii;
        try {
            ascii = IDN.toASCII(domain, IDN.ALLOW_UNASSIGNED);
        } catch (IllegalArgumentException e) {
            return false;
        }
        if (ascii.isBlank() || ascii.startsWith(".") || ascii.endsWith(".") || ascii.contains("..")) {
            return false;
        }
        String[] labels = ascii.split("\\.");
        if (labels.length < 2) {
            return false;
        }
        for (String label : labels) {
            if (label.isEmpty() || label.length() > 63 || label.startsWith("-") || label.endsWith("-")) {
                return false;
            }
            for (int i = 0; i < label.length(); i++) {
                char c = label.charAt(i);
                if (!(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') && c != '-') {
                    return false;
                }
            }
        }
        return true;
    }

    private static String toUnicode(String domain) {
        try {
            return IDN.toUnicode(domain, IDN.ALLOW_UNASSIGNED).toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            return domain.toLowerCase(Locale.ROOT);
        }
    }

    private static String toAscii(String domain) {
        try {
            return IDN.toASCII(domain, IDN.ALLOW_UNASSIGNED).toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            return domain.toLowerCase(Locale.ROOT);
        }
    }

    private static List<String> parseTlds(String raw) {
        List<String> result = new ArrayList<>();
        if (raw == null) {
            return result;
        }
        for (String part : raw.split(",")) {
            String value = part.trim().toLowerCase(Locale.ROOT);
            if (value.isEmpty()) {
                continue;
            }
            if (!value.startsWith(".")) {
                value = "." + value;
            }
            String unicode = toUnicode(value.substring(1));
            result.add(unicode.isEmpty() ? value : "." + unicode);
        }
        return result;
    }

    private static Set<String> parseDomains(String raw) {
        Set<String> result = new LinkedHashSet<>();
        if (raw == null) {
            return result;
        }
        for (String part : raw.split(",")) {
            String value = part.trim().toLowerCase(Locale.ROOT);
            if (!value.isEmpty()) {
                result.add(toUnicode(value));
            }
        }
        return result;
    }
}
