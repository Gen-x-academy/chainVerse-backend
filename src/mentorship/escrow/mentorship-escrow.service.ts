import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MentorshipFieldEncryptionService } from '../shared/mentorship-field-encryption.service';
import {
  ConfirmEscrowFundingDto,
  CreateEscrowIntentDto,
} from './dto/escrow.dto';
import {
  EscrowFunding,
  EscrowFundingDocument,
  EscrowFundingStatus,
} from './schemas/escrow-funding.schema';

export interface EscrowActor {
  userId: string;
  roles?: string[];
  trusted?: boolean;
}

@Injectable()
export class MentorshipEscrowService {
  constructor(
    @InjectModel(EscrowFunding.name)
    private readonly escrows: Model<EscrowFundingDocument>,
    private readonly encryption: MentorshipFieldEncryptionService,
  ) {}

  private assertTrusted(actor: EscrowActor) {
    const staff = (actor.roles ?? []).some((r) =>
      ['admin', 'moderator', 'staff'].includes(r),
    );
    if (!staff && !actor.trusted)
      throw new ForbiddenException('ESCROW_CONFIRMATION_UNTRUSTED');
  }

  async createIntent(dto: CreateEscrowIntentDto) {
    const existing = await this.escrows
      .findOne({
        agreementId: dto.agreementId,
        idempotencyKey: dto.idempotencyKey,
      })
      .exec();
    if (existing) return this.view(existing);
    const record = await this.escrows.create({
      ...dto,
      status: EscrowFundingStatus.PENDING,
      confirmedAmount: null,
      providerRef: null,
      confirmedAt: null,
    });
    return this.view(record);
  }

  async confirm(
    dto: ConfirmEscrowFundingDto,
    actor: EscrowActor,
    now = new Date(),
  ) {
    this.assertTrusted(actor);
    const record = await this.escrows
      .findOne({
        agreementId: dto.agreementId,
        idempotencyKey: dto.idempotencyKey,
      })
      .exec();
    if (!record) throw new BadRequestException('ESCROW_INTENT_NOT_FOUND');

    if (record.status === EscrowFundingStatus.CONFIRMED) return this.view(record); // replay harmless
    if (
      [EscrowFundingStatus.UNDERPAID, EscrowFundingStatus.OVERPAID].includes(
        record.status,
      )
    )
      return this.view(record);

    if (dto.amount < record.expectedAmount) {
      record.status = EscrowFundingStatus.UNDERPAID;
      record.confirmedAmount = dto.amount;
      record.providerRef = this.encryption.encrypt(dto.providerRef, 'providerRef');
      await record.save();
      return this.view(record);
    }
    if (dto.amount > record.expectedAmount) {
      record.status = EscrowFundingStatus.OVERPAID;
      record.confirmedAmount = dto.amount;
      record.providerRef = this.encryption.encrypt(dto.providerRef, 'providerRef');
      await record.save();
      return this.view(record);
    }

    record.status = EscrowFundingStatus.CONFIRMED;
    record.confirmedAmount = dto.amount;
    record.providerRef = this.encryption.encrypt(dto.providerRef, 'providerRef');
    record.confirmedAt = now;
    await record.save();
    return this.view(record);
  }

  private view(record: EscrowFundingDocument) {
    return {
      ...(record.toObject?.() ?? record),
      providerRef: this.encryption.decryptNullable(
        record.providerRef,
        'providerRef',
      ),
    };
  }
}
