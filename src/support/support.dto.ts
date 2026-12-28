import { IsString, Length } from 'class-validator';

export class SupportMessageDto {
  @IsString()
  @Length(1, 500)
  text!: string;
}
