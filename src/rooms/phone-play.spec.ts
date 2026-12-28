import { RoomsService } from './rooms.service';

describe('Waiting room phone verification', () => {
  function fixture(status = 'waiting') {
    const db: any = {
      room: {
        findUnique: jest.fn().mockResolvedValue({
          code: 'TEST',
          status,
          hostUserId: 'host',
          players: [
            {
              userId: 'guest',
              user: {
                phoneVerifiedAt: null,
                phoneVerificationDueAt: new Date(Date.now() + 86400000),
              },
            },
            { userId: 'host', user: { phoneVerificationDueAt: null } },
          ],
          stakes: [],
        }),
        update: jest.fn(),
      },
    };
    const service = new RoomsService(
      db,
      {} as any,
      { assertCanPlay: jest.fn() } as any,
    );
    return { db, service };
  }
  it('does not start a waiting room when another participant still needs OTP', async () => {
    const { db, service } = fixture();
    await expect(service.start('TEST', 'host', {})).rejects.toThrow(
      'PLAYER_PHONE_VERIFICATION_REQUIRED',
    );
    expect(db.room.update).not.toHaveBeenCalled();
  });
  it('does not change or restart an already running game', async () => {
    const { db, service } = fixture('running');
    await expect(service.start('TEST', 'host', {})).rejects.toThrow(
      'ALREADY_STARTED',
    );
    expect(db.room.update).not.toHaveBeenCalled();
  });
});
