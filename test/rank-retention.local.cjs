// Explicit disposable database only: never load a production URL from .env.
const assert = require('node:assert/strict');
const {PrismaClient} = require('@prisma/client');
const {getGamePearls,getRetainedGameProgress:getGameBadgeScore,incGamePearls,getSponsorPearls,getRetainedSponsorProgress:getSponsorBadgeScore,incSponsorPearls,getDewanyahPearls,getRetainedDewanyahProgress:getDewanyahBadgeScore,incDewanyahPearls} = require('../dist/common/pearls');
const {SeasonResetService} = require('../dist/users/season_reset.service');
(async()=>{
 const url=process.env.DATABASE_URL || '';const parsed=new URL(url);
 assert.equal(parsed.hostname,'127.0.0.1');assert.equal(parsed.port,'55941');assert.equal(parsed.username,'enzily_test');
 const db=new PrismaClient();
 try{
  let row=await db.userGameWallet.findUnique({where:{userId_gameId:{userId:'archive-user',gameId:'كوت'}}});
  assert.equal(row.rankHighWater,17);assert.equal(row.pearls,5);
  row=await db.userGameWallet.findUnique({where:{userId_gameId:{userId:'beginner',gameId:'كوت'}}});assert.equal(row.rankHighWater,5);
  await db.$transaction(async tx=>{assert.equal(await getGamePearls(tx,'current-user','كوت'),5);assert.equal(await getGameBadgeScore(tx,'current-user','كوت'),17);await incGamePearls(tx,'current-user','كوت',12);assert.equal(await getGameBadgeScore(tx,'current-user','كوت'),17);await incGamePearls(tx,'current-user','كوت');assert.equal(await getGameBadgeScore(tx,'current-user','كوت'),18);});
  await db.userGameWallet.update({where:{userId_gameId:{userId:'current-user',gameId:'كوت'}},data:{pearls:17,badgeScore:17,rankHighWater:17,seasonYm:202611}});
  await Promise.all(Array.from({length:4},()=>db.$transaction(async tx=>{
    await getGamePearls(tx,'current-user','كوت');await incGamePearls(tx,'current-user','كوت',1);
  })));
  row=await db.userGameWallet.findUnique({where:{userId_gameId:{userId:'current-user',gameId:'كوت'}}});assert.equal(row.pearls,9);assert.equal(row.rankHighWater,17);
  await assert.rejects(db.$transaction(async tx=>{await incGamePearls(tx,'current-user','كوت',25);throw new Error('ROLLBACK_FIXTURE');}),/ROLLBACK_FIXTURE/);
  row=await db.userGameWallet.findUnique({where:{userId_gameId:{userId:'current-user',gameId:'كوت'}}});assert.equal(row.pearls,9);assert.equal(row.rankHighWater,17);
  await db.sponsor.upsert({where:{code:'local-s'},update:{},create:{code:'local-s',name:'Local'}});
  await db.dewanyah.upsert({where:{id:'local-d'},update:{},create:{id:'local-d',name:'Local',ownerUserId:'archive-user'}});
  await db.sponsorGameWallet.create({data:{userId:'archive-user',sponsorCode:'local-s',gameId:'كوت',pearls:17,badgeScore:17,seasonYm:202611}});
  await db.dewanyahGameWallet.create({data:{userId:'archive-user',dewanyahId:'local-d',gameId:'كوت',pearls:17,badgeScore:17,seasonYm:202611}});
  await db.$transaction(async tx=>{
   assert.equal(await getSponsorPearls(tx,'archive-user','local-s','كوت'),5);assert.equal(await getSponsorBadgeScore(tx,'archive-user','local-s','كوت'),17);await incSponsorPearls(tx,'archive-user','local-s','كوت',13);assert.equal(await getSponsorBadgeScore(tx,'archive-user','local-s','كوت'),18);
   assert.equal(await getDewanyahPearls(tx,'archive-user','local-d','كوت'),5);assert.equal(await getDewanyahBadgeScore(tx,'archive-user','local-d','كوت'),17);await incDewanyahPearls(tx,'archive-user','local-d','كوت',13);assert.equal(await getDewanyahBadgeScore(tx,'archive-user','local-d','كوت'),18);
  });
  await db.userGameWallet.update({where:{userId_gameId:{userId:'beginner',gameId:'كوت'}},data:{pearls:17,badgeScore:17,seasonYm:202611}});
  const reset=new SeasonResetService(db,{capture:async()=>0,dispatch:async()=>({})});
  await reset.runMonthlySeasonReset({sendPush:false});
  row=await db.userGameWallet.findUnique({where:{userId_gameId:{userId:'beginner',gameId:'كوت'}}});assert.equal(row.pearls,5);assert.equal(row.rankHighWater,17);
  // A second reset is idempotent and cannot touch the active monthly balance.
  await incGamePearls(db,'beginner','كوت',1);await reset.runMonthlySeasonReset({sendPush:false});
  row=await db.userGameWallet.findUnique({where:{userId_gameId:{userId:'beginner',gameId:'كوت'}}});assert.equal(row.pearls,6);assert.equal(row.rankHighWater,17);
  console.log('PASS: migration backfill, general/sponsor/dewanyah lazy rollover, 17→18 catch-up, concurrent rollover, transactional rollback, scheduled reset and idempotence; synthetic local data only.');
 }finally{await db.$disconnect();}
})().catch(error=>{console.error(error);process.exitCode=1;});
