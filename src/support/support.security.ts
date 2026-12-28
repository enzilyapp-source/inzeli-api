import { createHash, timingSafeEqual } from 'node:crypto';

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function matchesSecret(actual: string, expected: string): boolean {
  return (
    !!expected &&
    timingSafeEqual(Buffer.from(digest(actual)), Buffer.from(digest(expected)))
  );
}

// Best-effort redaction, not a guarantee of detecting every secret or personal
// detail. The UI also warns visitors, and access must be explicitly scoped.
export function redactSupportText(value: string): string {
  return value
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
      '[redacted]',
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
      '[redacted]',
    )
    .replace(/\b(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(
      /((?:password|otp|token|secret|كلمة المرور|رمز التحقق)\s*[:=]\s*)\S+/gi,
      '$1[redacted]',
    )
    .replace(
      /[+\d\u0660-\u0669\u06f0-\u06f9][\d\u0660-\u0669\u06f0-\u06f9 ()-]{3,}[\d\u0660-\u0669\u06f0-\u06f9]/g,
      '[number hidden]',
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email hidden]');
}
