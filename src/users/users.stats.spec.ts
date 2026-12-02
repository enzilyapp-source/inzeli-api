import { UsersController } from './users.controller';

jest.mock('../common/pearls', () => ({
  ensureAllGameWallets: jest.fn().mockResolvedValue({'كوت': 3}),
  ensureAllGameBadgeScores: jest.fn().mockResolvedValue({'كوت': 17}),
  getPearls: jest.fn().mockResolvedValue(3),
}));
jest.mock('../common/badges', () => ({
  badgeSnapshot: jest.fn().mockResolvedValue({badges: [], playedGames: ['كوت', 'جاكارو']}),
}));

describe('Lifetime user game results', () => {
  const query = jest.fn();
  const user = {findUnique: jest.fn()};
  const controller = new UsersController({$queryRaw: query, user} as any);
  beforeEach(() => {
    query.mockReset();
    user.findUnique.mockReset().mockResolvedValue({id: 'player', permanentScore: 0});
  });
  it('returns per-game counts and matching old totals from the same match query', async () => {
    query.mockResolvedValue([{gameId: 'كوت', wins: 22, losses: 30}, {gameId: 'جاكارو', wins: 40, losses: 12}]);
    const response: any = await controller.stats('player');
    expect(response.ok).toBe(true);
    expect(response.data).toMatchObject({userId: 'player', wins: 62, losses: 42,
      gameStats: {'كوت': {wins: 22, losses: 30}, 'جاكارو': {wins: 40, losses: 12}},
      gamePearls: {'كوت': 3}, gameBadgeProgress: {'كوت': 17}});
    // Tagged query binds the account ID, so no interpolation into SQL text.
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, id] = query.mock.calls[0];
    expect(id).toBe('player');
    expect(sql.join('?')).toContain('JOIN "Match"');
    expect(sql.join('?')).not.toMatch(/UPDATE|DELETE|INSERT/);
  });
  it('distinguishes an account with no matches from an unavailable result', async () => {
    query.mockResolvedValue([]);
    const empty: any = await controller.stats('new-player');
    expect(empty.data).toMatchObject({wins: 0, losses: 0, gameStats: {}});
    query.mockRejectedValue(new Error('database unavailable'));
    const unavailable: any = await controller.stats('new-player');
    expect(unavailable.ok).toBe(false);
    expect(unavailable.data).toBeUndefined();
  });
});


it('returns the viewed player cosmetics, including explicit removal', async () => {
  const findUnique = jest.fn().mockResolvedValue({id: 'public-player',
    themeId: 'reward_heritage_falcon', frameId: null, cardId: 'reward_banner_good'});
  const controller = new UsersController({user: {findUnique}, $queryRaw: jest.fn().mockResolvedValue([])} as any);
  const first: any = await controller.stats('public-player');
  expect(first.data).toMatchObject({themeId: 'reward_heritage_falcon', frameId: null, cardId: 'reward_banner_good'});
  expect(findUnique.mock.calls[0][0].select).toMatchObject({themeId: true, frameId: true, cardId: true});
  findUnique.mockResolvedValue({id: 'public-player', themeId: null, frameId: null, cardId: null});
  const removed: any = await controller.stats('public-player');
  expect(removed.data).toMatchObject({themeId: null, frameId: null, cardId: null});
});
