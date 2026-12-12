import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User, AuthIdentity, UserCredential, EmailVerificationToken, EmailChangeRequest, PasswordResetToken } from './entities';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, AuthIdentity, UserCredential, EmailVerificationToken, EmailChangeRequest, PasswordResetToken])],
  exports: [TypeOrmModule],
  controllers: [UsersController],
  providers: [UsersService]
})
export class UsersModule {}
