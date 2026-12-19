const SKIP_URL = /^(data:|blob:|https?:|\/\/|#|javascript:|mailto:|about:)/i;

export function looksLikeHtml(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith('<') || /<html[\s>]/i.test(trimmed) || /<!doctype html/i.test(trimmed);
}

export function isSkippableAssetUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value) return true;
  if (SKIP_URL.test(value)) return true;
  if (value.startsWith('/')) return true;
  return false;
}

export function dirnameOf(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/');
  const index = clean.lastIndexOf('/');
  return index === -1 ? '' : clean.slice(0, index);
}

export function resolveRelativePath(fromFile: string, relative: string): string {
  const decoded = decodeURIComponent((relative.split('#')[0] ?? relative).split('?')[0] ?? relative);
  const parts = [...dirnameOf(fromFile).split('/').filter(Boolean), ...decoded.replace(/\\/g, '/').split('/')];
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

export function rewriteHtmlAssetUrls(
  html: string,
  screenHtmlPath: string,
  resolveAssetUrl: (relativePath: string) => string,
): string {
  const rewriteOne = (raw: string): string => {
    if (isSkippableAssetUrl(raw)) return raw;
    const resolved = resolveRelativePath(screenHtmlPath || 'index.html', raw.trim());
    if (!resolved) return raw;
    return resolveAssetUrl(resolved);
  };

  let next = html.replace(
    /\b(src|href|poster|data-src)\s*=\s*(["'])([^"']*)\2/gi,
    (_full, attr: string, quote: string, value: string) => `${attr}=${quote}${rewriteOne(value)}${quote}`,
  );
  next = next.replace(/\bsrcset\s*=\s*(["'])([^"']*)\1/gi, (_full, quote: string, value: string) => {
    const rewritten = value.split(',').map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return trimmed;
      const bits = trimmed.split(/\s+/);
      const url = bits[0] ?? '';
      const descriptor = bits.slice(1).join(' ');
      const mapped = rewriteOne(url);
      return descriptor ? `${mapped} ${descriptor}` : mapped;
    }).join(', ');
    return `srcset=${quote}${rewritten}${quote}`;
  });
  next = next.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_full, quote: string, value: string) => {
    return `url(${quote}${rewriteOne(value)}${quote})`;
  });
  return next;
}

export function joinUrl(base: string, relativePath: string): string {
  if (/^(data:|blob:|https?:|\/\/)/i.test(relativePath)) return relativePath;
  const cleanBase = base.replace(/\/+$/, '');
  const cleanPath = relativePath.replace(/^\/+/, '');
  return `${cleanBase}/${cleanPath}`;
}
