import { PrismaService } from '../prisma.service';
import { phoneDeadlineExpired } from './social-expiry.service';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      passReqToCallback: true,
      secretOrKey: process.env.JWT_SECRET || 'dev-secret-change-me',
    });
  }
  async validate(req: any, payload: { sub: string; email: string }) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        phoneVerifiedAt: true,
        phoneVerificationDueAt: true,
      },
    });
    if (!user) throw new UnauthorizedException('ACCOUNT_NOT_FOUND');
    if (phoneDeadlineExpired(user)) {
      const path = (req.originalUrl ?? '').split('?')[0];
      const readStatus =
        (req.method === 'GET' &&
          ['/api/users/me', '/api/auth/me'].includes(path)) ||
        (req.method === 'POST' && path === '/api/auth/refresh') ||
        (req.method === 'DELETE' && path === '/api/users/me');
      const match =
        /^\/api\/rooms\/([^/]+)\/(result(?:\/vote)?|cancel|score-sheet(?:\/roster)?)$/.exec(
          path,
        );
      let finishing = false;
      if (
        match &&
        ((req.method === 'POST' &&
          ['result', 'result/vote', 'cancel'].includes(match[2])) ||
          (['GET', 'PUT'].includes(req.method) &&
            match[2].startsWith('score-sheet')))
      )
        finishing = !!(await this.prisma.room.findFirst({
          where: {
            code: match[1],
            status: { notIn: ['finished', 'cancelled'] },
            OR: [
              { hostUserId: user.id },
              { players: { some: { userId: user.id } } },
            ],
          },
          select: { code: true },
        }));
      if (!readStatus && !finishing)
        throw new UnauthorizedException('ACCOUNT_EXPIRED');
    }
    return { userId: user.id, email: user.email };
  }
}
