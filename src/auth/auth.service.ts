import { normalizeUsername, legacyUsername, usernameWriteError } from '../common/username';
// src/auth/auth.service.ts
import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { LoginDto } from './dto/login.dto';
import { RequestRegisterOtpDto } from './dto/request-register-otp.dto';
import { VerifyRegisterOtpDto } from './dto/verify-register-otp.dto';
import { RequestPasswordResetOtpDto } from './dto/request-password-reset-otp.dto';
import { ResetPasswordWithOtpDto } from './dto/reset-password-with-otp.dto';
import {
  ensureAllGameBadgeScores,
  ensureAllGameWallets,
} from '../common/pearls';
import { badgeSnapshot } from '../common/badges';
import { createHmac, randomInt, randomBytes } from 'crypto';
import {SocialProvider, socialEnabled, nonceHash, verifySocialToken, exchangeAppleCode} from './social-provider';
import {SocialAuthDto} from './dto/social-auth.dto';

const REGISTER_OTP_PURPOSE = 'register';
const PASSWORD_RESET_OTP_PURPOSE = 'password_reset';

type RegisterOtpPayload = {
  username?: string;
  email: string;
  displayName: string;
  phone: string;
  passwordHash: string;
  birthDate?: string;
};

type OtpDeliveryChannel = 'sms' | 'whatsapp' | 'call' | 'email';
type OtpProvider = 'twilio' | 'infobip';
type OtpVerifier = 'local' | 'twilio_verify';

type OtpSendResult = {
  channel: OtpDeliveryChannel;
  sid?: string;
  status?: string;
  verifier?: OtpVerifier;
};

function isBcryptHash(s: string) {
  return (
    typeof s === 'string' && (s.startsWith('$2a$') || s.startsWith('$2b$'))
  );
}

