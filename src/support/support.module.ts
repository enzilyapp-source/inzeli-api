import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { SupportService } from './support.service';
import { SupportController } from './support.controller';
import { SupportMcpController } from './support.mcp.controller';
import { SupportAiService } from './support-ai.service';

@Module({
  controllers: [SupportController, SupportMcpController],
  providers: [SupportService, SupportAiService, PrismaService],
})
export class SupportModule {}
