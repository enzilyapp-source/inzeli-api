import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { digest, matchesSecret, redactSupportText } from './support.security';

@Injectable()
export class SupportService {
  constructor(private readonly prisma: PrismaService) {}

  assertEnabled() {
    if (process.env.SUPPORT_BRIDGE_ENABLED !== 'true')
      throw new NotFoundException('SUPPORT_UNAVAILABLE');
    if ((process.env.SUPPORT_BRIDGE_KEY ?? '').length < 40)
      throw new ServiceUnavailableException('SUPPORT_UNAVAILABLE');
  }

  assertAgent(authorization?: string) {
    this.assertEnabled();
    const provided = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    if (!matchesSecret(provided, process.env.SUPPORT_BRIDGE_KEY ?? ''))
      throw new UnauthorizedException('SUPPORT_UNAUTHORIZED');
  }

  assertPilot(code?: string) {
    this.assertEnabled();
    // Optional owner-only pilot access; never ship a pilot code publicly.
    const expected = process.env.SUPPORT_PILOT_CODE;
    if (expected && !matchesSecret(code ?? '', expected))
      throw new UnauthorizedException('SUPPORT_PILOT_ONLY');
  }

  async create(text: string) {
    this.assertEnabled();
    if (!text.trim()) throw new BadRequestException('EMPTY_MESSAGE');
    const token = randomBytes(32).toString('hex');
    const row = await this.prisma.supportConversation.create({
      data: {
        tokenHash: digest(token),
        expiresAt: new Date(Date.now() + 7 * 86400000),
        messages: {
          create: { role: 'user', text: redactSupportText(text.trim()) },
        },
      },
      select: { id: true },
    });
    return { id: row.id, token };
  }

  async assertVisitor(id: string, authorization?: string) {
    this.assertEnabled();
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    const row = await this.prisma.supportConversation.findUnique({
      where: { id },
    });
    if (
      !token ||
      !row ||
      row.expiresAt <= new Date() ||
      !matchesSecret(digest(token), row.tokenHash)
    ) {
      throw new UnauthorizedException('SUPPORT_UNAUTHORIZED');
    }
    return row;
  }

  async messages(id: string) {
    const row = await this.prisma.supportConversation.findUnique({
      where: { id },
      select: { expiresAt: true },
    });
    if (!row || row.expiresAt <= new Date())
      throw new NotFoundException('SUPPORT_NOT_FOUND');
    return this.prisma.supportMessage.findMany({
      where: { conversationId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: { id: true, role: true, text: true, createdAt: true },
    });
  }

  async addVisitorMessage(id: string, text: string) {
    if (!text.trim()) throw new BadRequestException('EMPTY_MESSAGE');
    // Durable per-conversation quota; concurrent requests cannot exceed it.
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.supportConversation.updateMany({
        where: { id, messageCount: { lt: 50 }, expiresAt: { gt: new Date() } },
        data: {
          messageCount: { increment: 1 },
          pending: true,
          updatedAt: new Date(),
        },
      });
      if (!claimed.count)
        throw new BadRequestException('SUPPORT_MESSAGE_LIMIT');
      await tx.supportMessage.create({
        data: {
          conversationId: id,
          role: 'user',
          text: redactSupportText(text.trim()),
        },
      });
    });
    return { accepted: true };
  }

  async pending() {
    return this.prisma.supportConversation.findMany({
      where: { pending: true, expiresAt: { gt: new Date() } },
      orderBy: { updatedAt: 'asc' },
      take: 20,
      select: { id: true, createdAt: true, updatedAt: true },
    });
  }

  async reply(id: string, text: string, replyToMessageId: string) {
    if (!text.trim() || text.length > 1000)
      throw new BadRequestException('INVALID_REPLY');
    return this.prisma.$transaction(
      async (tx) => {
        const row = await tx.supportConversation.findUnique({
          where: { id },
          select: { expiresAt: true },
        });
        const message = await tx.supportMessage.findUnique({
          where: { id: replyToMessageId },
        });
        if (
          !row ||
          row.expiresAt <= new Date() ||
          message?.conversationId !== id ||
          message.role !== 'user'
        )
          throw new BadRequestException('INVALID_REPLY_TARGET');
        // One reply to a user message, including retries from the MCP client.
        const existing = await tx.supportMessage.findUnique({
          where: { replyToMessageId },
        });
        if (existing) return { accepted: true, duplicate: true };
        await tx.supportMessage.create({
          data: {
            conversationId: id,
            role: 'assistant',
            text: redactSupportText(text.trim()),
            replyToMessageId,
          },
        });
        const newest = await tx.supportMessage.findFirst({
          where: { conversationId: id, role: 'user' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        // A new visitor message arriving meanwhile must remain in the inbox.
        await tx.supportConversation.update({
          where: { id },
          data: { pending: newest?.id !== replyToMessageId },
        });
        return { accepted: true, duplicate: false };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
