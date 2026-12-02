import { Prisma } from '@prisma/client';
import { revokeAppleToken } from '../auth/social-provider';
export async function revokeLinkedApple(prisma: any, userId: string) {
  const identities = await prisma.socialIdentity.findMany({
    where: { userId, provider: 'apple' },
  });
  for (const identity of identities) {
    if (identity.refreshTokenEncrypted)
      await revokeAppleToken(identity.clientId, identity.refreshTokenEncrypted);
  }
}
/** Caller supplies a transaction and (for expiry) locks/rechecks the deadline. */
export async function deleteAccountData(
  tx: Prisma.TransactionClient,
  userId: string,
  preserveCommunities = false,
) {
  if (preserveCommunities)
    await tx.dewanyah.updateMany({
      where: { ownerUserId: userId },
      data: {
        ownerUserId: 'deleted:' + userId,
        ownerName: 'حساب محذوف',
        ownerEmail: null,
      },
    });
  else await tx.dewanyah.deleteMany({ where: { ownerUserId: userId } });
  await tx.dewanyahRequest.deleteMany({ where: { userId } });
  await tx.dewanyahMember.deleteMany({ where: { userId } });
  await tx.roomPlayer.deleteMany({ where: { userId } });
  await tx.roomStake.deleteMany({ where: { userId } });
  await tx.room.deleteMany({ where: { hostUserId: userId } });
  await tx.matchParticipant.deleteMany({ where: { userId } });
  await tx.timelineEvent.deleteMany({ where: { userId } });
  await tx.userItem.deleteMany({ where: { userId } });
  await tx.userSponsor.deleteMany({ where: { userId } });
  await tx.userGameStat.deleteMany({ where: { userId } });
  await tx.userGameWallet.deleteMany({ where: { userId } });
  await tx.sponsorGameWallet.deleteMany({ where: { userId } });
  await tx.dewanyahGameWallet.deleteMany({ where: { userId } });
  await tx.sponsorGameStat.deleteMany({ where: { userId } });
  await tx.monthlyLeaderboardSnapshot.updateMany({
    where: { leaderUserId: userId },
    data: { leaderUserId: null, leaderName: 'حساب محذوف', leaderEmail: null },
  });
  await tx.authOtpChallenge.deleteMany({
    where: {
      OR: [
        { purpose: 'account-phone:' + userId },
        { payload: { path: ['userId'], equals: userId } },
      ],
    },
  });
  await tx.user.delete({ where: { id: userId } });
}
