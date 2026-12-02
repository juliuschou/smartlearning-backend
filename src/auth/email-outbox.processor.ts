import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PasswordResetRepository } from './password-reset.repository';
import { ResetMailService } from './reset-mail.service';

@Injectable()
export class EmailOutboxProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailOutboxProcessor.name);
  private timer?: NodeJS.Timeout;
  private draining = false;

  constructor(
    private readonly repository: PasswordResetRepository,
    private readonly mail: ResetMailService,
  ) {}

  onModuleInit(): void {
    if (!this.mail.isOutboxEnabled()) return;
    this.timer = setInterval(() => void this.drain(), 5000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async drain(): Promise<void> {
    if (this.draining || !this.mail.isOutboxEnabled()) return;
    this.draining = true;
    try {
      const batch = await this.repository.claimOutboxBatch(10);
      await Promise.all(batch.map((job) => this.deliver(job)));
    } catch {
      this.logger.error('Email outbox poll failed.');
    } finally {
      this.draining = false;
    }
  }

  private async deliver(job: {
    id: string;
    purpose: 'PASSWORD_RESET' | 'TEACHER_INVITATION' | 'EMAIL_VERIFICATION';
    relatedId: string;
    encryptedPayload: string;
    encryptionNonce: string;
    encryptionTag: string;
    claimToken: string;
    attempts: number;
  }): Promise<void> {
    let stage = 'link_check';
    try {
      // 寄出前再確認連結還有效，避免已取消或已過期的信件仍送到收件者手上。
      const kind = job.purpose;
      const isPending = await this.repository.isLinkPending(
        job.relatedId,
        kind,
      );
      if (!isPending) {
        await this.repository.markOutboxCancelled({
          id: job.id,
          claimToken: job.claimToken,
        });
        return;
      }
      stage = 'decrypt';
      const payload = this.mail.decryptPayload(job, kind);
      if (kind === 'PASSWORD_RESET' && 'resetUrl' in payload) {
        stage = 'smtp';
        await this.mail.sendPasswordResetEmail(
          payload.recipient,
          payload.resetUrl,
        );
      } else if (kind === 'TEACHER_INVITATION' && 'invitationUrl' in payload) {
        stage = 'smtp';
        await this.mail.sendTeacherInvitationEmail(
          payload.recipient,
          payload.invitationUrl,
        );
      } else if (
        kind === 'EMAIL_VERIFICATION' &&
        'verificationUrl' in payload
      ) {
        stage = 'smtp';
        await this.mail.sendEmailVerificationEmail(
          payload.recipient,
          payload.verificationUrl,
        );
      } else {
        stage = 'payload_validation';
        throw new Error('Invalid encrypted mail payload.');
      }
      stage = 'mark_sent';
      await this.repository.markOutboxSent({
        id: job.id,
        relatedId: job.relatedId,
        claimToken: job.claimToken,
      });
    } catch (error) {
      const errorCode = safeErrorCode(error);
      try {
        await this.repository.markOutboxFailed({
          id: job.id,
          relatedId: job.relatedId,
          claimToken: job.claimToken,
          attempts: job.attempts,
          errorCode,
        });
        if (job.attempts >= 5) {
          this.logger.error(
            `Email outbox job permanently failed; stage=${stage}.`,
          );
        } else {
          this.logger.warn(
            `Email outbox delivery failed; retry scheduled; stage=${stage}.`,
          );
        }
      } catch {
        this.logger.error(
          `Email outbox failure state update failed; prior_stage=${stage}.`,
        );
      }
    }
  }
}

function safeErrorCode(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9_]{1,80}$/.test(error.code)
  ) {
    return error.code;
  }
  return 'SMTP_DELIVERY_FAILED';
}
