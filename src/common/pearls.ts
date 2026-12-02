import { seasonYm } from './badges';
// src/common/pearls.ts
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';

export type TxLike = PrismaService | Prisma.TransactionClient;

const SEASON_START_PEARLS = 5;
const SEASON_START_BADGE_SCORE = 5;
const BADGE_LOSS_BUFFER = 3;
const DEFAULT_GAMES = [
  'كوت',
  'بلوت',
  'تريكس',
  'هند',
  'سبيتة',
  'اونو',
  'دفان',
  'شطرنج',
  'دامه',
  'كيرم',
  'دومنه',
  'طاوله',
  'جاكارو',
  'بيبيفوت',
  'قدم',
  'سله',
  'طائره',
  'بولنج',
  'بادل',
  'تنس طاولة',
  'تنس ارضي',
  'بلياردو',
];

export function isBadgeLossBufferEnabled(): boolean {
  const raw =
    [
      process.env.BADGE_LOSS_BUFFER_ENABLED,
      process.env.BADGE_PROGRESS_MODE,
    ].find((value) => value?.trim()) ?? '';
  const value = raw.trim().toLowerCase();
  return ['1', 'true', 'yes', 'on', 'buffered'].includes(value);
}

// A wallet can reset on the first read of a new month, before the scheduled job.
// Persist its final old balance first so leaderboard awards remain reconstructible.
async function archiveSeasonWallet(
  tx: TxLike,
  data: {
    userId: string;
    gameId: string;
    seasonYm: number;
    pearls: number;
    scope: 'GENERAL' | 'SPONSOR' | 'DEWANYAH';
    sponsorCode?: string;
    dewanyahId?: string;
  },
) {
  if (!data.seasonYm || data.seasonYm >= seasonYm()) return;
  const dedupeKey = `wallet-archive:${data.seasonYm}:${data.scope}:${data.sponsorCode ?? data.dewanyahId ?? ''}:${data.gameId}:${data.userId}`;
  await tx.timelineEvent.upsert({
    where: { dedupeKey },
    update: {},
    create: {
      dedupeKey,
      userId: data.userId,
      gameId: data.gameId,
      kind: 'SEASON_WALLET_ARCHIVE',
      meta: {
        seasonYm: data.seasonYm,
        scope: data.scope,
        pearls: data.pearls,
        sponsorCode: data.sponsorCode ?? null,
        dewanyahId: data.dewanyahId ?? null,
      },
    },
  });
}

/** Cosmetic rank progress is permanent; it must never be used to fund a stake. */
export function retainedRankProgress(
  monthly: number,
  highWater: number,
): number {
  return Math.max(monthly, highWater >= 10 ? highWater : 5);
}
async function rankProgress(
  client: any,
  model: string,
  where: any,
  monthly: number,
) {
  const row = await client[model].findUnique({
    where,
    select: { rankHighWater: true },
  });
  return retainedRankProgress(monthly, row?.rankHighWater ?? 5);
}
export async function rememberRank(
  client: any,
  model: string,
  where: any,
  score: number,
) {
  if (score < 10) return;
  // Conditional update only raises the stored high water, including concurrent wins.
  await client[model].updateMany({
    where: { ...where, rankHighWater: { lt: score } },
    data: { rankHighWater: score },
  });
}

// ---------- helpers ----------
async function ensureDefaultGames(tx: TxLike) {
  const client = tx as any;
  await Promise.all(
    DEFAULT_GAMES.map((id) =>
      client.game.upsert({
        where: { id },
        update: {},
        create: { id, name: id, category: 'عام' },
      }),
    ),
  );
}

async function listGameIds(tx: TxLike): Promise<string[]> {
  const client = tx as any;
  // make sure the base catalog exists (cheap idempotent upserts)
  await ensureDefaultGames(tx);
  const games = await client.game.findMany({ select: { id: true } });
  return games.map((g: any) => g.id);
}

