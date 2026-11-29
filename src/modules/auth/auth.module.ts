import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserMfa, MfaRecoveryCode, MfaResetEvent, AuthenticationEvent } from './entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserMfa, MfaRecoveryCode, MfaResetEvent, AuthenticationEvent])],
  exports: [TypeOrmModule],
  controllers: [AuthController],
  providers: [AuthService]
})
export class AuthModule {}
