import { assertChallengeRewardAccess } from '../store/challenge-rewards';
import { normalizeUsername, usernameWriteError } from '../common/username';
// src/users/users.controller.ts
import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  Req,
  Delete,
  HttpCode,
  Patch,
  Body,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PrismaService } from '../prisma.service';
import { ok, err } from '../common/api';
import {
  ensureAllGameBadgeScores,
  ensureAllGameWallets,
  getPearls,
} from '../common/pearls';
import { badgeSnapshot } from '../common/badges';
import { Prisma } from '@prisma/client';

@Controller('users')
export class UsersController {
  constructor(private prisma: PrismaService) {}

  private readonly _publicUserSelect = {
    id: true,
    publicId: true,
    username: true,
    email: true,
    displayName: true,
    vipUntil: true,
    themeId: true,
    frameId: true,
    cardId: true,
    avatarBase64: true,
    avatarPath: true,
    permanentScore: true,
    createdAt: true,
  } as const;

  @UseGuards(AuthGuard('jwt'))
  @Delete('me')
  @HttpCode(200)
  async deleteMe(@Req() req: any) {
    const userId = req.user.userId;
    try {
      await this.prisma.$transaction(async (tx) => {
        // Remove any dewanyahs owned by the user to avoid orphaned records
        await tx.dewanyah.deleteMany({ where: { ownerUserId: userId } });

        // Clean up all relations that might block user deletion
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

        // Finally, delete the user
        await tx.user.delete({ where: { id: userId } });
      });

      return ok('Account deleted', { deleted: true });
    } catch (e: any) {
      const msg = e?.message || 'Failed to delete account';
      return err(msg, 'DELETE_FAILED');
    }
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('me')
  async me(@Req() req: any) {
    try {
      const userId = req.user.userId;

      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: this._publicUserSelect,
      });

      if (!user) return err('USER_NOT_FOUND', 'USER_NOT_FOUND');

      const gamePearls = await ensureAllGameWallets(this.prisma, userId);
      const gameBadgeProgress = await ensureAllGameBadgeScores(
        this.prisma,
        userId,
      );
      const pearls = await getPearls(this.prisma, userId);
      const badges = await badgeSnapshot(this.prisma, userId);

      return ok('Me', {
        ...user,
        pearls,
        gamePearls,
        gameBadgeProgress,
        creditPoints: pearls, // optional for old flutter UI
        ...badges,
      });
    } catch (e: any) {
      return err(e?.message || 'Failed', e?.message);
    }
  }

  @UseGuards(AuthGuard('jwt'))
  @Patch('me/username')
  async claimUsername(@Req() req: any, @Body() body: { username?: unknown }) {
    try {
      const username = normalizeUsername(body?.username);
      const updated = await this.prisma.user.update({ where: { id: req.user.userId }, data: { username }, select: this._publicUserSelect });
      return ok('Username saved', updated);
    } catch (error: any) {
      const mapped = usernameWriteError(error);
      const code = mapped?.response?.message || 'USERNAME_SAVE_FAILED';
      return err(code, code);
    }
  }

  @UseGuards(AuthGuard('jwt'))
  @Patch('me')
  async updateMe(@Req() req: any, @Body() body: any) {
    try {
      const userId = req.user.userId as string;

      const cleanNullable = (v: unknown) => {
        if (v == null) return null;
        if (typeof v !== 'string') return null;
        const s = v.trim();
        return s.length ? s : null;
      };

      const updates: Prisma.UserUpdateInput = {};
      const displayName = cleanNullable(body?.displayName);
      if (displayName !== null) updates.displayName = displayName.slice(0, 40);

      const avatarBase64 = cleanNullable(body?.avatarBase64);
      if (avatarBase64 !== null) {
        // keep payload bounded to avoid oversized profile blobs.
        updates.avatarBase64 = avatarBase64.slice(0, 1_500_000);
      }

      const avatarPath = cleanNullable(body?.avatarPath);
      if (avatarPath !== null) updates.avatarPath = avatarPath.slice(0, 512);

      if (body && Object.prototype.hasOwnProperty.call(body, 'themeId')) {
        const v = cleanNullable(body.themeId);
        if (v) await assertChallengeRewardAccess(this.prisma, userId, v, 'theme');
        updates.themeId = v ?? null;
      }
      if (body && Object.prototype.hasOwnProperty.call(body, 'frameId')) {
        const v = cleanNullable(body.frameId);
        if (v) await assertChallengeRewardAccess(this.prisma, userId, v, 'frame');
        updates.frameId = v ?? null;
      }
      if (body && Object.prototype.hasOwnProperty.call(body, 'cardId')) {
        const v = cleanNullable(body.cardId);
        if (v) await assertChallengeRewardAccess(this.prisma, userId, v, 'card');
        updates.cardId = v ?? null;
      }

      if (Object.keys(updates).length === 0) {
        const current = await this.prisma.user.findUnique({
          where: { id: userId },
          select: this._publicUserSelect,
        });
        if (!current) return err('USER_NOT_FOUND', 'USER_NOT_FOUND');
        return ok('No changes', current);
      }

      const updated = await this.prisma.user.update({
        where: { id: userId },
        data: updates,
        select: this._publicUserSelect,
      });
      return ok('Profile updated', updated);
    } catch (e: any) {
      return err(e?.message || 'Failed to update profile', e?.message);
    }
  }

  @Get()
  async getMany(@Query('ids') idsRaw?: string) {
    const ids = (idsRaw ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .slice(0, 100);
    if (!ids.length) return ok('Users', []);

    const users = await this.prisma.user.findMany({
      where: { OR: [{ id: { in: ids } }, { publicId: { in: ids } }] },
      select: this._publicUserSelect,
    });
    const snapshots = new Map(
      await Promise.all(
        users.map(
          async (u) => [u.id, await badgeSnapshot(this.prisma, u.id)] as const,
        ),
      ),
    );
    return ok(
      'Users',
      users.map((u) => ({ ...u, ...(snapshots.get(u.id) ?? {}) })),
    );
  }

  @Get('search/:q')
  async search(@Param('q') q: string) {
    const query = q.trim();
    if (!query) return ok('Users', []);
    const where: Prisma.UserWhereInput = {
      OR: [
        { email: { contains: query } },
        { displayName: { contains: query } },
        { id: { contains: query } },
        { publicId: { contains: query } },
        { username: { contains: query.replace(/^@/, '').toLowerCase() } },
      ],
    };
    const users = await this.prisma.user.findMany({
      where,
      take: 20,
      select: this._publicUserSelect,
      orderBy: { createdAt: 'desc' },
    });
    const snapshots = new Map(
      await Promise.all(
        users.map(
          async (u) => [u.id, await badgeSnapshot(this.prisma, u.id)] as const,
        ),
      ),
    );
    return ok(
      'Users',
      users.map((u) => ({ ...u, ...(snapshots.get(u.id) ?? {}) })),
    );
  }

  @Get(':id/stats')
  async stats(@Param('id') id: string) {
    try {
      // One read of the same lifetime match records supplies totals and game
      // breakdowns. Wallets/season resets never change recorded wins or losses.
      const records = await this.prisma.$queryRaw<
        { gameId: string; wins: number; losses: number }[]
      >`
        SELECT m."gameId",
          COUNT(*) FILTER (WHERE p.outcome = 'WIN')::int AS wins,
          COUNT(*) FILTER (WHERE p.outcome = 'LOSS')::int AS losses
        FROM "MatchParticipant" p JOIN "Match" m ON m.id = p."matchId"
        WHERE p."userId" = ${id}
        GROUP BY m."gameId"
      `;
      const gameStats = Object.fromEntries(records.map((row) => [row.gameId, {
        wins: Number(row.wins), losses: Number(row.losses),
      }]));
      const wins = records.reduce((total, row) => total + Number(row.wins), 0);
      const losses = records.reduce((total, row) => total + Number(row.losses), 0);

      const user = await this.prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          publicId: true,
          username: true,
          displayName: true,
          permanentScore: true,
          avatarBase64: true,
          avatarPath: true,
          vipUntil: true,
          themeId: true,
        },
      });

      if (!user) return err('USER_NOT_FOUND', 'USER_NOT_FOUND');

      const gamePearls = await ensureAllGameWallets(this.prisma, id);
      const gameBadgeProgress = await ensureAllGameBadgeScores(this.prisma, id);
      const pearls = await getPearls(this.prisma, id);
      const badges = await badgeSnapshot(this.prisma, id);

      return ok('Stats', {
        userId: id,
        publicId: user.publicId ?? null,
        username: user.username ?? null,
        displayName: user.displayName ?? null,
        avatarBase64: user.avatarBase64 ?? null,
        avatarPath: user.avatarPath ?? null,
        vipUntil: user.vipUntil ?? null,
        themeId: user.themeId ?? null,
        wins,
        losses,
        gameStats,
        permanentScore: user.permanentScore ?? 0,
        pearls,
        gamePearls,
        gameBadgeProgress,
        creditPoints: pearls,
        ...badges,
      });
    } catch (e: any) {
      return err(e?.message || 'Failed', e?.message);
    }
  }
}
