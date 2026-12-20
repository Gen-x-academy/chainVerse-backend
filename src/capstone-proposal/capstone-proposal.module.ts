import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../idempotency/idempotency.module';
import { CapstoneProposalController } from './capstone-proposal.controller';
import { CapstoneProposalRepository } from './capstone-proposal.repository';
import { CapstoneProposalService } from './capstone-proposal.service';

@Module({
  imports: [IdempotencyModule],
  controllers: [CapstoneProposalController],
  providers: [CapstoneProposalService, CapstoneProposalRepository],
  exports: [CapstoneProposalService],
})
export class CapstoneProposalModule {}