async function ensureUserGameWallet(
  tx: TxLike,
  userId: string,
  gameId: string,
): Promise<number> {
  const client = tx as any;
  const nowYm = seasonYm();

  const w = await client.userGameWallet.upsert({
    where: { userId_gameId: { userId, gameId } },
    update: {} as any,
    create: {
      userId,
      gameId,
      pearls: SEASON_START_PEARLS,
      badgeScore: SEASON_START_BADGE_SCORE,
      badgeLossCount: 0,
      seasonYm: nowYm,
    } as any,
    select: {
      pearls: true,
      badgeScore: true,
      badgeLossCount: true,
      seasonYm: true,
    } as any,
  });

  const currentYm = (w?.seasonYm ?? 0) as number;
  if (currentYm !== nowYm) {
    await rememberRank(
      client,
      'userGameWallet',
      { userId, gameId },
      Math.max(w.pearls, w.badgeScore ?? 5),
    );
    await archiveSeasonWallet(tx, {
      userId,
      gameId,
      seasonYm: currentYm,
      pearls: w.pearls,
      scope: 'GENERAL',
    });
    // A concurrent first read may already have reset and earned points.
    // Compare the old season before resetting; never overwrite its new balance.
    await client.userGameWallet.updateMany({
      where: { ...{ userId, gameId }, seasonYm: w?.seasonYm ?? null },
      data: {
        pearls: SEASON_START_PEARLS,
        badgeScore: SEASON_START_BADGE_SCORE,
        badgeLossCount: 0,
        seasonYm: nowYm,
      } as any,
    });
    const updated = await client.userGameWallet.findUnique({
      where: { userId_gameId: { userId, gameId } },
      select: { pearls: true },
    });
    return (updated?.pearls ?? 0) as number;
  }

  return (w?.pearls ?? 0) as number;
}

export async function ensureAllGameWallets(tx: TxLike, userId: string) {
  const balances: Record<string, number> = {};
  const ids = await listGameIds(tx);
  for (const gameId of ids) {
    balances[gameId] = await ensureUserGameWallet(tx, userId, gameId);
  }
  return balances;
}

