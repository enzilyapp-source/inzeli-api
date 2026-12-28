import { Transform } from 'class-transformer';
import { normalizeAuthDigits } from '../normalize-auth-digits';
import {
  IsIn,
  IsString,
  IsOptional,
  MaxLength,
  IsBoolean,
  Matches,
} from 'class-validator';
export class SocialChallengeDto {
  @IsIn(['google', 'apple']) provider!: 'google' | 'apple';
}
export class SocialAuthDto extends SocialChallengeDto {
  @IsString() @MaxLength(16000) idToken!: string;
  @IsString() @MaxLength(200) challengeId!: string;
  @IsOptional() @IsString() @MaxLength(4096) authorizationCode?: string;
  @IsOptional() @IsString() @MaxLength(40) displayName?: string;
  @IsOptional() @IsString() @MaxLength(32) username?: string;
  @IsOptional() @IsBoolean() acceptPhoneDeadline?: boolean;
}
export class RequestAccountPhoneDto {
  @Transform(({ value }) => normalizeAuthDigits(value))
  @IsString() @Matches(/^\+?[0-9\s-]{8,20}$/) phone!: string;
}
export class VerifyAccountPhoneDto {
  @IsString() @MaxLength(200) requestId!: string;
  @Transform(({ value }) => normalizeAuthDigits(value))
  @IsString() @Matches(/^\d{4,8}$/) code!: string;
}
