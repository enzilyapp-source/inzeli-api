import {
  getGamePearls,
  getRetainedGameProgress,
  incGamePearls,
  retainedRankProgress,
} from './pearls';

describe('Retained rank pearls are separate from the monthly stake wallet', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T12:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());
  it('keeps 17 visible after reset, catches up without double credit, then advances at 18', async () => {
    const wallet: any = {
      pearls: 17,
      badgeScore: 17,
      seasonYm: 202611,
      rankHighWater: 5,
    };
    const client: any = {
      timelineEvent: { upsert: jest.fn().mockResolvedValue({}) },
      userGameWallet: {
        upsert: jest.fn(async () => ({ ...wallet })),
        findUnique: jest.fn(async () => ({ ...wallet })),
        update: jest.fn(async ({ data }) => {
          for (const [k, v] of Object.entries(data))
            wallet[k] =
              typeof v === 'object' && v != null
                ? wallet[k] + (v as any).increment
                : v;
          return { ...wallet };
        }),
        updateMany: jest.fn(async ({ where, data }) => {
          if (data.pearls !== undefined) {
            if (wallet.seasonYm === where.seasonYm) Object.assign(wallet, data);
          } else if (wallet.rankHighWater < where.rankHighWater.lt) {
            Object.assign(wallet, data);
          }
          return { count: 1 };
        }),
      },
    };
    expect(await getGamePearls(client, 'u', 'كوت')).toBe(5);
    expect(wallet.badgeScore).toBe(5);
    expect(await getRetainedGameProgress(client, 'u', 'كوت')).toBe(17);
    await incGamePearls(client, 'u', 'كوت', 12);
    expect(await getRetainedGameProgress(client, 'u', 'كوت')).toBe(17);
    expect(await getGamePearls(client, 'u', 'كوت')).toBe(17);
    await incGamePearls(client, 'u', 'كوت');
    expect(await getRetainedGameProgress(client, 'u', 'كوت')).toBe(18);
    expect(wallet.rankHighWater).toBe(18);
    expect(client.timelineEvent.upsert).toHaveBeenCalledTimes(1);
  });
  it('does not retain intermediate beginner progress or reduce a saved earned rank', () => {
    expect(retainedRankProgress(5, 9)).toBe(5);
    expect(retainedRankProgress(6, 17)).toBe(17);
    expect(retainedRankProgress(18, 17)).toBe(18);
  });
});