/** A single read serves the display snapshot; raw badge scores still drive awards. */
export async function ensureAllGameBadgeScores(
  tx: TxLike,
  userId: string,
  balances?: Record<string, number>,
) {
  const monthly = balances ?? (await ensureAllGameWallets(tx, userId));
  const wallets = await tx.userGameWallet.findMany({
    where: { userId },
    select: { gameId: true, badgeScore: true, rankHighWater: true },
  });
  return Object.fromEntries(
    Object.entries(monthly).map(([gameId, pearls]) => {
      const w = wallets.find((w) => w.gameId === gameId);
      return [
        gameId,
        retainedRankProgress(
          isBadgeLossBufferEnabled() ? (w?.badgeScore ?? 5) : pearls,
          w?.rankHighWater ?? 5,
        ),
      ];
    }),
  );
}
export async function getRetainedGameProgress(
  tx: TxLike,
  userId: string,
  gameId: string,
) {
  return rankProgress(
    tx,
    'userGameWallet',
    { userId_gameId: { userId, gameId } },
    await getGameBadgeScore(tx, userId, gameId),
  );
}
export async function getRetainedSponsorProgress(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
) {
  return rankProgress(
    tx,
    'sponsorGameWallet',
    { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    await getSponsorBadgeScore(tx, userId, sponsorCode, gameId),
  );
}
export async function getRetainedDewanyahProgress(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
) {
  return rankProgress(
    tx,
    'dewanyahGameWallet',
    { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    await getDewanyahBadgeScore(tx, userId, dewanyahId, gameId),
  );
}

// -------------------- REGULAR (User per-game pearls) --------------------
export async function getGamePearls(
  tx: TxLike,
  userId: string,
  gameId: string,
): Promise<number> {
  return ensureUserGameWallet(tx, userId, gameId);
}

export async function getGameBadgeScore(
  tx: TxLike,
  userId: string,
  gameId: string,
): Promise<number> {
  const client = tx as any;
  const pearls = await ensureUserGameWallet(tx, userId, gameId);
  if (!isBadgeLossBufferEnabled()) return pearls;
  const wallet = await client.userGameWallet.findUnique({
    where: { userId_gameId: { userId, gameId } },
    select: { badgeScore: true },
  });
  return (wallet?.badgeScore ?? SEASON_START_BADGE_SCORE) as number;
}

export async function recordGameBadgeWin(
  tx: TxLike,
  userId: string,
  gameId: string,
  amount = 1,
): Promise<number> {
  if (!isBadgeLossBufferEnabled()) return getGameBadgeScore(tx, userId, gameId);
  if (amount <= 0) return getGameBadgeScore(tx, userId, gameId);
  const client = tx as any;
  const nowYm = seasonYm();
  await ensureUserGameWallet(tx, userId, gameId);
  const updated = await client.userGameWallet.update({
    where: { userId_gameId: { userId, gameId } },
    data: {
      badgeScore: { increment: amount },
      badgeLossCount: 0,
      seasonYm: nowYm,
    } as any,
    select: { badgeScore: true },
  });
  await rememberRank(
    client,
    'userGameWallet',
    { userId, gameId },
    updated?.badgeScore ?? 5,
  );
  return rankProgress(
    client,
    'userGameWallet',
    { userId_gameId: { userId, gameId } },
    updated?.badgeScore ?? 5,
  );
}

export async function recordGameBadgeLoss(
  tx: TxLike,
  userId: string,
  gameId: string,
): Promise<number> {
  if (!isBadgeLossBufferEnabled()) return getGameBadgeScore(tx, userId, gameId);
  const client = tx as any;
  const nowYm = seasonYm();
  await ensureUserGameWallet(tx, userId, gameId);
  const wallet = await client.userGameWallet.findUnique({
    where: { userId_gameId: { userId, gameId } },
    select: { badgeScore: true, badgeLossCount: true },
  });
  const currentScore = (wallet?.badgeScore ??
    SEASON_START_BADGE_SCORE) as number;
  const nextLossCount = ((wallet?.badgeLossCount ?? 0) as number) + 1;
  const shouldDrop = nextLossCount >= BADGE_LOSS_BUFFER;
  const nextScore = Math.max(0, currentScore - (shouldDrop ? 1 : 0));
  const updated = await client.userGameWallet.update({
    where: { userId_gameId: { userId, gameId } },
    data: {
      badgeScore: nextScore,
      badgeLossCount: shouldDrop ? 0 : nextLossCount,
      seasonYm: nowYm,
    } as any,
    select: { badgeScore: true },
  });
  return (updated?.badgeScore ?? nextScore) as number;
}

// Legacy accessor kept for compatibility with older callers:
// returns the highest per-game balance after ensuring monthly wallets.
export async function getPearls(tx: TxLike, userId: string): Promise<number> {
  const balances = await ensureAllGameWallets(tx, userId);
  const vals = Object.values(balances);
  if (!vals.length) return 0;
  return Math.max(...vals);
}

export async function incGamePearls(
  tx: TxLike,
  userId: string,
  gameId: string,
  amount = 1,
): Promise<void> {
  if (amount <= 0) return;
  const client = tx as any;
  const nowYm = seasonYm();

  // ensure season reset first
  const current = await ensureUserGameWallet(tx, userId, gameId);

  const data: any = { pearls: { increment: amount }, seasonYm: nowYm };
  if (!isBadgeLossBufferEnabled()) {
    data.badgeScore = current + amount;
    data.badgeLossCount = 0;
  }
  const updated = await client.userGameWallet.update({
    where: { userId_gameId: { userId, gameId } },
    data,
  });
  await rememberRank(
    client,
    'userGameWallet',
    { userId, gameId },
    updated?.pearls ?? current + amount,
  );
}

export async function decGamePearls(
  tx: TxLike,
  userId: string,
  gameId: string,
  amount = 1,
): Promise<void> {
  if (amount <= 0) return;
  const client = tx as any;
  const nowYm = seasonYm();

  const current = await ensureUserGameWallet(tx, userId, gameId);
  if (current < amount) throw new Error('NOT_ENOUGH_PEARLS');

  const data: any = { pearls: { decrement: amount }, seasonYm: nowYm };
  if (!isBadgeLossBufferEnabled()) {
    data.badgeScore = current - amount;
    data.badgeLossCount = 0;
  }
  await client.userGameWallet.update({
    where: { userId_gameId: { userId, gameId } },
    data,
  });
}

// Graceful "stake if you can, otherwise zero" helper for room creation/join
export async function takeGamePearlsOrZero(
  tx: TxLike,
  userId: string,
  gameId: string,
  amount = 1,
): Promise<{ charged: number; remaining: number }> {
  const current = await getGamePearls(tx, userId, gameId);
  const charged = Math.min(current, amount);
  if (charged > 0) {
    await decGamePearls(tx, userId, gameId, charged);
  }
  return { charged, remaining: current - charged };
}

// -------------------- SPONSOR (SponsorGameWallet.pearls) --------------------
export async function getSponsorPearls(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
): Promise<number> {
  const client = tx as any;
  const nowYm = seasonYm();

  // ensure wallet exists
  const w = await client.sponsorGameWallet.upsert({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    update: {} as any,
    create: {
      userId,
      sponsorCode,
      gameId,
      pearls: SEASON_START_PEARLS,
      badgeScore: SEASON_START_BADGE_SCORE,
      badgeLossCount: 0,
      seasonYm: nowYm,
    } as any,
    select: {
      pearls: true,
      badgeScore: true,
      badgeLossCount: true,
      seasonYm: true,
    } as any,
  });

  const currentYm = (w?.seasonYm ?? 0) as number;
  if (currentYm !== nowYm) {
    await rememberRank(
      client,
      'sponsorGameWallet',
      { userId, sponsorCode, gameId },
      Math.max(w.pearls, w.badgeScore ?? 5),
    );
    await archiveSeasonWallet(tx, {
      userId,
      gameId,
      seasonYm: currentYm,
      pearls: w.pearls,
      scope: 'SPONSOR',
      sponsorCode,
    });
    // A concurrent first read may already have reset and earned points.
    // Compare the old season before resetting; never overwrite its new balance.
    await client.sponsorGameWallet.updateMany({
      where: {
        ...{ userId, sponsorCode, gameId },
        seasonYm: w?.seasonYm ?? null,
      },
      data: {
        pearls: SEASON_START_PEARLS,
        badgeScore: SEASON_START_BADGE_SCORE,
        badgeLossCount: 0,
        seasonYm: nowYm,
      } as any,
    });
    const updated = await client.sponsorGameWallet.findUnique({
      where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
      select: { pearls: true },
    });
    return (updated?.pearls ?? 0) as number;
  }

  return (w?.pearls ?? 0) as number;
}

export async function incSponsorPearls(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
  amount = 1,
) {
  if (amount <= 0) return;
  const client = tx as any;
  const nowYm = seasonYm();

  // ensure season reset first
  const current = await getSponsorPearls(tx, userId, sponsorCode, gameId);

  const data: any = { pearls: { increment: amount }, seasonYm: nowYm };
  if (!isBadgeLossBufferEnabled()) {
    data.badgeScore = current + amount;
    data.badgeLossCount = 0;
  }
  const updated = await client.sponsorGameWallet.update({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    data,
  });
  await rememberRank(
    client,
    'sponsorGameWallet',
    { userId, sponsorCode, gameId },
    updated?.pearls ?? current + amount,
  );
}

export async function getSponsorBadgeScore(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
): Promise<number> {
  const client = tx as any;
  const pearls = await getSponsorPearls(tx, userId, sponsorCode, gameId);
  if (!isBadgeLossBufferEnabled()) return pearls;
  const wallet = await client.sponsorGameWallet.findUnique({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    select: { badgeScore: true },
  });
  return (wallet?.badgeScore ?? SEASON_START_BADGE_SCORE) as number;
}

export async function recordSponsorBadgeWin(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
  amount = 1,
): Promise<number> {
  if (!isBadgeLossBufferEnabled()) {
    return getSponsorBadgeScore(tx, userId, sponsorCode, gameId);
  }
  if (amount <= 0) return getSponsorBadgeScore(tx, userId, sponsorCode, gameId);
  const client = tx as any;
  const nowYm = seasonYm();
  await getSponsorPearls(tx, userId, sponsorCode, gameId);
  const updated = await client.sponsorGameWallet.update({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    data: {
      badgeScore: { increment: amount },
      badgeLossCount: 0,
      seasonYm: nowYm,
    } as any,
    select: { badgeScore: true },
  });
  await rememberRank(
    client,
    'sponsorGameWallet',
    { userId, sponsorCode, gameId },
    updated?.badgeScore ?? 5,
  );
  return rankProgress(
    client,
    'sponsorGameWallet',
    { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    updated?.badgeScore ?? 5,
  );
}

export async function recordSponsorBadgeLoss(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
): Promise<number> {
  if (!isBadgeLossBufferEnabled()) {
    return getSponsorBadgeScore(tx, userId, sponsorCode, gameId);
  }
  const client = tx as any;
  const nowYm = seasonYm();
  await getSponsorPearls(tx, userId, sponsorCode, gameId);
  const wallet = await client.sponsorGameWallet.findUnique({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    select: { badgeScore: true, badgeLossCount: true },
  });
  const currentScore = (wallet?.badgeScore ??
    SEASON_START_BADGE_SCORE) as number;
  const nextLossCount = ((wallet?.badgeLossCount ?? 0) as number) + 1;
  const shouldDrop = nextLossCount >= BADGE_LOSS_BUFFER;
  const nextScore = Math.max(0, currentScore - (shouldDrop ? 1 : 0));
  const updated = await client.sponsorGameWallet.update({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    data: {
      badgeScore: nextScore,
      badgeLossCount: shouldDrop ? 0 : nextLossCount,
      seasonYm: nowYm,
    } as any,
    select: { badgeScore: true },
  });
  return (updated?.badgeScore ?? nextScore) as number;
}

export async function decSponsorPearls(
  tx: TxLike,
  userId: string,
  sponsorCode: string,
  gameId: string,
  amount = 1,
) {
  if (amount <= 0) return;
  const client = tx as any;
  const nowYm = seasonYm();

  const current = await getSponsorPearls(tx, userId, sponsorCode, gameId);
  if (current < amount) throw new Error('NOT_ENOUGH_PEARLS_SPONSOR');

  const data: any = { pearls: { decrement: amount }, seasonYm: nowYm };
  if (!isBadgeLossBufferEnabled()) {
    data.badgeScore = current - amount;
    data.badgeLossCount = 0;
  }
  await client.sponsorGameWallet.update({
    where: { userId_sponsorCode_gameId: { userId, sponsorCode, gameId } },
    data,
  });
}

// -------------------- DEWANYAH (DewanyahGameWallet.pearls) --------------------
export async function getDewanyahPearls(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
): Promise<number> {
  const client = tx as any;
  const nowYm = seasonYm();

  const w = await client.dewanyahGameWallet.upsert({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    update: {} as any,
    create: {
      userId,
      dewanyahId,
      gameId,
      pearls: SEASON_START_PEARLS,
      badgeScore: SEASON_START_BADGE_SCORE,
      badgeLossCount: 0,
      seasonYm: nowYm,
    } as any,
    select: {
      pearls: true,
      badgeScore: true,
      badgeLossCount: true,
      seasonYm: true,
    } as any,
  });

  const currentYm = (w?.seasonYm ?? 0) as number;
  if (currentYm !== nowYm) {
    await rememberRank(
      client,
      'dewanyahGameWallet',
      { userId, dewanyahId, gameId },
      Math.max(w.pearls, w.badgeScore ?? 5),
    );
    await archiveSeasonWallet(tx, {
      userId,
      gameId,
      seasonYm: currentYm,
      pearls: w.pearls,
      scope: 'DEWANYAH',
      dewanyahId,
    });
    // A concurrent first read may already have reset and earned points.
    // Compare the old season before resetting; never overwrite its new balance.
    await client.dewanyahGameWallet.updateMany({
      where: {
        ...{ userId, dewanyahId, gameId },
        seasonYm: w?.seasonYm ?? null,
      },
      data: {
        pearls: SEASON_START_PEARLS,
        badgeScore: SEASON_START_BADGE_SCORE,
        badgeLossCount: 0,
        seasonYm: nowYm,
      } as any,
    });
    const updated = await client.dewanyahGameWallet.findUnique({
      where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
      select: { pearls: true },
    });
    return (updated?.pearls ?? 0) as number;
  }

  return (w?.pearls ?? 0) as number;
}

export async function incDewanyahPearls(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
  amount = 1,
) {
  if (amount <= 0) return;
  const client = tx as any;
  const nowYm = seasonYm();

  const current = await getDewanyahPearls(tx, userId, dewanyahId, gameId);

  const data: any = { pearls: { increment: amount }, seasonYm: nowYm };
  if (!isBadgeLossBufferEnabled()) {
    data.badgeScore = current + amount;
    data.badgeLossCount = 0;
  }
  const updated = await client.dewanyahGameWallet.update({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    data,
  });
  await rememberRank(
    client,
    'dewanyahGameWallet',
    { userId, dewanyahId, gameId },
    updated?.pearls ?? current + amount,
  );
}

export async function getDewanyahBadgeScore(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
): Promise<number> {
  const client = tx as any;
  const pearls = await getDewanyahPearls(tx, userId, dewanyahId, gameId);
  if (!isBadgeLossBufferEnabled()) return pearls;
  const wallet = await client.dewanyahGameWallet.findUnique({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    select: { badgeScore: true },
  });
  return (wallet?.badgeScore ?? SEASON_START_BADGE_SCORE) as number;
}

export async function recordDewanyahBadgeWin(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
  amount = 1,
): Promise<number> {
  if (!isBadgeLossBufferEnabled()) {
    return getDewanyahBadgeScore(tx, userId, dewanyahId, gameId);
  }
  if (amount <= 0) return getDewanyahBadgeScore(tx, userId, dewanyahId, gameId);
  const client = tx as any;
  const nowYm = seasonYm();
  await getDewanyahPearls(tx, userId, dewanyahId, gameId);
  const updated = await client.dewanyahGameWallet.update({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    data: {
      badgeScore: { increment: amount },
      badgeLossCount: 0,
      seasonYm: nowYm,
    } as any,
    select: { badgeScore: true },
  });
  await rememberRank(
    client,
    'dewanyahGameWallet',
    { userId, dewanyahId, gameId },
    updated?.badgeScore ?? 5,
  );
  return rankProgress(
    client,
    'dewanyahGameWallet',
    { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    updated?.badgeScore ?? 5,
  );
}

export async function recordDewanyahBadgeLoss(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
): Promise<number> {
  if (!isBadgeLossBufferEnabled()) {
    return getDewanyahBadgeScore(tx, userId, dewanyahId, gameId);
  }
  const client = tx as any;
  const nowYm = seasonYm();
  await getDewanyahPearls(tx, userId, dewanyahId, gameId);
  const wallet = await client.dewanyahGameWallet.findUnique({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    select: { badgeScore: true, badgeLossCount: true },
  });
  const currentScore = (wallet?.badgeScore ??
    SEASON_START_BADGE_SCORE) as number;
  const nextLossCount = ((wallet?.badgeLossCount ?? 0) as number) + 1;
  const shouldDrop = nextLossCount >= BADGE_LOSS_BUFFER;
  const nextScore = Math.max(0, currentScore - (shouldDrop ? 1 : 0));
  const updated = await client.dewanyahGameWallet.update({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    data: {
      badgeScore: nextScore,
      badgeLossCount: shouldDrop ? 0 : nextLossCount,
      seasonYm: nowYm,
    } as any,
    select: { badgeScore: true },
  });
  return (updated?.badgeScore ?? nextScore) as number;
}

export async function decDewanyahPearls(
  tx: TxLike,
  userId: string,
  dewanyahId: string,
  gameId: string,
  amount = 1,
) {
  if (amount <= 0) return;
  const client = tx as any;
  const nowYm = seasonYm();

  const current = await getDewanyahPearls(tx, userId, dewanyahId, gameId);
  if (current < amount) throw new Error('NOT_ENOUGH_PEARLS_DEWANYAH');

  const data: any = { pearls: { decrement: amount }, seasonYm: nowYm };
  if (!isBadgeLossBufferEnabled()) {
    data.badgeScore = current - amount;
    data.badgeLossCount = 0;
  }
  await client.dewanyahGameWallet.update({
    where: { userId_dewanyahId_gameId: { userId, dewanyahId, gameId } },
    data,
  });
}
