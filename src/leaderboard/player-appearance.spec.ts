import { LeaderboardService } from './leaderboard.service';
describe('Public leaderboard appearance', () => {
  it('adds the selected image and frame without changing ranks, order or scores', async () => {
    const db: any = {
      user: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'a',
            avatarBase64: 'photo',
            avatarPath: null,
            themeId: 'chosen-frame',
            frameId: null,
            cardId: 'chosen-banner',
          },
          {
            id: 'b',
            avatarBase64: null,
            avatarPath: null,
            themeId: null,
            frameId: null,
            cardId: null,
          },
        ]),
      },
    };
    const board = {
      scope: 'GAME',
      rows: [
        { userId: 'a', rank: 1, pearls: 17 },
        { userId: 'b', rank: null, pearls: 5 },
      ],
    };
    const result = await new LeaderboardService(db).withPlayerAppearance(board);
    expect(result.rows).toEqual([
      expect.objectContaining({
        userId: 'a',
        rank: 1,
        pearls: 17,
        avatarBase64: 'photo',
        themeId: 'chosen-frame',
      }),
      expect.objectContaining({
        userId: 'b',
        rank: null,
        pearls: 5,
        avatarBase64: null,
      }),
    ]);
    expect(board.rows[0]).not.toHaveProperty('avatarBase64');
    expect(db.user.findMany.mock.calls[0][0].select).not.toHaveProperty(
      'phone',
    );
    expect(db.user.findMany.mock.calls[0][0].select).not.toHaveProperty(
      'email',
    );
  });
  it('skips a database lookup for an empty leaderboard', async () => {
    const db: any = { user: { findMany: jest.fn() } };
    await expect(
      new LeaderboardService(db).withPlayerAppearance({ rows: [] }),
    ).resolves.toEqual({ rows: [] });
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});
