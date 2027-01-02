import { RoomsService } from './rooms.service';

describe('Spita host play mode', () => {
  function fixture() {
    const room: any = {
      code: 'TEST',
      gameId: 'سبيتة',
      hostUserId: 'host',
      status: 'waiting',
      teamMode: null,
    };
    const db: any = {
      room: {
        findUnique: jest.fn(async () => room),
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (room.status !== where.status) return { count: 0 };
          Object.assign(room, data);
          return { count: 1 };
        }),
      },
    };
    const service = new RoomsService(db, {} as any, {} as any);
    jest
      .spyOn(service, 'getByCode')
      .mockImplementation(async () => ({ ...room }) as any);
    return { db, room, service };
  }
  it('persists either host choice without editing players or their scores', async () => {
    const { service, room } = fixture();
    expect((await service.setPlayMode('TEST', 'host', false)).teamMode).toBe(
      false,
    );
    expect(room.teamMode).toBe(false);
    expect((await service.setPlayMode('TEST', 'host', true)).teamMode).toBe(
      true,
    );
  });
  it('rejects guests, invalid values, and other games', async () => {
    const { service, db, room } = fixture();
    await expect(service.setPlayMode('TEST', 'guest', false)).rejects.toThrow(
      'ONLY_HOST_CAN_SET_MODE',
    );
    await expect(
      service.setPlayMode('TEST', 'host', 'false' as any),
    ).rejects.toThrow('ROOM_PLAY_MODE_INVALID');
    room.gameId = 'كوت';
    await expect(service.setPlayMode('TEST', 'host', false)).rejects.toThrow(
      'ROOM_PLAY_MODE_UNSUPPORTED',
    );
    expect(db.room.updateMany).not.toHaveBeenCalled();
  });
  it('does not change a running room or its existing ledger', async () => {
    const { service, room } = fixture();
    room.status = 'running';
    await expect(service.setPlayMode('TEST', 'host', false)).rejects.toThrow(
      'PLAY_MODE_ONLY_BEFORE_START',
    );
    expect(room.teamMode).toBeNull();
  });

  it.each([false, true, undefined])(
    'starts six players with the explicit mode %s and preserves legacy omission',
    async (teamMode) => {
      const { service, db, room } = fixture();
      room.players = Array.from({ length: 6 }, (_, i) => ({
        userId: `player-${i}`,
        team: i < 3 ? 'A' : 'B',
        user: {},
      }));
      room.stakes = [];
      (service as any).operations.assertCanPlay = jest.fn();
      jest
        .spyOn(service as any, 'assertUserHasNoActiveRoom')
        .mockResolvedValue(undefined);
      jest
        .spyOn(service as any, 'withPlayerPearls')
        .mockImplementation(async (value) => value);
      jest.spyOn(service as any, 'isLocked').mockReturnValue(false);
      jest.spyOn(service as any, 'remaining').mockReturnValue(600);
      jest.spyOn(service as any, 'buildTeamQuorum').mockReturnValue({});
      db.room.update = jest.fn(async ({ data }) => ({ ...room, ...data }));
      db.timelineEvent = { create: jest.fn() };
      const result = await service.start('TEST', 'host', { teamMode });
      expect(result.teamMode).toBe(teamMode ?? null);
      const data = db.room.update.mock.calls[0][0].data;
      expect(Object.prototype.hasOwnProperty.call(data, 'teamMode')).toBe(
        teamMode !== undefined,
      );
    },
  );
});
