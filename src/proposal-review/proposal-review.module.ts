import { Module } from '@nestjs/common';
import { ProposalReviewController } from './proposal-review.controller';
import { ProposalReviewRepository } from './proposal-review.repository';
import { ProposalReviewService } from './proposal-review.service';
import { CapstoneProposalDraftModule } from '../capstone-proposal-draft/capstone-proposal-draft.module';

@Module({
  imports: [CapstoneProposalDraftModule],
  controllers: [ProposalReviewController],
  providers: [ProposalReviewService, ProposalReviewRepository],
  exports: [ProposalReviewService, ProposalReviewRepository],
})
export class ProposalReviewModule {}