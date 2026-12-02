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
