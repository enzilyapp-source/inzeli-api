import { SupportAiService } from './support-ai.service';

describe('automatic support boundary', () => {
  const before = { ...process.env };
  const originalFetch = global.fetch;
  let prisma: any, support: any, service: SupportAiService;
  beforeEach(() => {
    process.env.SUPPORT_AUTO_REPLY_ENABLED = 'true';
    process.env.OPENAI_API_KEY = 'fake-test-key-never-sent';
    process.env.SUPPORT_AI_MODEL = 'gpt-6.1-terra';
    prisma = {
      supportMessage: {
        findFirst: jest.fn(async () => ({
          id: 'm1',
          conversationId: 'c1',
          createdAt: new Date(),
        })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUnique: jest.fn(async () => null),
        count: jest.fn(async () => 1),
      },
      supportAiUsage: {
        upsert: jest.fn(),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      supportConversation: { update: jest.fn() },
      $transaction: jest.fn(async (fn) => fn(prisma)),
    };
    support = {
      assertEnabled: jest.fn(),
      messages: jest.fn(async () => [
        { role: 'user', text: 'How do I join a room?', createdAt: new Date(0) },
      ]),
      reply: jest.fn(),
    };
    service = new SupportAiService(prisma, support);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [
              { type: 'output_text', text: 'Use the room code or scan QR.' },
            ],
          },
        ],
      }),
    })) as any;
  });
  afterEach(() => {
    service.onModuleDestroy();
    process.env = { ...before };
    global.fetch = originalFetch;
  });
  it('uses redacted bounded history, no tools, no stored provider conversation', async () => {
    await service.tick();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, request] = (global.fetch as jest.Mock).mock.calls[0];
    const body = JSON.parse(request.body);
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(body.store).toBe(false);
    expect(body.tools).toBeUndefined();
    expect(body.max_output_tokens).toBe(400);
    expect(body.input).toEqual([
      { role: 'user', content: 'How do I join a room?' },
    ]);
    expect(support.reply).toHaveBeenCalledWith(
      'c1',
      'Use the room code or scan QR.',
      'm1',
    );
  });
  it('keeps saved questions pending and gives an honest fallback on provider failure', async () => {
    global.fetch = jest.fn(async () => ({ ok: false })) as any;
    await service.tick();
    expect(support.reply.mock.calls[0][1]).toContain('تعذر الرد الآلي');
    expect(prisma.supportConversation.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { pending: true },
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it('does not spend after durable daily limit or duplicate claim', async () => {
    prisma.supportAiUsage.updateMany.mockResolvedValue({ count: 0 });
    await service.tick();
    expect(global.fetch).not.toHaveBeenCalled();
    prisma.supportMessage.updateMany.mockResolvedValue({ count: 0 });
    support.reply.mockClear();
    await service.tick();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(support.reply).not.toHaveBeenCalled();
  });
  it('never starts paid requests when disabled or not configured', async () => {
    delete process.env.OPENAI_API_KEY;
    await service.tick();
    expect(prisma.supportMessage.findFirst).not.toHaveBeenCalled();
    process.env.OPENAI_API_KEY = 'fake';
    process.env.SUPPORT_AUTO_REPLY_ENABLED = 'false';
    await service.tick();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
