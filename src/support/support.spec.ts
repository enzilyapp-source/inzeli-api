import { SupportService } from './support.service';
import { SupportMcpController } from './support.mcp.controller';
import { digest, redactSupportText } from './support.security';

describe('isolated support bridge', () => {
  let prisma: any;
  let support: SupportService;
  const key = 'support-pilot-key-for-test-only-xxxxxxxxxxxxxx';
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env.SUPPORT_BRIDGE_ENABLED = 'true';
    process.env.SUPPORT_BRIDGE_KEY = key;
    prisma = {
      supportConversation: {
        create: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
      supportMessage: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(async (fn) => fn(prisma)),
    };
    support = new SupportService(prisma);
  });
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('is disabled by default before database access', async () => {
    delete process.env.SUPPORT_BRIDGE_ENABLED;
    await expect(support.create('Help')).rejects.toThrow('SUPPORT_UNAVAILABLE');
    expect(prisma.supportConversation.create).not.toHaveBeenCalled();
  });
  it('fails closed for missing/short bridge credentials', () => {
    process.env.SUPPORT_BRIDGE_KEY = 'short';
    expect(() => support.assertAgent('Bearer short')).toThrow(
      'SUPPORT_UNAVAILABLE',
    );
  });
  it('never accepts a general login token as the bridge key', () => {
    expect(() => support.assertAgent('Bearer login-token')).toThrow(
      'SUPPORT_UNAUTHORIZED',
    );
    expect(() => support.assertAgent(`Bearer ${key}`)).not.toThrow();
  });
  it('stores only the support capability hash and redacted text', async () => {
    prisma.supportConversation.create.mockResolvedValue({ id: 'case1' });
    const created = await support.create('OTP: 123456 email test@example.com');
    expect(created.token).toHaveLength(64);
    const data = prisma.supportConversation.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(digest(created.token));
    expect(JSON.stringify(data)).not.toContain(created.token);
    expect(data.messages.create.text).not.toMatch(/123456|test@example.com/);
  });
  it('rejects another visitor capability and expired conversations', async () => {
    prisma.supportConversation.findUnique.mockResolvedValue({
      tokenHash: digest('owner-token'),
      expiresAt: new Date(Date.now() + 10000),
    });
    await expect(
      support.assertVisitor('case1', 'Bearer other-token'),
    ).rejects.toThrow('SUPPORT_UNAUTHORIZED');
    await expect(
      support.assertVisitor('case1', 'Bearer owner-token'),
    ).resolves.toBeDefined();
    prisma.supportConversation.findUnique.mockResolvedValue({
      tokenHash: digest('owner-token'),
      expiresAt: new Date(0),
    });
    await expect(
      support.assertVisitor('case1', 'Bearer owner-token'),
    ).rejects.toThrow('SUPPORT_UNAUTHORIZED');
    await expect(support.messages('case1')).rejects.toThrow(
      'SUPPORT_NOT_FOUND',
    );
  });
  it('enforces the durable conversation quota before inserting a message', async () => {
    prisma.supportConversation.updateMany.mockResolvedValue({ count: 0 });
    await expect(support.addVisitorMessage('case1', 'hello')).rejects.toThrow(
      'SUPPORT_MESSAGE_LIMIT',
    );
    expect(prisma.supportMessage.create).not.toHaveBeenCalled();
  });
  it('deduplicates a retried reply and refuses cross-conversation replies', async () => {
    prisma.supportConversation.findUnique.mockResolvedValue({
      expiresAt: new Date(Date.now() + 10000),
    });
    prisma.supportMessage.findUnique.mockResolvedValueOnce({
      conversationId: 'case2',
      role: 'user',
    });
    await expect(support.reply('case1', 'hello', 'message1')).rejects.toThrow(
      'INVALID_REPLY_TARGET',
    );
    prisma.supportMessage.findUnique
      .mockResolvedValueOnce({ conversationId: 'case1', role: 'user' })
      .mockResolvedValueOnce({ id: 'already-replied' });
    await expect(support.reply('case1', 'hello', 'message1')).resolves.toEqual({
      accepted: true,
      duplicate: true,
    });
    expect(prisma.supportMessage.create).not.toHaveBeenCalled();
  });
  it('retains a pending new message when replying to an older message', async () => {
    prisma.supportConversation.findUnique.mockResolvedValue({
      expiresAt: new Date(Date.now() + 10000),
    });
    prisma.supportMessage.findUnique
      .mockResolvedValueOnce({ conversationId: 'case1', role: 'user' })
      .mockResolvedValueOnce(null);
    prisma.supportMessage.findFirst.mockResolvedValue({ id: 'newer-message' });
    await support.reply('case1', 'A helpful reply', 'message1');
    expect(prisma.supportConversation.update).toHaveBeenCalledWith({
      where: { id: 'case1' },
      data: { pending: true },
    });
    expect(prisma.$transaction.mock.calls[0][1]).toEqual({
      isolationLevel: 'Serializable',
    });
  });
  it('redacts Arabic OTPs, phones, JWTs and labelled secrets', () => {
    const cleaned = redactSupportText(
      '١٢٣٤٥٦ +96592292929 password: hunter2 eyJabc.def.ghi secret=abc123',
    );
    expect(cleaned).not.toMatch(/١٢٣٤٥٦|92292929|hunter2|eyJabc|abc123/);
  });

  function response() {
    const res: any = {
      json: jest.fn((x) => x),
      setHeader: jest.fn(),
      status: jest.fn(() => res),
      send: jest.fn(),
    };
    return res;
  }
  it('offers no OTP, account, arbitrary SQL or deployment tools over MCP', async () => {
    const res = response();
    const controller = new SupportMcpController(support);
    await controller.call(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      `Bearer ${key}`,
      res,
    );
    expect(res.json.mock.calls[0][0].result.tools.map((t) => t.name)).toEqual([
      'list_pending_support',
      'read_support_conversation',
      'reply_to_support_conversation',
    ]);
    const rejected = response();
    await controller.call(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'send_otp', arguments: {} },
      },
      `Bearer ${key}`,
      rejected,
    );
    expect(rejected.json.mock.calls[0][0].error.code).toBe(-32602);
  });
  it('rejects unknown fields before calling a support tool', async () => {
    const res = response();
    await new SupportMcpController(support).call(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'list_pending_support',
          arguments: { sql: 'anything' },
        },
      },
      `Bearer ${key}`,
      res,
    );
    expect(res.json.mock.calls[0][0].error.code).toBe(-32602);
    expect(prisma.supportConversation.findMany).not.toHaveBeenCalled();
  });
});
