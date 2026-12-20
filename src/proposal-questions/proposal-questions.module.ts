import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProposalQuestionSet } from './entities/proposal-question-set.entity';
import { ProposalQuestion } from './entities/proposal-question.entity';
import { ProposalQuestionAudit } from './entities/proposal-question-audit.entity';
import { ProposalQuestionsService } from './proposal-questions.service';
import { ProposalQuestionsController } from './proposal-questions.controller';
import { ProposalQuestionsRenderer } from './proposal-questions.renderer';
import { ProposalQuestionsAuthorizationService } from './proposal-questions.authorization';
import { ProposalQuestionsAuditService } from './proposal-questions.audit';
import { ProposalQuestionsIdempotencyService } from './proposal-questions.idempotency';
import { ProposalQuestionsRepository } from './proposal-questions.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProposalQuestionSet,
      ProposalQuestion,
      ProposalQuestionAudit,
    ]),
  ],
  controllers: [ProposalQuestionsController],
  providers: [
    ProposalQuestionsService,
    ProposalQuestionsRenderer,
    ProposalQuestionsAuthorizationService,
    ProposalQuestionsAuditService,
    ProposalQuestionsIdempotencyService,
    ProposalQuestionsRepository,
  ],
  exports: [
    ProposalQuestionsService,
    ProposalQuestionsRenderer,
    ProposalQuestionsAuthorizationService,
  ],
})
export class ProposalQuestionsModule {}