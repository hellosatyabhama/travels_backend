import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PolicyDefinition, PolicyVersion, CancellationPolicyRule, ReschedulingPolicyRule } from './entities';
import { PoliciesController } from './policies.controller';
import { PoliciesService } from './policies.service';

@Module({
  imports: [TypeOrmModule.forFeature([PolicyDefinition, PolicyVersion, CancellationPolicyRule, ReschedulingPolicyRule])],
  exports: [TypeOrmModule],
  controllers: [PoliciesController],
  providers: [PoliciesService]
})
export class PoliciesModule {}
