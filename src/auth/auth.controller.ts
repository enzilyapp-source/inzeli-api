import {
  SocialChallengeDto,
  SocialAuthDto,
  RequestAccountPhoneDto,
  VerifyAccountPhoneDto,
} from './dto/social-auth.dto';
import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Req,
  Query,
  Param,
  Res,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RequestRegisterOtpDto } from './dto/request-register-otp.dto';
import { VerifyRegisterOtpDto } from './dto/verify-register-otp.dto';
import { RequestPasswordResetOtpDto } from './dto/request-password-reset-otp.dto';
import { ResetPasswordWithOtpDto } from './dto/reset-password-with-otp.dto';
import { AuthGuard } from '@nestjs/passport';
import { ok, err } from '../common/api';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('social/apple/callback')
  async appleCallback(@Body() body: any, @Res() res: any) {
    const state = typeof body.state === 'string' ? body.state : '';
    const challenge =
      state.length < 200 ? await this.auth.validateAppleCallback(state) : false;
    if (!challenge) return res.status(400).send('Invalid sign-in state');
    const values = new URLSearchParams();
    for (const key of ['state', 'code', 'id_token', 'error']) {
      if (typeof body[key] === 'string' && body[key].length < 16000)
        values.set(key, body[key]);
    }
    return res.redirect(
      303,
      'intent://callback?' +
        values.toString() +
        '#Intent;package=com.enzily.app;scheme=signinwithapple;end',
    );
  }

  @Post('social/challenge')
  async socialChallenge(@Body() dto: SocialChallengeDto) {
    return ok(
      'Social challenge',
      await this.auth.socialChallenge(dto.provider),
    );
  }
  @Post('social/login')
  async socialLogin(@Body() dto: SocialAuthDto) {
    return ok('Signed in', await this.auth.socialSignIn(dto));
  }
  @UseGuards(AuthGuard('jwt'))
  @Post('social/link')
  async socialLink(@Req() req: any, @Body() dto: SocialAuthDto) {
    return ok(
      'Account linked',
      await this.auth.socialSignIn(dto, req.user.userId),
    );
  }
  @UseGuards(AuthGuard('jwt'))
  @Post('phone/request-otp')
  async accountPhoneRequest(
    @Req() req: any,
    @Body() dto: RequestAccountPhoneDto,
  ) {
    return ok(
      'Phone OTP sent',
      await this.auth.requestAccountPhone(req.user.userId, dto.phone),
    );
  }
  @UseGuards(AuthGuard('jwt'))
  @Post('phone/verify-otp')
  async accountPhoneVerify(
    @Req() req: any,
    @Body() dto: VerifyAccountPhoneDto,
  ) {
    return ok(
      'Phone verified',
      await this.auth.verifyAccountPhone(
        req.user.userId,
        dto.requestId,
        dto.code,
      ),
    );
  }

  @Get('usernames/:username')
  async usernameAvailability(@Param('username') username: string) {
    try {
      return ok(
        'Username availability',
        await this.auth.usernameAvailability(username),
      );
    } catch (e: any) {
      const code = e?.response?.message || 'USERNAME_CHECK_FAILED';
      return err(code, code);
    }
  }

  // New clients must choose a handle; legacy routes remain compatible.
  @Post('register/v2/request-otp')
  async requestRegisterOtpV2(@Body() dto: RequestRegisterOtpDto) {
    try {
      return ok('OTP sent', await this.auth.requestRegisterOtp(dto, true));
    } catch (e: any) {
      const code = e?.response?.message || 'OTP_REQUEST_FAILED';
      return err(code, code);
    }
  }

  // New flow: request OTP with registration payload
  @Post('register/request-otp')
  async requestRegisterOtp(@Body() dto: RequestRegisterOtpDto) {
    try {
      return ok('OTP sent', await this.auth.requestRegisterOtp(dto));
    } catch (e: any) {
      const code = e?.response?.message || 'OTP_REQUEST_FAILED';
      return err(code, code);
    }
  }

  // New flow: verify OTP then create account
  @Post('register/verify-otp')
  async verifyRegisterOtp(@Body() dto: VerifyRegisterOtpDto) {
    try {
      return ok('Account created 🎉', await this.auth.verifyRegisterOtp(dto));
    } catch (e: any) {
      const code = e?.response?.message || 'OTP_VERIFY_FAILED';
      return err(code, code);
    }
  }

  // Legacy alias for older clients: behaves like request-otp.
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    try {
      return ok('OTP sent', await this.auth.requestRegisterOtp(dto));
    } catch (e: any) {
      const code = e?.response?.message || 'REGISTRATION_FAILED';
      return err(code, code);
    }
  }

  @Post('login')
  async login(@Body() dto: LoginDto) {
    try {
      return ok('Signed in ✅', await this.auth.login(dto));
    } catch (e: any) {
      const code = e?.response?.message || 'INVALID_CREDENTIALS';
      if (code === 'PHONE_NOT_VERIFIED') {
        return err('PHONE_NOT_VERIFIED', 'PHONE_NOT_VERIFIED');
      }
      return err('INVALID_CREDENTIALS', 'INVALID_CREDENTIALS');
    }
  }

  @Post('password/request-otp')
  async requestPasswordResetOtp(@Body() dto: RequestPasswordResetOtpDto) {
    try {
      return ok(
        'Password reset OTP sent',
        await this.auth.requestPasswordResetOtp(dto),
      );
    } catch (e: any) {
      const code = e?.response?.message || 'PASSWORD_RESET_REQUEST_FAILED';
      return err(code, code);
    }
  }

  @Post('password/reset')
  async resetPasswordWithOtp(@Body() dto: ResetPasswordWithOtpDto) {
    try {
      return ok('Password reset', await this.auth.resetPasswordWithOtp(dto));
    } catch (e: any) {
      const code = e?.response?.message || 'PASSWORD_RESET_FAILED';
      return err(code, code);
    }
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('refresh')
  async refresh(@Req() req: any) {
    return ok(
      'Session refreshed',
      await this.auth.refreshSession(req.user.userId),
    );
  }

  @Post('otp/status')
  async otpDeliveryStatus(@Body() body: any, @Query('secret') secret?: string) {
    try {
      return ok(
        'OTP delivery status received',
        await this.auth.handleOtpDeliveryStatus(body, secret),
      );
    } catch (e: any) {
      const code = e?.response?.message || 'OTP_STATUS_CALLBACK_FAILED';
      return err(code, code);
    }
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('me')
  async me(@Req() req: any) {
    return ok('Profile', await this.auth.getProfile(req.user.userId));
  }
}
//auth/auth.controller.ts
