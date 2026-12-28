import { Transform } from 'class-transformer';
import { normalizeAuthDigits } from '../normalize-auth-digits';
import {
  IsEmail,
  IsString,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RequestRegisterOtpDto {
  // Optional only for backward compatibility. The v2 route requires it explicitly.
  @IsOptional()
  @IsString()
  @MaxLength(32)
  username?: string;

  @IsEmail()
  email!: string;

  @IsNotEmpty()
  @MinLength(6)
  password!: string;

  @IsNotEmpty()
  @MaxLength(40)
  displayName!: string;

  @Transform(({ value }) => normalizeAuthDigits(value))
  @IsNotEmpty()
  @Matches(/^[0-9+][0-9\s-]{7,20}$/)
  phone!: string;

  @IsOptional()
  @IsISO8601()
  birthDate?: string;

  @IsOptional()
  @IsIn(['sms', 'call', 'email'])
  channel?: 'sms' | 'call' | 'email';
}
