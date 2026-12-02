import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  createPublicKey,
  verify,
  createHash,
  randomBytes,
  sign,
  createCipheriv,
  createDecipheriv,
} from 'crypto';
export type SocialProvider = 'google' | 'apple';
export type SocialClaims = {
  sub: string;
  email: string;
  name?: string;
  nonce?: string;
  aud: string | string[];
  iss: string;
  exp: number;
};
export const nonceHash = (s: string) =>
  createHash('sha256').update(s).digest('hex');
const cache = new Map<string, { until: number; keys: any[] }>();
const ids = (name: string) =>
  (process.env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
export function socialEnabled(provider: SocialProvider) {
  return (
    process.env.SOCIAL_AUTH_ENABLED === 'true' &&
    (provider === 'google'
      ? ids('GOOGLE_CLIENT_IDS').length > 0
      : ids('APPLE_CLIENT_IDS').length > 0 &&
        !!process.env.APPLE_TEAM_ID &&
        !!process.env.APPLE_KEY_ID &&
        !!process.env.APPLE_PRIVATE_KEY &&
        !!process.env.AUTH_IDENTITY_ENCRYPTION_KEY)
  );
}
export function protectRefresh(value: string) {
  const key = Buffer.from(
    process.env.AUTH_IDENTITY_ENCRYPTION_KEY ?? '',
    'base64',
  );
  if (key.length !== 32) throw new BadRequestException('SOCIAL_CONFIG_MISSING');
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key, iv),
    data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((b) => b.toString('base64url'))
    .join('.');
}
function unprotect(value: string) {
  const [iv, tag, data] = value
    .split('.')
    .map((s) => Buffer.from(s, 'base64url'));
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(process.env.AUTH_IDENTITY_ENCRYPTION_KEY ?? '', 'base64'),
    iv,
  );
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    'utf8',
  );
}
export function appleClientSecret(clientId: string) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned =
    encode({ alg: 'ES256', kid: process.env.APPLE_KEY_ID }) +
    '.' +
    encode({
      iss: process.env.APPLE_TEAM_ID,
      iat: now,
      exp: now + 300,
      aud: 'https://appleid.apple.com',
      sub: clientId,
    });
  return (
    unsigned +
    '.' +
    sign('sha256', Buffer.from(unsigned), {
      key: (process.env.APPLE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
      dsaEncoding: 'ieee-p1363',
    }).toString('base64url')
  );
}
async function applePost(
  path: string,
  clientId: string,
  values: Record<string, string>,
) {
  const response = await fetch('https://appleid.apple.com/auth/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: appleClientSecret(clientId),
      ...values,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new BadRequestException('APPLE_AUTH_UNAVAILABLE');
  return response;
}
export async function revokeAppleToken(clientId: string, encrypted: string) {
  await applePost('revoke', clientId, {
    token: unprotect(encrypted),
    token_type_hint: 'refresh_token',
  });
}
export async function exchangeAppleCode(clientId: string, code: string) {
  const res = await applePost('token', clientId, {
    code,
    grant_type: 'authorization_code',
    ...(clientId === process.env.APPLE_SERVICE_ID &&
    process.env.APPLE_REDIRECT_URI
      ? { redirect_uri: process.env.APPLE_REDIRECT_URI }
      : {}),
  });
  const data = (await res.json()) as any;
  if (
    typeof data.refresh_token !== 'string' ||
    typeof data.id_token !== 'string'
  )
    throw new BadRequestException('APPLE_AUTH_UNAVAILABLE');
  return {
    encrypted: protectRefresh(data.refresh_token),
    idToken: data.id_token as string,
  };
}
/** Only fixed provider JWKS URLs are used; token-controlled jku/x5u are never fetched. */
export async function verifySocialToken(
  provider: SocialProvider,
  token: string,
  expectedNonce?: string,
): Promise<SocialClaims> {
  if (!socialEnabled(provider))
    throw new BadRequestException('SOCIAL_CONFIG_MISSING');
  try {
    if (token.length > 16000) throw new Error();
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error();
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString()),
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (
      header.alg !== 'RS256' ||
      header.crit !== undefined ||
      header.b64 === false ||
      typeof header.kid !== 'string' ||
      header.kid.length > 256
    )
      throw new Error();
    const issuers =
      provider === 'apple'
        ? ['https://appleid.apple.com']
        : ['https://accounts.google.com', 'accounts.google.com'];
    const audiences = ids(
      provider === 'apple' ? 'APPLE_CLIENT_IDS' : 'GOOGLE_CLIENT_IDS',
    );
    if (
      !issuers.includes(claims.iss) ||
      !audiences.some(
        (a) =>
          a === claims.aud ||
          (Array.isArray(claims.aud) && claims.aud.includes(a)),
      )
    )
      throw new Error();
    if (
      typeof claims.sub !== 'string' ||
      !claims.sub ||
      claims.sub.length > 255 ||
      typeof claims.exp !== 'number' ||
      claims.exp <= Date.now() / 1000 ||
      typeof claims.iat !== 'number' ||
      claims.iat > Date.now() / 1000 + 60
    )
      throw new Error();
    if (
      provider === 'apple' &&
      (!expectedNonce || claims.nonce !== expectedNonce)
    )
      throw new Error();
    if (
      !(claims.email_verified === true || claims.email_verified === 'true') ||
      typeof claims.email !== 'string' ||
      !claims.email.includes('@')
    )
      throw new Error();
    const url =
      provider === 'apple'
        ? 'https://appleid.apple.com/auth/keys'
        : 'https://www.googleapis.com/oauth2/v3/certs';
    let entry = cache.get(url);
    if (!entry || entry.until < Date.now()) {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error();
      const data = (await response.json()) as any;
      if (!Array.isArray(data.keys) || data.keys.length > 20) throw new Error();
      entry = { keys: data.keys, until: Date.now() + 3600000 };
      cache.set(url, entry);
    }
    const jwk = entry.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) {
      cache.delete(url);
      throw new Error();
    }
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    if (
      !verify(
        'RSA-SHA256',
        Buffer.from(parts[0] + '.' + parts[1]),
        key,
        Buffer.from(parts[2], 'base64url'),
      )
    )
      throw new Error();
    return claims;
  } catch {
    throw new UnauthorizedException('SOCIAL_TOKEN_INVALID');
  }
}
