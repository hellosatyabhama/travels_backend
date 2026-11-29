import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserSession, RefreshToken } from './entities';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserSession, RefreshToken])],
  exports: [TypeOrmModule],
  controllers: [SessionsController],
  providers: [SessionsService]
})
export class SessionsModule {}
