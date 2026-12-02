import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { APP_NOTIFICATION_KIND } from '../common/app-notifications';
import {
  deleteAccountData,
  revokeLinkedApple,
} from '../users/account-deletion';
export function phoneDeadlineExpired(
  user: { phoneVerifiedAt?: Date | null; phoneVerificationDueAt?: Date | null },
  now = new Date(),
) {
  return (
    !user.phoneVerifiedAt &&
    !!user.phoneVerificationDueAt &&
    user.phoneVerificationDueAt.getTime() <= now.getTime()
  );
}
@Injectable()
export class SocialExpiryService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private readonly prisma: PrismaService) {}
  onModuleInit() {
    if (process.env.SOCIAL_PHONE_CLEANUP_ENABLED !== 'true') return;
    this.timer = setInterval(() => {
      void this.run().catch(() =>
        console.error('SOCIAL_EXPIRY_RETRY_REQUIRED'),
      );
    }, 3600000);
    this.timer.unref();
    void this.run().catch(() => console.error('SOCIAL_EXPIRY_RETRY_REQUIRED'));
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async run() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      // No createdAt/phone-null bulk deletion: only explicit deadlines assigned to new social accounts.
      let afterId: string | undefined;
      while (true) {
        const users = await this.prisma.user.findMany({
          where: {
            phoneVerifiedAt: null,
            phoneVerificationDueAt: {
              not: null,
              lte: new Date(now.getTime() + 86400000),
            },
            ...(afterId ? { id: { gt: afterId } } : {}),
          },
          orderBy: { id: 'asc' },
          take: 200,
        });
        if (!users.length) break;
        afterId = users[users.length - 1].id;
        for (const user of users) {
          if (!user.phoneVerificationDueAt || user.phoneVerifiedAt) continue;
          if (!phoneDeadlineExpired(user, now)) {
            const left = user.phoneVerificationDueAt!.getTime() - now.getTime();
            if (left > 86400000) continue;
            const dedupeKey = 'social-phone-final-reminder:' + user.id;
            await this.prisma.timelineEvent.upsert({
              where: { dedupeKey },
              update: {},
              create: {
                dedupeKey,
                userId: user.id,
                kind: APP_NOTIFICATION_KIND,
                meta: {
                  notificationType: 'phone_verification_deadline',
                  titleAr: 'وثّق رقمك قبل حذف الحساب',
                  messageAr:
                    'باقي أقل من يوم على مهلة توثيق الرقم. سيُحذف الحساب نهائيًا إذا لم توثّقه.',
                  data: {
                    deadline: user.phoneVerificationDueAt!.toISOString(),
                  },
                },
              },
            });
            continue;
          }
          try {
            // Do not strand another player's open game or discard unsettled stakes.
            if (
              await this.prisma.room.findFirst({
                where: {
                  status: { notIn: ['finished', 'cancelled'] },
                  OR: [
                    { hostUserId: user.id },
                    { players: { some: { userId: user.id } } },
                  ],
                },
                select: { code: true },
              })
            )
              continue;
            await this.prisma.$transaction(
              async (tx) => {
                await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
                const fresh = await tx.user.findUnique({
                  where: { id: user.id },
                });
                if (!fresh || !phoneDeadlineExpired(fresh)) return;
                if (
                  await tx.room.findFirst({
                    where: {
                      status: { notIn: ['finished', 'cancelled'] },
                      OR: [
                        { hostUserId: user.id },
                        { players: { some: { userId: user.id } } },
                      ],
                    },
                    select: { code: true },
                  })
                )
                  return;
                await revokeLinkedApple(tx, user.id);
                await deleteAccountData(tx, user.id, true);
              },
              { timeout: 20000 },
            );
          } catch {
            console.error('SOCIAL_EXPIRY_RETRY_REQUIRED');
          }
        }
        if (users.length < 200) break;
      }
      await this.prisma.authOtpChallenge.deleteMany({
        where: {
          purpose: { startsWith: 'social:' },
          expiresAt: { lt: new Date(now.getTime() - 86400000) },
        },
      });
    } finally {
      this.running = false;
    }
  }
}
