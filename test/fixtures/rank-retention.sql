ALTER TABLE "UserGameWallet" DROP COLUMN "rankHighWater";
ALTER TABLE "SponsorGameWallet" DROP COLUMN "rankHighWater";
ALTER TABLE "DewanyahGameWallet" DROP COLUMN "rankHighWater";
INSERT INTO "Game" (id,name,category) VALUES ('كوت','كوت','جنجفة');
INSERT INTO "User" (id,"publicId",email,"displayName") VALUES ('archive-user','p1','archive@local.invalid','Archive'),('current-user','p2','current@local.invalid','Current'),('beginner','p3','beginner@local.invalid','Beginner');
INSERT INTO "UserGameWallet" ("userId","gameId",pearls,"badgeScore","seasonYm","updatedAt") VALUES ('archive-user','كوت',5,5,202612,NOW()),('current-user','كوت',17,17,202611,NOW()),('beginner','كوت',9,9,202611,NOW());
INSERT INTO "TimelineEvent" (id,kind,"userId","gameId",meta) VALUES ('old-archive','SEASON_WALLET_ARCHIVE','archive-user','كوت','{"scope":"GENERAL","seasonYm":202611,"pearls":17}');
