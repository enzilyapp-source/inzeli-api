// Destructive checks are confined to a separately owned local test PostgreSQL instance.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const {JwtService}=require('@nestjs/jwt');
const {AuthService}=require('../dist/auth/auth.service');
const {JwtStrategy}=require('../dist/auth/jwt.strategy');
const {SocialExpiryService}=require('../dist/auth/social-expiry.service');
(async()=>{
 const url=new URL(process.env.DATABASE_URL||'');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55941');assert.equal(url.username,'enzily_test');
 const db=new PrismaClient();const oldFetch=global.fetch;
 global.fetch=async()=>{throw new Error('No external provider/network calls are allowed in this fixture');};
 try{
  const suffix=randomUUID();const make=(name,data={})=>db.user.create({data:{displayName:name,email:name+'-'+suffix+'@local.invalid',...data}});
  assert.equal(await db.user.count({where:{phoneVerificationDueAt:{not:null}}}),0,'Legacy migration must not assign deadlines');
  const legacy=await make('legacy',{createdAt:new Date('2019-01-01'),creditBalance:123});
  await db.userGameWallet.create({data:{userId:legacy.id,gameId:'كوت',pearls:13}});
  const pending=await make('pending',{phoneVerificationDueAt:new Date(Date.now()+7*86400000)});
  const expired=await make('expired',{phoneVerificationDueAt:new Date(0)});
  const verified=await make('verified',{phoneVerificationDueAt:new Date(0),phoneVerifiedAt:new Date()});
  await db.socialIdentity.create({data:{provider:'google',subject:'fixture-'+suffix,userId:expired.id,clientId:'fixture'}});
  const service=new AuthService(db,new JwtService({secret:'fixture-only-local-key'}));
  let deliveredCode;
  service.sendOtpWithFallback=async(phone,email,code)=>{deliveredCode=code;return {channel:'sms'};};
  const phone='+96555'+Math.floor(100000+Math.random()*899999);
  const request=await service.requestAccountPhone(pending.id,phone);assert.equal(typeof deliveredCode,'string');
  let row=await db.user.findUnique({where:{id:pending.id}});assert.equal(row.phone,null);assert.equal(row.phoneVerifiedAt,null);
  await assert.rejects(service.verifyAccountPhone(legacy.id,request.requestId,deliveredCode),/OTP_NOT_FOUND/);
  const session=await service.verifyAccountPhone(pending.id,request.requestId,deliveredCode);assert.equal(typeof session.token,'string');
  row=await db.user.findUnique({where:{id:pending.id}});assert.equal(row.phone,phone);assert(row.phoneVerifiedAt);assert.equal(row.phoneVerificationDueAt,null);
  await assert.rejects(service.verifyAccountPhone(pending.id,request.requestId,deliveredCode),/OTP_NOT_FOUND/);
  const room=await db.room.create({data:{code:'SF'+suffix.slice(0,6),gameId:'كوت',hostUserId:expired.id,status:'running'}});
  const jwt=new JwtStrategy(db);await assert.rejects(jwt.validate({method:'POST',originalUrl:'/api/rooms'},{sub:expired.id,email:expired.email}),/ACCOUNT_EXPIRED/);
  assert.equal((await jwt.validate({method:'POST',originalUrl:'/api/rooms/'+room.code+'/result'},{sub:expired.id,email:expired.email})).userId,expired.id);
  const cleanup=new SocialExpiryService(db);await cleanup.run();assert(await db.user.findUnique({where:{id:expired.id}}),'Open room must defer deletion');
  await db.room.update({where:{code:room.code},data:{status:'finished'}});await cleanup.run();
  assert.equal(await db.user.findUnique({where:{id:expired.id}}),null);assert.equal(await db.socialIdentity.count({where:{userId:expired.id}}),0);
  await assert.rejects(jwt.validate({method:'GET',originalUrl:'/api/users/me'},{sub:expired.id,email:expired.email}),/ACCOUNT_NOT_FOUND/);
  assert(await db.user.findUnique({where:{id:verified.id}}));assert(await db.user.findUnique({where:{id:pending.id}}));
  row=await db.user.findUnique({where:{id:legacy.id}});assert.equal(row.creditBalance,123);assert.equal(row.phoneVerificationDueAt,null);
  assert.equal((await db.userGameWallet.findUnique({where:{userId_gameId:{userId:legacy.id,gameId:'كوت'}}})).pearls,13);
  await cleanup.run();assert(await db.user.findUnique({where:{id:legacy.id}}));
  console.log('PASS: additive migration preserves legacy users; phone OTP ownership/replay/deadline clearing; expiry access checks; open-game deferral; permanent deletion and identity cascade; legacy/verified balances unchanged. No SMS or external identity calls made.');
 }finally{global.fetch=oldFetch;await db.$disconnect();}
})().catch(e=>{console.error(e);process.exitCode=1;});
