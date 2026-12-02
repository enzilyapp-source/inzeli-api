import { AuthService } from './auth.service';
import { SocialExpiryService } from './social-expiry.service';
import {
  deleteAccountData,
  revokeLinkedApple,
} from '../users/account-deletion';
jest.mock('./social-provider', () => ({
  socialEnabled: () => true,
  nonceHash: (s: string) => s,
  verifySocialToken: async () => ({
    sub: 'provider-sub',
    email: 'new@local.invalid',
    aud: 'client',
  }),
  exchangeAppleCode: jest.fn(),
}));
jest.mock('../users/account-deletion', () => ({
  deleteAccountData: jest.fn(),
  revokeLinkedApple: jest.fn(),
}));
describe('Social signup and existing account linking', () => {
  const db: any = {
    authOtpChallenge: { findUnique: jest.fn(), updateMany: jest.fn() },
    socialIdentity: { findUnique: jest.fn(), create: jest.fn() },
    user: { findUnique: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new AuthService(db, {
    signAsync: async () => 'fixture-session',
  } as any);
  beforeEach(() => {
    jest.clearAllMocks();
    db.authOtpChallenge.findUnique.mockResolvedValue({
      id: 'nonce',
      purpose: 'social:google',
      expiresAt: new Date(Date.now() + 60000),
      codeHash: 'fixture',
    });
    db.authOtpChallenge.updateMany.mockResolvedValue({ count: 1 });
    db.socialIdentity.findUnique.mockResolvedValue(null);
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockImplementation(async ({ data }: any) => ({
      id: 'new-user',
      ...data,
    }));
    db.$transaction.mockImplementation((fn: any) => fn(db));
    (service as any).loadPearlsSnapshot = jest
      .fn()
      .mockResolvedValue({ pearls: 5, gamePearls: {}, gameBadgeProgress: {} });
  });
  const dto: any = {
    provider: 'google',
    challengeId: 'nonce',
    idToken: 'provider-fixture',
    username: 'new_player',
    displayName: 'New',
    acceptPhoneDeadline: true,
  };
  it('sets a seven-day deadline only after explicit consent on a newly created account', async () => {
    const start = Date.now();
    await service.socialSignIn(dto);
    const created = db.user.create.mock.calls[0][0].data;
    expect(created.phoneVerificationDueAt.getTime()).toBeGreaterThanOrEqual(
      start + 7 * 86400000,
    );
    expect(created.phoneVerifiedAt).toBeUndefined();
    expect(db.socialIdentity.create.mock.calls[0][0].data.userId).toBe(
      'new-user',
    );
  });
  it('requires consent and a unique username before creating anything', async () => {
    await expect(
      service.socialSignIn({ ...dto, acceptPhoneDeadline: false }),
    ).rejects.toThrow('PHONE_DEADLINE_CONSENT_REQUIRED');
    await expect(
      service.socialSignIn({ ...dto, username: undefined }),
    ).rejects.toThrow('USERNAME_REQUIRED');
    expect(db.user.create).not.toHaveBeenCalled();
  });
  it('does not merge by email', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'old-account' });
    await expect(service.socialSignIn(dto)).rejects.toThrow(
      'ACCOUNT_LINK_REQUIRED',
    );
    expect(db.socialIdentity.create).not.toHaveBeenCalled();
  });
  it('links a legacy account without assigning it a deadline or replacing its ID', async () => {
    db.user.findUnique.mockResolvedValue({
      id: 'old-account',
      email: 'old@local.invalid',
      phoneVerificationDueAt: null,
    });
    await service.socialSignIn(dto, 'old-account');
    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.socialIdentity.create.mock.calls[0][0].data.userId).toBe(
      'old-account',
    );
  });
  it('does not extend an expired account by signing in again', async () => {
    db.socialIdentity.findUnique.mockResolvedValue({
      userId: 'new-user',
      user: { id: 'new-user', phoneVerificationDueAt: new Date(0) },
    });
    await expect(service.socialSignIn(dto)).rejects.toThrow('ACCOUNT_EXPIRED');
    expect(db.user.create).not.toHaveBeenCalled();
  });
  it('rejects a replayed challenge atomically', async () => {
    db.authOtpChallenge.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.socialSignIn(dto)).rejects.toThrow(
      'SOCIAL_CHALLENGE_EXPIRED',
    );
    expect(db.user.create).not.toHaveBeenCalled();
  });
});
describe('Expiry cleanup', () => {
  beforeEach(() => jest.clearAllMocks());
  const due = () => ({
    id: 'due',
    phoneVerificationDueAt: new Date(0),
    phoneVerifiedAt: null,
  });
  function fixture(users: any[], fresh: any = due(), active = false) {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: { findUnique: jest.fn().mockResolvedValue(fresh) },
      room: {
        findFirst: jest
          .fn()
          .mockResolvedValue(active ? { code: 'open' } : null),
      },
    };
    const db: any = {
      user: { findMany: jest.fn().mockResolvedValue(users) },
      room: tx.room,
      $transaction: jest.fn((fn: any) => fn(tx)),
      timelineEvent: { upsert: jest.fn() },
      authOtpChallenge: { deleteMany: jest.fn() },
    };
    return { db, service: new SocialExpiryService(db) };
  }
  it('skips legacy/verified accounts and deletes only the explicit expired account', async () => {
    const { service } = fixture([
      { id: 'legacy', phoneVerificationDueAt: null },
      { ...due(), id: 'verified', phoneVerifiedAt: new Date() },
      due(),
    ]);
    await service.run();
    expect(deleteAccountData).toHaveBeenCalledTimes(1);
    expect(deleteAccountData).toHaveBeenCalledWith(
      expect.anything(),
      'due',
      true,
    );
  });
  it('defers deletion while another player has an unsettled room', async () => {
    const { service } = fixture([due()], due(), true);
    await service.run();
    expect(deleteAccountData).not.toHaveBeenCalled();
    expect(revokeLinkedApple).not.toHaveBeenCalled();
  });
  it('rechecks verification under a row lock before deleting', async () => {
    const { service } = fixture([due()], {
      ...due(),
      phoneVerifiedAt: new Date(),
    });
    await service.run();
    expect(deleteAccountData).not.toHaveBeenCalled();
  });
});
