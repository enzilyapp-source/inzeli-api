import { Transform } from 'class-transformer';
import { normalizeAuthDigits } from '../normalize-auth-digits';
import { IsNotEmpty, Matches } from 'class-validator';

export class VerifyRegisterOtpDto {
  @IsNotEmpty()
  requestId!: string;

  @Transform(({ value }) => normalizeAuthDigits(value))
  @IsNotEmpty()
  @Matches(/^\d{6}$/)
  code!: string;
}
