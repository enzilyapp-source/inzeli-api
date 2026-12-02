-- Additive rank history: spendable monthly wallets continue to reset to five.
BEGIN;
ALTER TABLE "UserGameWallet" ADD COLUMN "rankHighWater" INTEGER NOT NULL DEFAULT 5;
UPDATE "UserGameWallet" w SET "rankHighWater" = GREATEST(5, w.pearls, w."badgeScore",
 COALESCE((SELECT MAX(b.threshold) FROM "UserBadge" b WHERE b."userId"=w."userId" AND b."gameId"=w."gameId" AND b.scope='GENERAL' ),5),
 COALESCE((SELECT MAX(s.pearls) FROM "MonthlyLeaderboardSnapshot" s WHERE s."leaderUserId"=w."userId" AND s."gameId"=w."gameId" AND s.scope='GENERAL' ),5),
 COALESCE((SELECT MAX((e.meta->>'pearls')::integer) FROM "TimelineEvent" e WHERE e.kind='SEASON_WALLET_ARCHIVE' AND e."userId"=w."userId" AND e."gameId"=w."gameId" AND e.meta->>'scope'='GENERAL' AND e.meta->>'pearls' ~ '^[0-9]{1,9}$' ),5));
UPDATE "UserGameWallet" SET "rankHighWater"=5 WHERE "rankHighWater" < 10;
ALTER TABLE "SponsorGameWallet" ADD COLUMN "rankHighWater" INTEGER NOT NULL DEFAULT 5;
UPDATE "SponsorGameWallet" w SET "rankHighWater" = GREATEST(5, w.pearls, w."badgeScore",
 COALESCE((SELECT MAX(b.threshold) FROM "UserBadge" b WHERE b."userId"=w."userId" AND b."gameId"=w."gameId" AND b.scope='SPONSOR' AND b."sponsorCode"=w."sponsorCode"),5),
 COALESCE((SELECT MAX(s.pearls) FROM "MonthlyLeaderboardSnapshot" s WHERE s."leaderUserId"=w."userId" AND s."gameId"=w."gameId" AND s.scope='SPONSOR' AND s."sponsorCode"=w."sponsorCode"),5),
 COALESCE((SELECT MAX((e.meta->>'pearls')::integer) FROM "TimelineEvent" e WHERE e.kind='SEASON_WALLET_ARCHIVE' AND e."userId"=w."userId" AND e."gameId"=w."gameId" AND e.meta->>'scope'='SPONSOR' AND e.meta->>'pearls' ~ '^[0-9]{1,9}$' AND e.meta->>'sponsorCode'=w."sponsorCode"),5));
UPDATE "SponsorGameWallet" SET "rankHighWater"=5 WHERE "rankHighWater" < 10;
ALTER TABLE "DewanyahGameWallet" ADD COLUMN "rankHighWater" INTEGER NOT NULL DEFAULT 5;
UPDATE "DewanyahGameWallet" w SET "rankHighWater" = GREATEST(5, w.pearls, w."badgeScore",
 COALESCE((SELECT MAX(b.threshold) FROM "UserBadge" b WHERE b."userId"=w."userId" AND b."gameId"=w."gameId" AND b.scope='DEWANYAH' AND b."dewanyahId"=w."dewanyahId"),5),
 COALESCE((SELECT MAX(s.pearls) FROM "MonthlyLeaderboardSnapshot" s WHERE s."leaderUserId"=w."userId" AND s."gameId"=w."gameId" AND s.scope='DEWANYAH' AND s."dewanyahId"=w."dewanyahId"),5),
 COALESCE((SELECT MAX((e.meta->>'pearls')::integer) FROM "TimelineEvent" e WHERE e.kind='SEASON_WALLET_ARCHIVE' AND e."userId"=w."userId" AND e."gameId"=w."gameId" AND e.meta->>'scope'='DEWANYAH' AND e.meta->>'pearls' ~ '^[0-9]{1,9}$' AND e.meta->>'dewanyahId'=w."dewanyahId"),5));
UPDATE "DewanyahGameWallet" SET "rankHighWater"=5 WHERE "rankHighWater" < 10;
COMMIT;