function csvToSet(raw: string | undefined, fallback: string[] = []) {
  const src = (raw ?? '').trim();
  if (!src) return new Set(fallback.map((x) => x.trim().toLowerCase()));
  return new Set(
    src
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x.length > 0),
  );
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
  ) {}

  private normalizeEmail(email: string) {
    return email.toLowerCase().trim();
  }

  private normalizeDisplayName(displayName: string) {
    const clean = displayName.trim();
    if (!clean) throw new BadRequestException('DISPLAY_NAME_REQUIRED');
    return clean.slice(0, 40);
  }

  private normalizePhone(rawPhone: string) {
    let s = (rawPhone ?? '').trim();
    if (!s) throw new BadRequestException('PHONE_REQUIRED');

    s = s.replace(/[\s-]/g, '');
    if (s.startsWith('00')) s = `+${s.slice(2)}`;

    if (s.startsWith('+')) {
      const digits = s.slice(1).replace(/\D/g, '');
      s = `+${digits}`;
    } else {
      const digits = s.replace(/\D/g, '');
      if (!digits) throw new BadRequestException('INVALID_PHONE');

      if (digits.startsWith('965') && digits.length === 11) {
        s = `+${digits}`;
      } else if (digits.length === 8) {
        // default local Kuwait format
        s = `+965${digits}`;
      } else {
        s = `+${digits}`;
      }
    }

    if (!/^\+[1-9]\d{7,14}$/.test(s)) {
      throw new BadRequestException('INVALID_PHONE');
    }
    return s;
  }

  private otpTtlSec() {
    const parsed = Number(process.env.AUTH_OTP_TTL_SEC ?? 300);
    if (!Number.isFinite(parsed)) return 300;
    return Math.min(900, Math.max(60, Math.trunc(parsed)));
  }

  private otpMaxAttempts() {
    const parsed = Number(process.env.AUTH_OTP_MAX_ATTEMPTS ?? 5);
    if (!Number.isFinite(parsed)) return 5;
    return Math.min(10, Math.max(3, Math.trunc(parsed)));
  }

  private otpRateWindowSec() {
    const parsed = Number(process.env.AUTH_OTP_RATE_WINDOW_SEC ?? 45);
    if (!Number.isFinite(parsed)) return 45;
    return Math.min(300, Math.max(15, Math.trunc(parsed)));
  }

  private otpHashSecret() {
    return process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || 'dev-otp';
  }

  private otpProvider(): OtpProvider {
    return process.env.OTP_PROVIDER?.trim().toLowerCase() === 'infobip'
      ? 'infobip'
      : 'twilio';
  }

  private normalizeOtpChannel(channel?: string): 'sms' | 'call' | 'email' {
    const clean = channel?.trim().toLowerCase();
    if (clean === 'call' || clean === 'email') return clean;
    return 'sms';
  }

  private hashOtp(phone: string, purpose: string, code: string) {
    return createHmac('sha256', this.otpHashSecret())
      .update(`${phone}:${purpose}:${code}`)
      .digest('hex');
  }

  private generateOtpCode() {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private testAccountEmails() {
    return csvToSet(process.env.AUTH_TEST_ACCOUNT_EMAILS, [
      'review@enzily.app',
      'review@inzeli.app',
      'test1@test.com',
      'test2@test.com',
      'test3@test.com',
      'test4@test.com',
    ]);
  }

  private testAccountPhones() {
    return csvToSet(process.env.AUTH_TEST_ACCOUNT_PHONES);
  }

  private isTestRegistrationCandidate(email: string, phone: string) {
    const byEmail = this.testAccountEmails().has(email.toLowerCase());
    const byPhone = this.testAccountPhones().has(phone.toLowerCase());
    return byEmail || byPhone;
  }

  private twilioCredentials() {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    if (!sid || !token) {
      throw new BadRequestException('OTP_PROVIDER_NOT_CONFIGURED');
    }
    return { sid, token };
  }

  private twilioVerifyServiceSid() {
    return process.env.TWILIO_VERIFY_SERVICE_SID?.trim() || '';
  }

  private twilioVerifyConfigured() {
    return !!(
      process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      this.twilioVerifyServiceSid()
    );
  }

  private otpFromEmail() {
    return process.env.OTP_FROM_EMAIL?.trim() || 'noreply@enzily.com';
  }

  private resendApiKey() {
    return process.env.RESEND_API_KEY?.trim() || '';
  }

  private infobipBaseUrl() {
    const raw = process.env.INFOBIP_BASE_URL?.trim();
    return raw ? raw.replace(/\/+$/, '') : '';
  }

  private infobipApiKey() {
    return process.env.INFOBIP_API_KEY?.trim() || '';
  }

  private infobipSmsSender() {
    return process.env.INFOBIP_SMS_SENDER?.trim() || '';
  }

  private infobipOtpConfigured() {
    return !!(
      this.infobipBaseUrl() &&
      this.infobipApiKey() &&
      this.infobipSmsSender()
    );
  }

  private twilioStatusCallbackUrl() {
    const explicit = process.env.TWILIO_STATUS_CALLBACK_URL?.trim();
    if (explicit) return explicit;

    const publicBase = (
      process.env.PUBLIC_API_BASE_URL ||
      process.env.API_PUBLIC_BASE_URL ||
      ''
    ).trim();
    if (!publicBase) return undefined;

    const base = publicBase.replace(/\/+$/, '');
    const url = `${base}/api/auth/otp/status`;
    const secret = process.env.TWILIO_STATUS_CALLBACK_SECRET?.trim();
    return secret ? `${url}?secret=${encodeURIComponent(secret)}` : url;
  }

  private whatsappFrom() {
    const raw = process.env.TWILIO_WHATSAPP_FROM?.trim();
    if (!raw) return '';
    return raw.startsWith('whatsapp:') ? raw : `whatsapp:${raw}`;
  }

  private whatsappContentVariables(code: string) {
    const raw = process.env.TWILIO_WHATSAPP_CONTENT_VARIABLES?.trim();
    if (!raw) return { '1': code };
    try {
      return JSON.parse(raw.replace(/\{\{CODE\}\}/g, code)) as Record<
        string,
        string
      >;
    } catch {
      return { '1': code };
    }
  }

  private whatsappOtpConfigured() {
    if (!this.whatsappFrom()) return false;
    if (process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim()) return true;
    return process.env.TWILIO_WHATSAPP_ALLOW_FREEFORM === 'true';
  }

  private otpPreferWhatsapp() {
    return process.env.OTP_PREFER_WHATSAPP === 'true';
  }

  private async sendTwilioMessage(
    channel: OtpDeliveryChannel,
    body: URLSearchParams,
  ): Promise<OtpSendResult> {
    const { sid, token } = this.twilioCredentials();
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString(
            'base64',
          )}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      },
    );

    const raw = await response.text();
    let parsed: any = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      console.error('OTP_SEND_FAILED', channel, response.status, raw);
      throw new BadRequestException('OTP_SEND_FAILED');
    }

    return {
      channel,
      sid: typeof parsed?.sid === 'string' ? parsed.sid : undefined,
      status: typeof parsed?.status === 'string' ? parsed.status : undefined,
    };
  }

  private async sendOtpTwilioVerify(
    phone: string,
    channel: 'sms' | 'call',
  ): Promise<OtpSendResult> {
    const serviceSid = this.twilioVerifyServiceSid();
    if (!serviceSid) throw new BadRequestException('OTP_VERIFY_NOT_CONFIGURED');

    const { sid, token } = this.twilioCredentials();
    const params = new URLSearchParams({
      To: phone,
      Channel: channel,
      Locale: 'ar',
    });

    const response = await fetch(
      `https://verify.twilio.com/v2/Services/${serviceSid}/Verifications`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString(
            'base64',
          )}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      },
    );

    const raw = await response.text();
    let parsed: any = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      console.error('OTP_VERIFY_SEND_FAILED', channel, response.status, raw);
      throw new BadRequestException(
        channel === 'call' ? 'OTP_CALL_SEND_FAILED' : 'OTP_SEND_FAILED',
      );
    }

    return {
      channel,
      sid: typeof parsed?.sid === 'string' ? parsed.sid : undefined,
      status: typeof parsed?.status === 'string' ? parsed.status : undefined,
      verifier: 'twilio_verify',
    };
  }

  private async checkTwilioVerifyCode(phone: string, code: string) {
    const serviceSid = this.twilioVerifyServiceSid();
    if (!serviceSid) throw new BadRequestException('OTP_VERIFY_NOT_CONFIGURED');

    const { sid, token } = this.twilioCredentials();
    const params = new URLSearchParams({
      To: phone,
      Code: code,
    });

    const response = await fetch(
      `https://verify.twilio.com/v2/Services/${serviceSid}/VerificationCheck`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString(
            'base64',
          )}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      },
    );

    const raw = await response.text();
    let parsed: any = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      console.error('OTP_VERIFY_CHECK_FAILED', response.status, raw);
      return false;
    }

    return parsed?.status === 'approved' || parsed?.valid === true;
  }

  private async sendOtpEmail(email: string, code: string) {
    const apiKey = this.resendApiKey();
    const fromEmail = this.otpFromEmail();
    if (!apiKey || !fromEmail) {
      throw new BadRequestException('OTP_EMAIL_NOT_CONFIGURED');
    }

    const minutes = Math.max(1, Math.round(this.otpTtlSec() / 60));
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `Enzily <${fromEmail}>`,
        to: [email],
        subject: 'رمز تحقق إنزلي',
        text: `رمز تحقق إنزلي: ${code}\nصالح لمدة ${minutes} دقائق.`,
      }),
    });

    const raw = await response.text();
    let parsed: any = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      console.error('OTP_EMAIL_SEND_FAILED', response.status, raw);
      throw new BadRequestException('OTP_EMAIL_SEND_FAILED');
    }

    return {
      channel: 'email' as const,
      sid: typeof parsed?.id === 'string' ? parsed.id : undefined,
      status: 'sent',
    };
  }

  private async sendOtpSms(phone: string, code: string) {
    const from = process.env.TWILIO_FROM_NUMBER;
    if (!from) throw new BadRequestException('OTP_PROVIDER_NOT_CONFIGURED');
    const minutes = Math.max(1, Math.round(this.otpTtlSec() / 60));
    const body = `Inzeli verification code: ${code}. Valid for ${minutes} minute(s).`;
    const params = new URLSearchParams({
      To: phone,
      From: from,
      Body: body,
    });
    const callbackUrl = this.twilioStatusCallbackUrl();
    if (callbackUrl) params.set('StatusCallback', callbackUrl);

    return this.sendTwilioMessage('sms', params);
  }

  private async sendOtpInfobipSms(phone: string, code: string) {
    const baseUrl = this.infobipBaseUrl();
    const apiKey = this.infobipApiKey();
    const sender = this.infobipSmsSender();

    if (!baseUrl || !apiKey || !sender) {
      throw new BadRequestException('OTP_PROVIDER_NOT_CONFIGURED');
    }

    const minutes = Math.max(1, Math.round(this.otpTtlSec() / 60));
    const response = await fetch(`${baseUrl}/sms/2/text/advanced`, {
      method: 'POST',
      headers: {
        Authorization: `App ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            from: sender,
            destinations: [{ to: phone }],
            text: `Inzeli verification code: ${code}. Valid for ${minutes} minute(s).`,
          },
        ],
      }),
    });

    const raw = await response.text();
    let parsed: any = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      console.error('OTP_SEND_FAILED', 'infobip', response.status, raw);
      throw new BadRequestException('OTP_SEND_FAILED');
    }

    const first = Array.isArray(parsed?.messages) ? parsed.messages[0] : null;
    return {
      channel: 'sms' as const,
      sid: typeof first?.messageId === 'string' ? first.messageId : undefined,
      status:
        typeof first?.status?.name === 'string'
          ? first.status.name
          : typeof first?.status?.description === 'string'
            ? first.status.description
            : undefined,
    };
  }

  private async sendOtpWhatsapp(phone: string, code: string) {
    const from = this.whatsappFrom();
    if (!from) throw new BadRequestException('OTP_WHATSAPP_NOT_CONFIGURED');

    const contentSid = process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim();
    const allowFreeform = process.env.TWILIO_WHATSAPP_ALLOW_FREEFORM === 'true';
    if (!contentSid && !allowFreeform) {
      throw new BadRequestException('OTP_WHATSAPP_NOT_CONFIGURED');
    }

    const params = new URLSearchParams({
      To: `whatsapp:${phone}`,
      From: from,
    });

    if (contentSid) {
      params.set('ContentSid', contentSid);
      params.set(
        'ContentVariables',
        JSON.stringify(this.whatsappContentVariables(code)),
      );
    } else {
      const minutes = Math.max(1, Math.round(this.otpTtlSec() / 60));
      params.set(
        'Body',
        `Inzeli verification code: ${code}. Valid for ${minutes} minute(s).`,
      );
    }

    const callbackUrl = this.twilioStatusCallbackUrl();
    if (callbackUrl) params.set('StatusCallback', callbackUrl);

    return this.sendTwilioMessage('whatsapp', params);
  }

  private async recordOtpDelivery(challengeId: string, result: OtpSendResult) {
    await this.prisma.authOtpDelivery
      .create({
        data: {
          challengeId,
          channel: result.channel,
          messageSid: result.sid,
          status: result.status,
        },
      })
      .catch((e) => console.error('OTP_DELIVERY_RECORD_FAILED', e));
  }

  private async sendOtpWithFallback(
    phone: string,
    email: string,
    code: string,
    challengeId: string,
    requestedChannel: 'sms' | 'call' | 'email' = 'sms',
  ) {
    if (requestedChannel === 'email') {
      try {
        const emailResult = await this.sendOtpEmail(email, code);
        await this.recordOtpDelivery(challengeId, emailResult);
        return emailResult;
      } catch (e) {
        console.error('OTP_EMAIL_FAILED_TRY_SMS', e);
        if (phone && this.twilioVerifyConfigured()) {
          const sms = await this.sendOtpTwilioVerify(phone, 'sms');
          await this.recordOtpDelivery(challengeId, sms);
          return sms;
        }
        throw e;
      }
    }

    if (requestedChannel === 'call') {
      try {
        const call = await this.sendOtpTwilioVerify(phone, 'call');
        await this.recordOtpDelivery(challengeId, call);
        return call;
      } catch (e) {
        console.error('OTP_CALL_FAILED_TRY_SMS', e);
        if (this.twilioVerifyConfigured()) {
          const sms = await this.sendOtpTwilioVerify(phone, 'sms');
          await this.recordOtpDelivery(challengeId, sms);
          return sms;
        }
        throw e;
      }
    }

    if (this.twilioVerifyConfigured()) {
      const sms = await this.sendOtpTwilioVerify(phone, 'sms');
      await this.recordOtpDelivery(challengeId, sms);
      return sms;
    }

    if (this.otpProvider() === 'infobip') {
      let infobipFailed = false;

      if (this.infobipOtpConfigured()) {
        try {
          const sms = await this.sendOtpInfobipSms(phone, code);
          await this.recordOtpDelivery(challengeId, sms);
          return sms;
        } catch (e) {
          infobipFailed = true;
          console.error('OTP_INFOBIP_FAILED_TRY_TWILIO', e);
        }
      }

      if (process.env.TWILIO_FROM_NUMBER) {
        try {
          const sms = await this.sendOtpSms(phone, code);
          await this.recordOtpDelivery(challengeId, sms);
          return sms;
        } catch (e) {
          console.error('OTP_TWILIO_SMS_FAILED_AFTER_INFOBIP', e);
        }
      }

      throw new BadRequestException(
        infobipFailed ? 'OTP_SEND_FAILED' : 'OTP_PROVIDER_NOT_CONFIGURED',
      );
    }

    let smsFailed = false;
    let whatsappFailed = false;

    if (this.otpPreferWhatsapp() && this.whatsappOtpConfigured()) {
      try {
        const whatsapp = await this.sendOtpWhatsapp(phone, code);
        await this.recordOtpDelivery(challengeId, whatsapp);
        return whatsapp;
      } catch (e) {
        whatsappFailed = true;
        console.error('OTP_WHATSAPP_FAILED_TRY_SMS', e);
      }
    }

    if (process.env.TWILIO_FROM_NUMBER) {
      try {
        const sms = await this.sendOtpSms(phone, code);
        await this.recordOtpDelivery(challengeId, sms);
        return sms;
      } catch (e) {
        smsFailed = true;
        console.error('OTP_SMS_FAILED_TRY_WHATSAPP', e);
      }
    }

    if (this.whatsappOtpConfigured()) {
      const whatsapp = await this.sendOtpWhatsapp(phone, code);
      await this.recordOtpDelivery(challengeId, whatsapp);
      return whatsapp;
    }

    throw new BadRequestException(
      smsFailed || whatsappFailed
        ? 'OTP_SEND_FAILED'
        : 'OTP_PROVIDER_NOT_CONFIGURED',
    );
  }

  // نحول المستخدم لشكل آمن ومتوافق مع Flutter
  private toSafeUser(
    user: any,
    extras?: {
      pearls?: number;
      gamePearls?: Record<string, number>;
      gameBadgeProgress?: Record<string, number>;
      badges?: any[];
      badgeCounts?: Record<string, number>;
      bestBadge?: any;
    },
  ) {
    const pearls = extras?.pearls ?? user.pearls ?? user.creditPoints ?? 0;
    return {
      id: user.id,
      publicId: user.publicId ?? null,
      username: user.username ?? null,
      email: user.email,
      phone: user.phone ?? null,
      phoneVerifiedAt: user.phoneVerifiedAt ?? null,
      phoneVerificationDueAt: user.phoneVerificationDueAt ?? null,
      isTestAccount: user.isTestAccount ?? false,
      displayName: user.displayName,
      permanentScore: user.permanentScore ?? 0,
      // Flutter يتوقع "creditPoints" → نربطه بالـ pearls من الداتا بيز
      creditPoints: pearls,
      pearls,
      creditBalance: user.creditBalance ?? 0,
      vipUntil: user.vipUntil ?? null,
      themeId: user.themeId ?? null,
      frameId: user.frameId ?? null,
      cardId: user.cardId ?? null,
      avatarBase64: user.avatarBase64 ?? null,
      avatarPath: user.avatarPath ?? null,
      ...(extras?.gamePearls ? { gamePearls: extras.gamePearls } : {}),
      ...(extras?.gameBadgeProgress
        ? { gameBadgeProgress: extras.gameBadgeProgress }
        : {}),
      ...(extras?.badges ? { badges: extras.badges } : {}),
      ...(extras?.badgeCounts ? { badgeCounts: extras.badgeCounts } : {}),
      ...(extras?.bestBadge ? { bestBadge: extras.bestBadge } : {}),
    };
  }

  private async loadPearlsSnapshot(userId: string) {
    const gamePearls = await ensureAllGameWallets(this.prisma, userId);
    const gameBadgeProgress = await ensureAllGameBadgeScores(
      this.prisma,
      userId,
      gamePearls,
    );
    const values = Object.values(gamePearls ?? {});
    const pearls = values.length ? Math.max(...values) : 0;
    const badges = await badgeSnapshot(this.prisma, userId);
    return { pearls, gamePearls, gameBadgeProgress, ...badges };
  }

  private async assertEmailPhoneAvailable(email: string, phone: string) {
    const existsByEmail = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existsByEmail) throw new BadRequestException('EMAIL_EXISTS');

    const existsByPhone = await this.prisma.user.findFirst({
      where: { phone },
      select: { id: true },
    });
    if (existsByPhone) throw new BadRequestException('PHONE_EXISTS');
  }

  private async createUserAndToken(
    payload: RegisterOtpPayload,
    isTestAccount: boolean,
  ) {
    const user = await this.prisma.user.create({
      data: {
        username: payload.username ?? legacyUsername(),
        email: payload.email,
        phone: payload.phone,
        phoneVerifiedAt: new Date(),
        isTestAccount,
        displayName: payload.displayName,
        passwordHash: payload.passwordHash,
        ...(payload.birthDate
          ? { birthDate: new Date(payload.birthDate) }
          : {}),
      },
    }).catch(error => { throw usernameWriteError(error); });

    const pearlsSnapshot = await this.loadPearlsSnapshot(user.id);
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email });

    return {
      user: this.toSafeUser(
        { ...user, pearls: pearlsSnapshot.pearls },
        pearlsSnapshot,
      ),
      token,
    };
  }

  private async createAuthSession(user: any) {
    const pearlsSnapshot = await this.loadPearlsSnapshot(user.id);
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email });

    return {
      user: this.toSafeUser(
        { ...user, pearls: pearlsSnapshot.pearls },
        pearlsSnapshot,
      ),
      token,
    };
  }

  async validateAppleCallback(id:string){
    const row=await this.prisma.authOtpChallenge.findUnique({where:{id}});
    return !!row&&!row.usedAt&&row.purpose==='social:apple'&&row.expiresAt.getTime()>Date.now();
  }
  async socialChallenge(provider: SocialProvider) {
    if (!socialEnabled(provider)) throw new BadRequestException('SOCIAL_CONFIG_MISSING');
    const nonce = randomBytes(32).toString('base64url');
    const row = await this.prisma.authOtpChallenge.create({data:{phone:'social:'+randomBytes(16).toString('hex'),purpose:'social:'+provider,codeHash:nonceHash(nonce),expiresAt:new Date(Date.now()+300000)}});
    return {challengeId:row.id,nonce};
  }

  async socialSignIn(dto: SocialAuthDto, linkUserId?: string) {
    const challenge=await this.prisma.authOtpChallenge.findUnique({where:{id:dto.challengeId}});
    if(!challenge||challenge.usedAt||challenge.expiresAt.getTime()<=Date.now()||challenge.purpose!=='social:'+dto.provider) throw new BadRequestException('SOCIAL_CHALLENGE_EXPIRED');
    const claims=await verifySocialToken(dto.provider,dto.idToken,dto.provider==='apple'?challenge.codeHash:undefined);
    let existing=await this.prisma.socialIdentity.findUnique({where:{provider_subject:{provider:dto.provider,subject:claims.sub}},include:{user:true}});
    if(linkUserId&&existing&&existing.userId!==linkUserId)throw new BadRequestException('IDENTITY_IN_USE');
    const owner=linkUserId?await this.prisma.user.findUnique({where:{id:linkUserId}}):existing?.user;
    if(owner?.phoneVerificationDueAt&&!owner.phoneVerifiedAt&&owner.phoneVerificationDueAt.getTime()<=Date.now())throw new UnauthorizedException('ACCOUNT_EXPIRED');
    if(linkUserId&&!owner)throw new UnauthorizedException('ACCOUNT_NOT_FOUND');
    if(!owner){
      if(await this.prisma.user.findUnique({where:{email:claims.email.toLowerCase()}}))throw new BadRequestException('ACCOUNT_LINK_REQUIRED');
      if(!dto.username)throw new BadRequestException('USERNAME_REQUIRED');
      if(!dto.acceptPhoneDeadline)throw new BadRequestException('PHONE_DEADLINE_CONSENT_REQUIRED');
    }
    const username=!owner?normalizeUsername(dto.username):undefined;
    if(username&&await this.prisma.user.findUnique({where:{username},select:{id:true}}))throw new BadRequestException('USERNAME_TAKEN');
    let encrypted:string|undefined;
    const clientId=Array.isArray(claims.aud)?claims.aud[0]:claims.aud;
    if(dto.provider==='apple'){
      if(!dto.authorizationCode)throw new BadRequestException('APPLE_CODE_REQUIRED');
      const exchange=await exchangeAppleCode(clientId,dto.authorizationCode);
      const checked=await verifySocialToken('apple',exchange.idToken,challenge.codeHash);
      if(checked.sub!==claims.sub)throw new UnauthorizedException('SOCIAL_TOKEN_INVALID');encrypted=exchange.encrypted;
    }
    const user=await this.prisma.$transaction(async tx=>{
      const used=await tx.authOtpChallenge.updateMany({where:{id:challenge.id,usedAt:null,expiresAt:{gt:new Date()}},data:{usedAt:new Date()}});
      if(used.count!==1)throw new BadRequestException('SOCIAL_CHALLENGE_EXPIRED');
      const current=owner??await tx.user.create({data:{email:claims.email.toLowerCase(),displayName:this.normalizeDisplayName(dto.displayName||claims.name||'لاعب إنزلي'),username,phoneVerificationDueAt:new Date(Date.now()+7*86400000)}});
      if(existing){if(encrypted)await tx.socialIdentity.update({where:{id:existing.id},data:{refreshTokenEncrypted:encrypted,clientId}});}
      else await tx.socialIdentity.create({data:{userId:current.id,provider:dto.provider,subject:claims.sub,clientId,refreshTokenEncrypted:encrypted}});
      return current;
    });
    return this.createAuthSession(user);
  }

  async requestAccountPhone(userId:string,rawPhone:string) {
    const user=await this.prisma.user.findUnique({where:{id:userId}});
    if(!user)throw new UnauthorizedException('ACCOUNT_NOT_FOUND');
    if(user.phoneVerificationDueAt&&!user.phoneVerifiedAt&&user.phoneVerificationDueAt.getTime()<=Date.now())throw new UnauthorizedException('ACCOUNT_EXPIRED');
    const phone=this.normalizePhone(rawPhone),purpose='account-phone:'+userId;
    const owner=await this.prisma.user.findUnique({where:{phone},select:{id:true}});if(owner&&owner.id!==userId)throw new BadRequestException('PHONE_EXISTS');
    if(await this.prisma.authOtpChallenge.findFirst({where:{purpose,createdAt:{gte:new Date(Date.now()-this.otpRateWindowSec()*1000)}}}))throw new BadRequestException('OTP_RATE_LIMIT');
    const code=this.generateOtpCode();
    const row=await this.prisma.authOtpChallenge.create({data:{phone,purpose,codeHash:this.hashOtp(phone,purpose,code),expiresAt:new Date(Date.now()+this.otpTtlSec()*1000),maxAttempts:this.otpMaxAttempts(),payload:{userId}}});
    try {
      const delivery=await this.sendOtpWithFallback(phone,user.email,code,row.id,'sms');
      if(delivery.channel==='email')throw new BadRequestException('PHONE_OTP_REQUIRED');
      if(('verifier' in delivery)&&delivery.verifier==='twilio_verify')await this.prisma.authOtpChallenge.update({where:{id:row.id},data:{codeHash:this.hashOtp(phone,purpose,'twilio_verify'),payload:{userId,otpVerifier:'twilio_verify'}}});
      return {requestId:row.id,phone,channel:delivery.channel,expiresInSec:this.otpTtlSec()};
    }catch(error){await this.prisma.authOtpChallenge.delete({where:{id:row.id}}).catch(()=>null);throw error;}
  }
  async verifyAccountPhone(userId:string,requestId:string,code:string) {
    const row=await this.prisma.authOtpChallenge.findUnique({where:{id:requestId}});
    if(!row||row.purpose!=='account-phone:'+userId||row.usedAt)throw new BadRequestException('OTP_NOT_FOUND');
    if(row.expiresAt.getTime()<=Date.now())throw new BadRequestException('OTP_EXPIRED');
    if(row.attempts>=row.maxAttempts)throw new BadRequestException('OTP_TOO_MANY_ATTEMPTS');
    const verifier=(row.payload as any)?.otpVerifier;
    const approved=verifier==='twilio_verify'?await this.checkTwilioVerifyCode(row.phone,code):this.hashOtp(row.phone,row.purpose,code)===row.codeHash;
    if(!approved){await this.prisma.authOtpChallenge.updateMany({where:{id:row.id,usedAt:null,attempts:{lt:row.maxAttempts}},data:{attempts:{increment:1}}});throw new BadRequestException('OTP_INVALID');}
    await this.prisma.$transaction(async tx=>{
      const used=await tx.authOtpChallenge.updateMany({where:{id:row.id,usedAt:null,expiresAt:{gt:new Date()},attempts:{lt:row.maxAttempts}},data:{usedAt:new Date()}});
      if(used.count!==1)throw new BadRequestException('OTP_ALREADY_USED');
      const updated=await tx.user.updateMany({where:{id:userId,OR:[{phoneVerificationDueAt:null},{phoneVerificationDueAt:{gt:new Date()}},{phoneVerifiedAt:{not:null}}]},data:{phone:row.phone,phoneVerifiedAt:new Date(),phoneVerificationDueAt:null}});
      if(updated.count!==1)throw new UnauthorizedException('ACCOUNT_EXPIRED');
    });
    return this.refreshSession(userId);
  }

  async usernameAvailability(value: string) {
    const username = normalizeUsername(value);
    const exists = await this.prisma.user.findUnique({ where: { username }, select: { id: true } });
    return { username, available: !exists };
  }

  async requestRegisterOtp(dto: RequestRegisterOtpDto, requireUsername = false) {
    const username = dto.username != null || requireUsername ? normalizeUsername(dto.username) : undefined;
    if (username && !(await this.usernameAvailability(username)).available) throw new BadRequestException('USERNAME_TAKEN');
    const email = this.normalizeEmail(dto.email);
    const phone = this.normalizePhone(dto.phone);
    const displayName = this.normalizeDisplayName(dto.displayName);
    const requestedChannel = this.normalizeOtpChannel(dto.channel);
    const verifier: OtpVerifier =
      requestedChannel === 'sms' || requestedChannel === 'call'
        ? this.twilioVerifyConfigured()
          ? 'twilio_verify'
          : 'local'
        : 'local';

    await this.assertEmailPhoneAvailable(email, phone);

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const payload: RegisterOtpPayload = {
      ...(username ? { username } : {}),
      email,
      phone,
      displayName,
      passwordHash,
      ...(dto.birthDate ? { birthDate: dto.birthDate } : {}),
    };

    // Explicitly allow specific test/review accounts to be created without OTP.
    if (this.isTestRegistrationCandidate(email, phone)) {
      const account = await this.createUserAndToken(payload, true);
      return { ...account, bypassOtp: true };
    }

    const rateWindowSec = this.otpRateWindowSec();
    const recent = await this.prisma.authOtpChallenge.findFirst({
      where: {
        phone,
        purpose: REGISTER_OTP_PURPOSE,
        createdAt: {
          gte: new Date(Date.now() - rateWindowSec * 1000),
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (recent) throw new BadRequestException('OTP_RATE_LIMIT');

    const otp = this.generateOtpCode();
    const ttlSec = this.otpTtlSec();
    const challenge = await this.prisma.authOtpChallenge.create({
      data: {
        phone,
        purpose: REGISTER_OTP_PURPOSE,
        codeHash:
          verifier === 'twilio_verify'
            ? this.hashOtp(phone, REGISTER_OTP_PURPOSE, 'twilio_verify')
            : this.hashOtp(phone, REGISTER_OTP_PURPOSE, otp),
        expiresAt: new Date(Date.now() + ttlSec * 1000),
        maxAttempts: this.otpMaxAttempts(),
        payload: {
          ...payload,
          otpVerifier: verifier,
          otpChannel: requestedChannel,
        } as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    let delivery: OtpSendResult;
    try {
      delivery = await this.sendOtpWithFallback(
        phone,
        email,
        otp,
        challenge.id,
        requestedChannel,
      );
    } catch (e) {
      await this.prisma.authOtpChallenge
        .delete({ where: { id: challenge.id } })
        .catch(() => null);
      throw e;
    }

    const effectiveVerifier = delivery.verifier ?? verifier;
    if (
      effectiveVerifier !== verifier ||
      delivery.channel !== requestedChannel
    ) {
      await this.prisma.authOtpChallenge.update({
        where: { id: challenge.id },
        data: {
          codeHash:
            effectiveVerifier === 'twilio_verify'
              ? this.hashOtp(phone, REGISTER_OTP_PURPOSE, 'twilio_verify')
              : this.hashOtp(phone, REGISTER_OTP_PURPOSE, otp),
          payload: {
            ...payload,
            otpVerifier: effectiveVerifier,
            otpChannel: delivery.channel,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }

    return {
      otpRequired: true,
      requestId: challenge.id,
      expiresInSec: ttlSec,
      deliveryChannel: delivery.channel,
      ...(process.env.AUTH_DEBUG_OTP === 'true' &&
      effectiveVerifier !== 'twilio_verify'
        ? { debugCode: otp }
        : {}),
    };
  }

  async verifyRegisterOtp(dto: VerifyRegisterOtpDto) {
    const challenge = await this.prisma.authOtpChallenge.findUnique({
      where: { id: dto.requestId },
    });

    if (!challenge || challenge.purpose !== REGISTER_OTP_PURPOSE) {
      throw new BadRequestException('OTP_NOT_FOUND');
    }
    if (challenge.usedAt) throw new BadRequestException('OTP_ALREADY_USED');
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('OTP_EXPIRED');
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      throw new BadRequestException('OTP_TOO_MANY_ATTEMPTS');
    }

    const raw = challenge.payload as Record<string, unknown> | null;
    const verifier =
      raw?.otpVerifier === 'twilio_verify' ? 'twilio_verify' : 'local';
    const approved =
      verifier === 'twilio_verify'
        ? await this.checkTwilioVerifyCode(challenge.phone, dto.code)
        : this.hashOtp(challenge.phone, challenge.purpose, dto.code) ===
          challenge.codeHash;

    if (!approved) {
      await this.prisma.authOtpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('OTP_INVALID');
    }

    const email = typeof raw?.email === 'string' ? raw.email : '';
    const phone = typeof raw?.phone === 'string' ? raw.phone : '';
    const displayName =
      typeof raw?.displayName === 'string' ? raw.displayName : '';
    const passwordHash =
      typeof raw?.passwordHash === 'string' ? raw.passwordHash : '';
    const birthDate =
      typeof raw?.birthDate === 'string' ? raw.birthDate : undefined;

    if (!email || !phone || !displayName || !passwordHash) {
      throw new BadRequestException('OTP_PAYLOAD_INVALID');
    }

    const user = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.authOtpChallenge.findUnique({
        where: { id: challenge.id },
      });

      if (!fresh || fresh.usedAt) {
        throw new BadRequestException('OTP_ALREADY_USED');
      }
      if (fresh.expiresAt.getTime() < Date.now()) {
        throw new BadRequestException('OTP_EXPIRED');
      }

      const existsByEmail = await tx.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existsByEmail) throw new BadRequestException('EMAIL_EXISTS');

      const existsByPhone = await tx.user.findFirst({
        where: { phone },
        select: { id: true },
      });
      if (existsByPhone) throw new BadRequestException('PHONE_EXISTS');

      const created = await tx.user.create({
        data: {
          username: typeof raw?.username === 'string' ? normalizeUsername(raw.username) : legacyUsername(),
          email,
          phone,
          phoneVerifiedAt: new Date(),
          isTestAccount: false,
          displayName,
          passwordHash,
          ...(birthDate ? { birthDate: new Date(birthDate) } : {}),
        },
      });

      await tx.authOtpChallenge.update({
        where: { id: challenge.id },
        data: { usedAt: new Date() },
      });

      return created;
    }).catch(error => { throw usernameWriteError(error); });

    const pearlsSnapshot = await this.loadPearlsSnapshot(user.id);
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email });
    return {
      user: this.toSafeUser(
        { ...user, pearls: pearlsSnapshot.pearls },
        pearlsSnapshot,
      ),
      token,
    };
  }

  async requestPasswordResetOtp(dto: RequestPasswordResetOtpDto) {
    const email = this.normalizeEmail(dto.email);
    const requestedChannel = this.normalizeOtpChannel(dto.channel);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new BadRequestException('PASSWORD_RESET_NOT_FOUND');
    if (requestedChannel !== 'email' && !user.phone)
      throw new BadRequestException('PASSWORD_RESET_PHONE_MISSING');

    const challengePhone = user.phone || `email:${email}`;
    const verifier: OtpVerifier =
      requestedChannel === 'sms' || requestedChannel === 'call'
        ? this.twilioVerifyConfigured()
          ? 'twilio_verify'
          : 'local'
        : 'local';

    const rateWindowSec = this.otpRateWindowSec();
    const recent = await this.prisma.authOtpChallenge.findFirst({
      where: {
        phone: challengePhone,
        purpose: PASSWORD_RESET_OTP_PURPOSE,
        createdAt: {
          gte: new Date(Date.now() - rateWindowSec * 1000),
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (recent) throw new BadRequestException('OTP_RATE_LIMIT');

    const otp = this.generateOtpCode();
    const ttlSec = this.otpTtlSec();
    const resetPayload = {
      userId: user.id,
      otpVerifier: verifier,
      otpChannel: requestedChannel,
    };
    const challenge = await this.prisma.authOtpChallenge.create({
      data: {
        phone: challengePhone,
        purpose: PASSWORD_RESET_OTP_PURPOSE,
        codeHash:
          verifier === 'twilio_verify'
            ? this.hashOtp(
                challengePhone,
                PASSWORD_RESET_OTP_PURPOSE,
                'twilio_verify',
              )
            : this.hashOtp(challengePhone, PASSWORD_RESET_OTP_PURPOSE, otp),
        expiresAt: new Date(Date.now() + ttlSec * 1000),
        maxAttempts: this.otpMaxAttempts(),
        payload: resetPayload as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    let delivery: OtpSendResult;
    try {
      delivery = await this.sendOtpWithFallback(
        user.phone || '',
        email,
        otp,
        challenge.id,
        requestedChannel,
      );
    } catch (e) {
      await this.prisma.authOtpChallenge
        .delete({ where: { id: challenge.id } })
        .catch(() => null);
      throw e;
    }

    const effectiveVerifier = delivery.verifier ?? verifier;
    if (
      effectiveVerifier !== verifier ||
      delivery.channel !== requestedChannel
    ) {
      await this.prisma.authOtpChallenge.update({
        where: { id: challenge.id },
        data: {
          codeHash:
            effectiveVerifier === 'twilio_verify'
              ? this.hashOtp(
                  challengePhone,
                  PASSWORD_RESET_OTP_PURPOSE,
                  'twilio_verify',
                )
              : this.hashOtp(challengePhone, PASSWORD_RESET_OTP_PURPOSE, otp),
          payload: {
            ...resetPayload,
            otpVerifier: effectiveVerifier,
            otpChannel: delivery.channel,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }

    const last4 = user.phone?.slice(-4);
    return {
      otpRequired: true,
      requestId: challenge.id,
      expiresInSec: ttlSec,
      ...(last4 ? { phoneHint: `****${last4}` } : {}),
      emailHint: email.replace(/^(.{2}).*(@.*)$/, '$1***$2'),
      deliveryChannel: delivery.channel,
      ...(process.env.AUTH_DEBUG_OTP === 'true' &&
      effectiveVerifier !== 'twilio_verify'
        ? { debugCode: otp }
        : {}),
    };
  }

  async resetPasswordWithOtp(dto: ResetPasswordWithOtpDto) {
    const challenge = await this.prisma.authOtpChallenge.findUnique({
      where: { id: dto.requestId },
    });

    if (!challenge || challenge.purpose !== PASSWORD_RESET_OTP_PURPOSE) {
      throw new BadRequestException('OTP_NOT_FOUND');
    }
    if (challenge.usedAt) throw new BadRequestException('OTP_ALREADY_USED');
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('OTP_EXPIRED');
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      throw new BadRequestException('OTP_TOO_MANY_ATTEMPTS');
    }

    const raw = challenge.payload as Record<string, unknown> | null;
    const verifier =
      raw?.otpVerifier === 'twilio_verify' ? 'twilio_verify' : 'local';
    const approved =
      verifier === 'twilio_verify'
        ? await this.checkTwilioVerifyCode(challenge.phone, dto.code)
        : this.hashOtp(
            challenge.phone,
            PASSWORD_RESET_OTP_PURPOSE,
            dto.code,
          ) === challenge.codeHash;

    if (!approved) {
      await this.prisma.authOtpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('OTP_INVALID');
    }

    const userId = typeof raw?.userId === 'string' ? raw.userId : '';
    if (!userId)
      throw new BadRequestException('PASSWORD_RESET_PAYLOAD_INVALID');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.authOtpChallenge.findUnique({
        where: { id: challenge.id },
      });
      if (!fresh || fresh.usedAt) {
        throw new BadRequestException('OTP_ALREADY_USED');
      }
      if (fresh.expiresAt.getTime() < Date.now()) {
        throw new BadRequestException('OTP_EXPIRED');
      }

      await tx.authOtpChallenge.update({
        where: { id: challenge.id },
        data: { usedAt: new Date() },
      });

      return tx.user.update({
        where: { id: userId },
        data: { passwordHash },
      });
    });

    return this.createAuthSession(user);
  }

  async refreshSession(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('USER_NOT_FOUND');
    return this.createAuthSession(user);
  }

  async handleOtpDeliveryStatus(body: any, secret?: string) {
    const expectedSecret = process.env.TWILIO_STATUS_CALLBACK_SECRET?.trim();
    if (expectedSecret && secret !== expectedSecret) {
      throw new UnauthorizedException('INVALID_STATUS_CALLBACK_SECRET');
    }

    const messageSid = (
      body?.MessageSid ||
      body?.SmsSid ||
      body?.SmsMessageSid ||
      ''
    )
      .toString()
      .trim();
    const status = (body?.MessageStatus || body?.SmsStatus || '')
      .toString()
      .trim()
      .toLowerCase();
    const errorCode = body?.ErrorCode?.toString();
    const errorMessage = body?.ErrorMessage?.toString();

    if (!messageSid) return { ignored: true, reason: 'missing_message_sid' };

    const delivery = await this.prisma.authOtpDelivery.findUnique({
      where: { messageSid },
      include: { challenge: true },
    });
    if (!delivery) return { ignored: true, reason: 'unknown_message_sid' };

    await this.prisma.authOtpDelivery.update({
      where: { id: delivery.id },
      data: { status, errorCode, errorMessage },
    });

    const failed = status === 'failed' || status === 'undelivered';
    const challenge = delivery.challenge;
    if (
      !failed ||
      delivery.channel !== 'sms' ||
      delivery.fallbackSentAt ||
      challenge.usedAt ||
      challenge.expiresAt.getTime() < Date.now() ||
      !this.whatsappOtpConfigured()
    ) {
      return { accepted: true, fallbackSent: false };
    }

    const otp = this.generateOtpCode();
    const ttlSec = this.otpTtlSec();
    await this.prisma.authOtpChallenge.update({
      where: { id: challenge.id },
      data: {
        codeHash: this.hashOtp(challenge.phone, challenge.purpose, otp),
        attempts: 0,
        expiresAt: new Date(Date.now() + ttlSec * 1000),
      },
    });

    const whatsapp = await this.sendOtpWhatsapp(challenge.phone, otp);
    await this.recordOtpDelivery(challenge.id, whatsapp);
    await this.prisma.authOtpDelivery.update({
      where: { id: delivery.id },
      data: { fallbackSentAt: new Date() },
    });

    return { accepted: true, fallbackSent: true };
  }

  async login(dto: LoginDto) {
    const email = this.normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new UnauthorizedException('INVALID_CREDENTIALS');

    const stored = user.passwordHash ?? '';
    let passOk = false;

    if (isBcryptHash(stored)) {
      passOk = await bcrypt.compare(dto.password, stored);
    } else {
      // legacy: باسورد قديم plain
      passOk = stored === dto.password;

      if (passOk) {
        const newHash = await bcrypt.hash(dto.password, 10);
        await this.prisma.user.update({
          where: { id: user.id },
          data: { passwordHash: newHash },
        });
      }
    }

    if (!passOk) throw new UnauthorizedException('INVALID_CREDENTIALS');

    const requirePhoneVerificationOnLogin =
      (process.env.AUTH_REQUIRE_VERIFIED_PHONE_ON_LOGIN ?? 'false') === 'true';
    if (
      requirePhoneVerificationOnLogin &&
      !user.isTestAccount &&
      (!user.phone || !user.phoneVerifiedAt)
    ) {
      throw new UnauthorizedException('PHONE_NOT_VERIFIED');
    }

    const pearlsSnapshot = await this.loadPearlsSnapshot(user.id);
    const token = await this.jwt.signAsync({ sub: user.id, email: user.email });
    return {
      user: this.toSafeUser(
        { ...user, pearls: pearlsSnapshot.pearls },
        pearlsSnapshot,
      ),
      token,
    };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('USER_NOT_FOUND');
    const pearlsSnapshot = await this.loadPearlsSnapshot(userId);
    return this.toSafeUser(
      { ...user, pearls: pearlsSnapshot.pearls },
      pearlsSnapshot,
    );
  }
}
