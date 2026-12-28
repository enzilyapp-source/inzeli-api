import { JwtStrategy } from './jwt.strategy';
describe('Social deadline access guard', () => {
  const db: any = {
    user: { findUnique: jest.fn() },
    room: { findFirst: jest.fn() },
  };
  const strategy = new JwtStrategy(db);
  beforeEach(() => {
    db.user.findUnique.mockResolvedValue({
      id: 'u',
      email: 'u@local.invalid',
      phoneVerificationDueAt: new Date(0),
      phoneVerifiedAt: null,
    });
    db.room.findFirst.mockResolvedValue({ code: 'ACTIVE' });
  });
  it('blocks new rooms after expiry but lets the current game finish and score', async () => {
    await expect(
      strategy.validate(
        { method: 'POST', originalUrl: '/api/rooms' },
        { sub: 'u', email: '' },
      ),
    ).rejects.toThrow('ACCOUNT_EXPIRED');
    expect(
      (
        await strategy.validate(
          { method: 'PUT', originalUrl: '/api/rooms/ACTIVE/score-sheet' },
          { sub: 'u', email: '' },
        )
      ).userId,
    ).toBe('u');
    expect(
      (
        await strategy.validate(
          { method: 'POST', originalUrl: '/api/rooms/ACTIVE/result/vote' },
          { sub: 'u', email: '' },
        )
      ).userId,
    ).toBe('u');
  });
  it('never grants finish access outside the user’s own room', async () => {
    db.room.findFirst.mockResolvedValue(null);
    await expect(
      strategy.validate(
        { method: 'POST', originalUrl: '/api/rooms/OTHER/result' },
        { sub: 'u', email: '' },
      ),
    ).rejects.toThrow('ACCOUNT_EXPIRED');
  });
  it('rejects all existing JWT sessions after permanent deletion', async () => {
    db.user.findUnique.mockResolvedValue(null);
    await expect(
      strategy.validate(
        { method: 'GET', originalUrl: '/api/users/me' },
        { sub: 'u', email: '' },
      ),
    ).rejects.toThrow('ACCOUNT_NOT_FOUND');
  });
  it('leaves legacy accounts with no deadline unaffected', async () => {
    db.user.findUnique.mockResolvedValue({
      id: 'u',
      email: 'u@local.invalid',
      phoneVerificationDueAt: null,
    });
    expect(
      (
        await strategy.validate(
          { method: 'POST', originalUrl: '/api/rooms' },
          { sub: 'u', email: '' },
        )
      ).userId,
    ).toBe('u');
  });
});

describe('Phone verification before play', () => {
  function fixture(verified = false, legacy = false) {
    const db: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'new-social',
          email: 'test@local.invalid',
          phoneVerificationDueAt: legacy
            ? null
            : new Date(Date.now() + 86400000),
          phoneVerifiedAt: verified ? new Date() : null,
        }),
      },
    };
    return new JwtStrategy(db);
  }
  it.each([
    '/api/rooms',
    '/api/rooms/join',
    '/api/rooms/TEST/start',
    '/API/ROOMS/JOIN',
    '/api/rooms/?from=mobile',
    '/api/matches',
  ])(
    'blocks unverified social accounts before any play action: %s',
    async (path) => {
      await expect(
        fixture().validate(
          { method: 'POST', originalUrl: path },
          { sub: 'new-social', email: '' },
        ),
      ).rejects.toThrow('PHONE_VERIFICATION_REQUIRED');
    },
  );
  it('uses the matched Express route for an encoded play URL', async () => {
    await expect(fixture().validate(
      { method: 'POST', originalUrl: '/api/%72ooms', route: { path: '/api/rooms' } },
      { sub: 'new-social', email: '' },
    )).rejects.toThrow('PHONE_VERIFICATION_REQUIRED');
  });
  it.each([
    '/api/auth/phone/request-otp',
    '/api/auth/phone/verify-otp',
    '/api/rooms/TEST/result',
    '/api/rooms/TEST/cancel',
  ])('preserves OTP and finishing existing games: %s', async (path) => {
    expect(
      (
        await fixture().validate(
          { method: 'POST', originalUrl: path },
          { sub: 'new-social', email: '' },
        )
      ).userId,
    ).toBe('new-social');
  });
  it.each([
    [true, false],
    [false, true],
  ])('allows verified and legacy accounts', async (verified, legacy) => {
    expect(
      (
        await fixture(verified, legacy).validate(
          { method: 'POST', originalUrl: '/api/rooms' },
          { sub: 'new-social', email: '' },
        )
      ).userId,
    ).toBe('new-social');
  });
});
