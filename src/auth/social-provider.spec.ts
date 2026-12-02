import { generateKeyPairSync, sign } from 'crypto';
import {
  verifySocialToken,
  nonceHash,
  protectRefresh,
} from './social-provider';
import { phoneDeadlineExpired } from './social-expiry.service';
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'fixture-social-key',
};
function token(extra: any = {}, header: any = { alg: 'RS256', kid: jwk.kid }) {
  const encode = (v: any) =>
    Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body =
    encode(header) +
    '.' +
    encode({
      sub: 'provider-user',
      email: 'test@local.invalid',
      email_verified: true,
      aud: 'fixture-client',
      iss: 'https://accounts.google.com',
      iat: now,
      exp: now + 600,
      ...extra,
    });
  return (
    body +
    '.' +
    sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')
  );
}
describe('Social ID verification', () => {
  let old: any;
  const originalFetch = global.fetch;
  beforeAll(() => {
    old = { ...process.env };
    process.env.SOCIAL_AUTH_ENABLED = 'true';
    process.env.GOOGLE_CLIENT_IDS = 'fixture-client';
    process.env.APPLE_CLIENT_IDS = 'fixture-client';
    process.env.APPLE_TEAM_ID = 'fixture';
    process.env.APPLE_KEY_ID = 'fixture';
    process.env.APPLE_PRIVATE_KEY = 'fixture';
    process.env.AUTH_IDENTITY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
      'base64',
    );
    global.fetch = jest.fn(async (url: any) => {
      expect([
        'https://www.googleapis.com/oauth2/v3/certs',
        'https://appleid.apple.com/auth/keys',
      ]).toContain(url);
      return { ok: true, json: async () => ({ keys: [jwk] }) } as any;
    });
  });
  afterAll(() => {
    process.env = old;
    global.fetch = originalFetch;
  });
  it('verifies a signed Google ID token with an allowlisted audience', async () => {
    expect((await verifySocialToken('google', token())).sub).toBe(
      'provider-user',
    );
  });
  it.each([
    { aud: 'foreign-client' },
    { iss: 'https://evil.invalid' },
    { exp: 1 },
    { email_verified: false },
  ])('rejects untrusted claims %j', async (claims) => {
    await expect(verifySocialToken('google', token(claims))).rejects.toThrow(
      'SOCIAL_TOKEN_INVALID',
    );
  });
  it('rejects tampering and token-supplied key URLs/algorithms', async () => {
    const parts = token().split('.');
    parts[1] = Buffer.from(JSON.stringify({ sub: 'attacker' })).toString(
      'base64url',
    );
    await expect(
      verifySocialToken('google', parts.join('.')),
    ).rejects.toThrow();
    await expect(
      verifySocialToken(
        'google',
        token(
          {},
          { alg: 'HS256', kid: jwk.kid, jku: 'https://evil.invalid/keys' },
        ),
      ),
    ).rejects.toThrow();
  });
  it('requires the server-issued hashed nonce on Apple ID tokens', async () => {
    const nonce = nonceHash('fixture-nonce');
    const value = token({ iss: 'https://appleid.apple.com', nonce });
    expect((await verifySocialToken('apple', value, nonce)).sub).toBe(
      'provider-user',
    );
    await expect(
      verifySocialToken('apple', value, nonceHash('another')),
    ).rejects.toThrow();
  });
  it('encrypts saved Apple refresh tokens with independent random IVs', () => {
    expect(protectRefresh('fixture-refresh')).not.toContain('fixture-refresh');
    expect(protectRefresh('fixture-refresh')).not.toBe(
      protectRefresh('fixture-refresh'),
    );
  });
  it('fails closed while activation is disabled', async () => {
    process.env.SOCIAL_AUTH_ENABLED = 'false';
    await expect(verifySocialToken('google', token())).rejects.toThrow(
      'SOCIAL_CONFIG_MISSING',
    );
    process.env.SOCIAL_AUTH_ENABLED = 'true';
  });
});
describe('Seven-day deadlines', () => {
  it('never expires an exempt legacy account or a verified account', () => {
    expect(phoneDeadlineExpired({ phoneVerificationDueAt: null })).toBe(false);
    expect(
      phoneDeadlineExpired({
        phoneVerificationDueAt: new Date(0),
        phoneVerifiedAt: new Date(),
      }),
    ).toBe(false);
  });
  it('expires an explicitly pending account exactly at the deadline', () => {
    const deadline = new Date('2026-12-08T12:00:00Z');
    expect(
      phoneDeadlineExpired(
        { phoneVerificationDueAt: deadline },
        new Date(deadline.getTime() - 1),
      ),
    ).toBe(false);
    expect(
      phoneDeadlineExpired({ phoneVerificationDueAt: deadline }, deadline),
    ).toBe(true);
  });
});
