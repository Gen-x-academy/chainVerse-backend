import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { Transporter } from 'nodemailer';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: Transporter | null = null;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('smtp.host');
    const port = this.configService.get<number>('smtp.port');
    const user = this.configService.get<string>('email.user');
    const pass = this.configService.get<string>('email.pass');
    const secure = this.configService.get<boolean>('smtp.secure') ?? false;

    if (host && port && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
      });
    } else {
      this.logger.warn(
        'SMTP not configured. Emails will be logged but NOT sent.',
      );
    }
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    const from =
      this.configService.get<string>('email.from') ??
      'noreply@chainverse.academy';
    if (this.transporter) {
      await this.transporter.sendMail({ from, to, subject, text });
      this.logger.log(`Email sent to ${to}: ${subject}`);
    } else {
      this.logger.warn(
        `SMTP not configured. Email to ${to} was NOT sent: ${subject}`,
      );
    }
  }

  isPrivateDeliveryAvailable(): boolean {
    return this.transporter !== null;
  }

  /**
   * Sends a private transactional message without putting the recipient,
   * subject, or body in application logs. The stable message ID lets mail
   * relays correlate a retry of the same delivery.
   */
  async sendPrivate(
    to: string,
    subject: string,
    text: string,
    deliveryKey: string,
  ): Promise<void> {
    if (!this.transporter) {
      throw new ServiceUnavailableException({
        message: 'Private email delivery is unavailable',
        errorCode: 'PRIVATE_EMAIL_DELIVERY_UNAVAILABLE',
      });
    }
    const from =
      this.configService.get<string>('email.from') ??
      'noreply@chainverse.academy';
    const messageId = `${Buffer.from(deliveryKey).toString('base64url')}@career-reference.chainverse`;
    await this.transporter.sendMail({
      from,
      to,
      subject,
      text,
      messageId: `<${messageId}>`,
      headers: { 'X-Career-Reference-Delivery-Key': deliveryKey },
    });
  }

  async sendPasswordReset(
    to: string,
    resetToken: string,
    baseUrl?: string,
  ): Promise<void> {
    const from =
      this.configService.get<string>('email.from') ??
      'noreply@chainverse.academy';
    const resetBaseUrl =
      baseUrl ??
      this.configService.get<string>('baseUrl') ??
      'http://localhost:3000';
    const resetLink = `${resetBaseUrl}/reset-password?token=${resetToken}`;

    const mailOptions = {
      from,
      to,
      subject: 'Reset your ChainVerse password',
      text: `Click here to reset your password: ${resetLink}\n\nExpires in 15 minutes.`,
      html: `Click <a href="${resetLink}">here</a> to reset your password. Expires in 15 minutes.`,
    };

    if (this.transporter) {
      await this.transporter.sendMail(mailOptions);
      this.logger.log(`Password reset email sent to ${to}`);
    } else {
      this.logger.warn(
        `SMTP not configured. Password reset email to ${to} was NOT sent.`,
      );
    }
  }

  async sendVerificationEmail(
    to: string,
    verificationToken: string,
  ): Promise<void> {
    const from =
      this.configService.get<string>('email.from') ??
      'noreply@chainverse.academy';
    const baseUrl =
      this.configService.get<string>('baseUrl') ?? 'http://localhost:3000';
    const verificationLink = `${baseUrl}/student/verify-email?token=${encodeURIComponent(
      verificationToken,
    )}`;

    const mailOptions = {
      from,
      to,
      subject: 'Verify your ChainVerse email',
      text: `Please verify your email by visiting: ${verificationLink}`,
      html: `<p>Welcome to ChainVerse!</p>
<p>Please verify your email by clicking the link below:</p>
<p><a href="${verificationLink}">Verify my email</a></p>
<p>If you did not create an account, please ignore this message.</p>`,
    };

    if (this.transporter) {
      await this.transporter.sendMail(mailOptions);
      this.logger.log(`Verification email sent to ${to}`);
    } else {
      this.logger.warn(
        `SMTP not configured. Verification email to ${to} was NOT sent.`,
      );
    }
  }
}
