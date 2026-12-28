import { Transform } from 'class-transformer';
import { normalizeAuthDigits } from '../normalize-auth-digits';
import { IsNotEmpty, Matches, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordWithOtpDto {
  @IsNotEmpty()
  requestId!: string;

  @Transform(({ value }) => normalizeAuthDigits(value))
  @IsNotEmpty()
  @Matches(/^\d{6}$/)
  code!: string;

  @IsNotEmpty()
  @MinLength(6)
  @MaxLength(128)
  password!: string;
}
