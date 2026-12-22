import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../../email/email.service';
import { ProfessionalReferenceChannel } from '../schemas/professional-reference.schema';

export interface ReferenceDeliveryMessage {
  contact: string;
  channel: ProfessionalReferenceChannel;
  purpose: string;
  claims: string[];
  intent: string;
  expiresAt: Date;
  deliveryKey: string;
  reminder: boolean;
}

/**
 * Integration boundary for a channel provider. Provider implementations must
 * treat deliveryKey as an idempotency key and must not log contact or message
 * content. SMS can be added without changing request lifecycle code.
 */
@Injectable()
export class CareerReferenceDeliveryService {
  constructor(
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  supports(channel: ProfessionalReferenceChannel): boolean {
    return (
      channel === ProfessionalReferenceChannel.EMAIL &&
      this.email.isPrivateDeliveryAvailable()
    );
  }

  async deliver(message: ReferenceDeliveryMessage): Promise<void> {
    if (message.channel !== ProfessionalReferenceChannel.EMAIL) {
      throw new ServiceUnavailableException(
        {
          message: 'This reference delivery channel is not configured',
          errorCode: 'CAREER_REFERENCE_CHANNEL_PROVIDER_UNAVAILABLE',
        },
      );
    }
    const publicUrl = this.config.get<string>(
      'careerReference.publicUrl',
    );
    if (!publicUrl) {
      throw new ServiceUnavailableException(
        {
          message: 'Reference response URL is not configured',
          errorCode: 'CAREER_REFERENCE_PUBLIC_URL_NOT_CONFIGURED',
        },
      );
    }
    const link = `${publicUrl.replace(/\/$/, '')}/#/career/references/respond?intent=${encodeURIComponent(message.intent)}`;
    const claims = message.claims.map((claim) => `- ${claim}`).join('\n');
    const action = message.reminder ? 'Reminder: ' : '';
    const body = [
      'A candidate has requested a professional reference.',
      '',
      'Disclosure purpose (shown exactly as provided):',
      message.purpose,
      '',
      'Requested claims:',
      claims,
      '',
      `Review and respond: ${link}`,
      `This request expires on ${message.expiresAt.toISOString()}.`,
      'If you were not expecting this request, you can ignore this message.',
    ].join('\n');
    await this.email.sendPrivate(
      message.contact,
      `${action}Professional reference request`,
      body,
      message.deliveryKey,
    );
  }
}
