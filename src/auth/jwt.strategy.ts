import { PrismaService } from '../prisma.service';
import { phoneDeadlineExpired } from './social-expiry.service';
import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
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
    // Restrict only beginning play. Profile, OTP, help and finishing an
    // existing game remain accessible. Null deadlines mean legacy accounts.
    // Express route matching is case insensitive. Prefer the matched route so
    // encoded or differently cased URLs cannot bypass the play restriction.
    const routePath = typeof req.route?.path === 'string'
      ? req.route.path
      : (req.originalUrl ?? '').split('?')[0];
    const playPath = routePath.toLowerCase().replace(/\/$/, '');
    const beginsPlay =
      req.method === 'POST' &&
      (['/api/rooms', '/api/rooms/join', '/api/matches'].includes(playPath) ||
        /^\/api\/rooms\/[^/]+\/start$/.test(playPath));
    if (beginsPlay && user.phoneVerificationDueAt && !user.phoneVerifiedAt) {
      throw new ForbiddenException('PHONE_VERIFICATION_REQUIRED');
    }
    return { userId: user.id, email: user.email };
  }
}
