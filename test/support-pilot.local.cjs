// Explicit opt-in only. Never run against a remote/production database.
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { SupportService } = require('../dist/support/support.service');
const { SupportAiService } = require('../dist/support/support-ai.service');
const url = new URL(process.env.DATABASE_URL || 'invalid:');
if (process.env.ALLOW_LOCAL_SUPPORT_TEST !== 'yes' || url.hostname !== '127.0.0.1' || url.port !== '55439' || !['/postgres', '/support_auto_pilot'].includes(url.pathname) || url.search) {
  throw new Error('Only the explicitly designated temporary local test database is allowed');
}
process.env.SUPPORT_BRIDGE_ENABLED = 'true';
process.env.SUPPORT_BRIDGE_KEY = 'isolated-local-test-key-not-for-production-xxxxxxxxxx';
const prisma = new PrismaClient();
(async () => {
  const service = new SupportService(prisma);
  const session = await service.create('OTP: 123456 help test@example.com');
  const initial = await service.messages(session.id);
  assert.equal(initial.length, 1);
  assert(!initial[0].text.includes('123456'));
  await assert.rejects(service.assertVisitor(session.id, 'Bearer not-the-owner'));
  await service.assertVisitor(session.id, `Bearer ${session.token}`);
  const first = initial[0].id;
  const concurrent = await Promise.allSettled([
    service.reply(session.id, 'Check the verification screen', first),
    service.reply(session.id, 'Check the verification screen', first),
  ]);
  assert(concurrent.some(r => r.status === 'fulfilled'));
  await service.reply(session.id, 'Retry must not create another reply', first);
  assert.equal((await service.messages(session.id)).filter(m => m.role === 'assistant').length, 1);
  await service.addVisitorMessage(session.id, 'Another question');
  assert((await service.pending()).some(c => c.id === session.id));
  // The provider is a local fake: this test cannot spend real API credits.
  process.env.SUPPORT_AUTO_REPLY_ENABLED = 'true';
  process.env.SUPPORT_AI_MODEL = 'fake-model';
  process.env.OPENAI_API_KEY = 'fake-local-key';
  let calls = 0;
  global.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'إجابة تجريبية' }] }] }) };
  };
  const ai1 = new SupportAiService(prisma, service);
  const ai2 = new SupportAiService(prisma, service);
  for (let n = 0; n < 5; n++) await Promise.all([ai1.tick(), ai2.tick()]);
  assert.equal(calls, 1);
  assert.equal((await service.messages(session.id)).filter(m => m.text === 'إجابة تجريبية').length, 1);
  const day = new Date().toISOString().slice(0, 10);
  await prisma.supportAiUsage.update({ where: { day }, data: { calls: 20 } });
  await service.addVisitorMessage(session.id, 'Budget exhausted test');
  await ai1.tick();
  assert.equal(calls, 1);
  assert((await service.pending()).some(c => c.id === session.id));
  const sentinel = await prisma.$queryRawUnsafe('SELECT value FROM support_pilot_existing_data WHERE id = 1');
  assert.equal(sentinel[0].value, 'keep-existing-data');
  await prisma.supportConversation.update({ where: { id: session.id }, data: { expiresAt: new Date(0) } });
  await assert.rejects(service.assertVisitor(session.id, `Bearer ${session.token}`));
  await assert.rejects(service.messages(session.id));
  console.log('Local PostgreSQL support pilot passed: isolation, redaction, concurrent AI claims/reply deduplication, durable call budget, expiry, existing-data sentinel. No real AI or OTP provider calls.');
})().catch(error => { console.error(error.name + ': local pilot failed'); process.exitCode = 1; }).finally(() => prisma.$disconnect());
