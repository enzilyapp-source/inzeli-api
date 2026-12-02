import { seasonYm, seasonRange } from '../common/badges';
import { LeaderboardService } from './leaderboard.service';

describe('Monthly champions', () => {
  const db: any = {
    game: { findUnique: jest.fn() },
    monthlyLeaderboardSnapshot: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
  };
  const service = new LeaderboardService(db);
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T12:00:00Z'));
    jest.clearAllMocks();
  });
  afterEach(() => jest.useRealTimers());
  it('closes the previous month at midnight Kuwait time', () => {
    expect(seasonYm(new Date('2026-11-30T20:59:59Z'))).toBe(202611);
    expect(seasonYm(new Date('2026-11-30T21:00:00Z'))).toBe(202612);
    expect(seasonRange(202612).gte.toISOString()).toBe(
      '2026-11-30T21:00:00.000Z',
    );
    expect(seasonRange(202612).lt.toISOString()).toBe(
      '2026-12-31T21:00:00.000Z',
    );
  });
  it('joins historical scores to current public appearance and excludes hidden/deleted users', async () => {
    db.game.findUnique.mockResolvedValue({ mainVisible: true });
    db.monthlyLeaderboardSnapshot.findMany.mockResolvedValue([
      {
        rank: 1,
        leaderUserId: 'u',
        pearls: 17,
        wins: 12,
        losses: 3,
        playedCount: 15,
      },
      { rank: 2, leaderUserId: 'hidden' },
    ]);
    db.user.findMany.mockResolvedValue([
      {
        id: 'u',
        displayName: 'Player',
        themeId: 'reward_tier_good',
        cardId: 'reward_banner_good',
      },
    ]);
    const data = await service.monthlyChampions(202611, 'كوت');
    expect(data.rows).toEqual([
      expect.objectContaining({
        userId: 'u',
        rank: 1,
        pearls: 17,
        playedCount: 15,
        themeId: 'reward_tier_good',
        cardId: 'reward_banner_good',
      }),
    ]);
    expect(db.monthlyLeaderboardSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          seasonYm: 202611,
          gameId: 'كوت',
          scope: 'GENERAL',
          reason: 'monthly_final',
        },
      }),
    );
    expect(db.user.findMany.mock.calls[0][0].select.email).toBeUndefined();
  });
  it('does not leak a hidden game or fall back to current rankings', async () => {
    db.game.findUnique.mockResolvedValue({ mainVisible: false });
    expect((await service.monthlyChampions(202611, 'قدم')).rows).toEqual([]);
    expect(db.monthlyLeaderboardSnapshot.findMany).not.toHaveBeenCalled();
  });
  it.each([202612, 202701, 202613, 202600, NaN])(
    'rejects incomplete or invalid month %s',
    async (ym) => {
      await expect(service.monthlyChampions(ym, 'كوت')).rejects.toThrow(
        'INVALID_COMPLETED_MONTH',
      );
    },
  );
});
