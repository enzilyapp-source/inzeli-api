import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { SupportService } from './support.service';
import { SupportMessageDto } from './support.dto';
import { ok } from '../common/api';

@Controller('support/conversations')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post()
  async create(
    @Body() dto: SupportMessageDto,
    @Headers('x-support-pilot') pilot?: string,
  ) {
    this.support.assertPilot(pilot);
    return ok(
      'Support conversation created',
      await this.support.create(dto.text),
    );
  }

  @Get(':id/messages')
  async messages(
    @Param('id') id: string,
    @Headers('authorization') auth?: string,
  ) {
    await this.support.assertVisitor(id, auth);
    return ok('Support messages', {
      messages: await this.support.messages(id),
    });
  }

  @Post(':id/messages')
  async add(
    @Param('id') id: string,
    @Body() dto: SupportMessageDto,
    @Headers('authorization') auth?: string,
  ) {
    await this.support.assertVisitor(id, auth);
    return ok(
      'Message accepted',
      await this.support.addVisitorMessage(id, dto.text),
    );
  }
}
