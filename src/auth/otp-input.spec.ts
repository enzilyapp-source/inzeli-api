import { ValidationPipe } from '@nestjs/common';
import { RequestRegisterOtpDto } from './dto/request-register-otp.dto';
import { VerifyRegisterOtpDto } from './dto/verify-register-otp.dto';
import { ResetPasswordWithOtpDto } from './dto/reset-password-with-otp.dto';
import { RequestAccountPhoneDto, VerifyAccountPhoneDto } from './dto/social-auth.dto';

// Exercise the same transformation/validation order as the public API.
describe('OTP input from Arabic keyboards', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const parse = (metatype: any, body: any) => pipe.transform(body, { type: 'body', metatype });
  it.each(['٠١٢٣٤٥', '۰۱۲۳۴۵', '012345'])('preserves leading zeros in account and registration codes: %s', async code => {
    for (const type of [VerifyAccountPhoneDto, VerifyRegisterOtpDto]) {
      expect((await parse(type, { requestId: 'fixture', code })).code).toBe('012345');
    }
  });
  it('normalizes phone digits before validation without modifying the password', async () => {
    expect((await parse(RequestAccountPhoneDto, { phone: '+٩٦٥ ٥٠٠٠-١٢٣٤' })).phone).toBe('+965 5000-1234');
    const body = { email: 'fixture@local.invalid', password: 'كلمة٠١٢٣٤٥', displayName: 'Fixture', phone: '٥٠٠٠١٢٣٤' };
    const dto = await parse(RequestRegisterOtpDto, body);
    expect(dto.phone).toBe('50001234');
    expect(dto.password).toBe(body.password);
    expect((await parse(ResetPasswordWithOtpDto, { requestId: 'fixture', code: '٠١٢٣٤٥', password: body.password })).password).toBe(body.password);
  });
  it.each(['12x345', '١٢x٣٤٥', '123', '123456789'])('still rejects invalid codes: %s', async code => {
    await expect(parse(VerifyAccountPhoneDto, { requestId: 'fixture', code })).rejects.toThrow();
  });
  it('does not coerce numbers or objects into a valid code', async () => {
    await expect(parse(VerifyRegisterOtpDto, { requestId: 'fixture', code: 123456 })).rejects.toThrow();
    await expect(parse(VerifyAccountPhoneDto, { requestId: 'fixture', code: { value: '123456' } })).rejects.toThrow();
  });
});
