import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { SupportModule } from './support.module';
import { PrismaService } from '../prisma.service';

describe('support HTTP/MCP boundary (fake database only)', () => {
  let app: INestApplication;
  const before = { ...process.env };
  const key = 'pilot-support-key-not-a-real-secret-xxxxxxxxxxxx';
  let row: any;
  let messages: any[];
  beforeAll(async () => {
    process.env.SUPPORT_BRIDGE_ENABLED = 'true';
    process.env.SUPPORT_BRIDGE_KEY = key;
    const prisma: any = {
      supportConversation: {
        create: jest.fn(async ({ data }) => {
          row = { ...data, id: 'case1' };
          messages.push({
            ...data.messages.create,
            id: 'message1',
            createdAt: new Date(),
          });
          return { id: 'case1' };
        }),
        findUnique: jest.fn(async ({ where }) =>
          where.id === row?.id ? row : null,
        ),
        findMany: jest.fn(async () => (row ? [{ id: row.id }] : [])),
        update: jest.fn(async ({ data }) => Object.assign(row, data)),
      },
      supportMessage: {
        findMany: jest.fn(async () => messages),
        findUnique: jest.fn(async ({ where }) =>
          where.replyToMessageId
            ? messages.find(
                (m) => m.replyToMessageId === where.replyToMessageId,
              )
            : messages.find((m) => m.id === where.id),
        ),
        findFirst: jest.fn(async () =>
          messages.filter((m) => m.role === 'user').at(-1),
        ),
        create: jest.fn(async ({ data }) => {
          const message = { ...data, id: 'reply1', createdAt: new Date() };
          messages.push(message);
          return message;
        }),
      },
      $transaction: jest.fn(async (fn) => fn(prisma)),
    };
    const module = await Test.createTestingModule({ imports: [SupportModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
  });
  beforeEach(() => {
    row = null;
    messages = [];
  });
  afterAll(async () => {
    await app?.close();
    process.env = before;
  });

  it('delivers a support reply back to the originating visitor without account access', async () => {
    const opened = await request(app.getHttpServer())
      .post('/api/support/conversations')
      .send({ text: 'My OTP did not arrive' })
      .expect(201);
    const { id, token } = opened.body.data;
    messages[0].conversationId = id;
    await request(app.getHttpServer())
      .get(`/api/support/conversations/${id}/messages`)
      .set('Authorization', 'Bearer wrong-visitor')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/support/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      .expect(401);
    const reply = await request(app.getHttpServer())
      .post('/api/support/mcp')
      .set('Authorization', `Bearer ${key}`)
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'reply_to_support_conversation',
          arguments: {
            conversationId: id,
            replyToMessageId: 'message1',
            text: 'Please check your country code. Never share your OTP.',
          },
        },
      })
      .expect(201);
    expect(reply.body.result.isError).toBeUndefined();
    const viewed = await request(app.getHttpServer())
      .get(`/api/support/conversations/${id}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(viewed.body.data.messages.at(-1).text).toContain('country code');
    expect(JSON.stringify(viewed.body)).not.toContain(token);
    expect(JSON.stringify(reply.body)).not.toContain(token);
  });
  it('validates mobile input and does not accept arbitrary fields', async () => {
    await request(app.getHttpServer())
      .post('/api/support/conversations')
      .send({ text: 'help', phone: 'do-not-send' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/support/conversations')
      .send({ text: 'x'.repeat(501) })
      .expect(400);
    expect(row).toBeNull();
  });
});
