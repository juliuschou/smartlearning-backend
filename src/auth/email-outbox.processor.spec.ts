import { EmailOutboxProcessor } from './email-outbox.processor';
import { PasswordResetRepository } from './password-reset.repository';
import { ResetMailService } from './reset-mail.service';

describe('EmailOutboxProcessor', () => {
  const repository = {
    claimOutboxBatch: jest.fn(),
    isLinkPending: jest.fn(),
    markOutboxCancelled: jest.fn(),
    markOutboxSent: jest.fn(),
    markOutboxFailed: jest.fn(),
  };
  const mail = {
    isOutboxEnabled: jest.fn(),
    decryptPayload: jest.fn(),
    sendPasswordResetEmail: jest.fn(),
    sendTeacherInvitationEmail: jest.fn(),
    sendEmailVerificationEmail: jest.fn(),
  };
  const processor = new EmailOutboxProcessor(
    repository as unknown as PasswordResetRepository,
    mail as unknown as ResetMailService,
  );
  const job = {
    id: 'outbox-id',
    purpose: 'PASSWORD_RESET' as const,
    relatedId: 'link-id',
    encryptedPayload: 'ciphertext',
    encryptionNonce: 'nonce',
    encryptionTag: 'tag',
    claimToken: 'claim-token-id',
    attempts: 1,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mail.isOutboxEnabled.mockReturnValue(true);
    repository.claimOutboxBatch.mockResolvedValue([job]);
    repository.isLinkPending.mockResolvedValue(true);
    mail.decryptPayload.mockReturnValue({
      recipient: 'user@example.test',
      resetUrl: 'https://app.example.test/reset#token=secret-token',
    });
    mail.sendPasswordResetEmail.mockResolvedValue(undefined);
    repository.markOutboxSent.mockResolvedValue(undefined);
    repository.markOutboxFailed.mockResolvedValue(undefined);
  });

  // 只寄出仍有效的重設連結；成功、取消與失敗都要留下可追蹤的處理結果。
  it('sends only a pending link and records delivery', async () => {
    await processor.drain();

    expect(repository.claimOutboxBatch).toHaveBeenCalledWith(10);
    expect(repository.isLinkPending).toHaveBeenCalledWith(
      'link-id',
      'PASSWORD_RESET',
    );
    expect(mail.sendPasswordResetEmail).toHaveBeenCalledWith(
      'user@example.test',
      'https://app.example.test/reset#token=secret-token',
    );
    expect(repository.markOutboxSent).toHaveBeenCalledWith({
      id: 'outbox-id',
      relatedId: 'link-id',
      claimToken: 'claim-token-id',
    });
    expect(repository.markOutboxFailed).not.toHaveBeenCalled();
  });

  it('delivers teacher invitation jobs through the invitation sender', async () => {
    repository.claimOutboxBatch.mockResolvedValue([
      { ...job, purpose: 'TEACHER_INVITATION' },
    ]);
    mail.decryptPayload.mockReturnValue({
      recipient: 'teacher@example.test',
      invitationUrl: 'https://app.example.test/invite#token=secret',
    });

    await processor.drain();

    expect(mail.sendTeacherInvitationEmail).toHaveBeenCalledWith(
      'teacher@example.test',
      'https://app.example.test/invite#token=secret',
    );
  });

  it('delivers email-verification jobs through the verification sender', async () => {
    repository.claimOutboxBatch.mockResolvedValue([
      { ...job, purpose: 'EMAIL_VERIFICATION' },
    ]);
    mail.decryptPayload.mockReturnValue({
      recipient: 'new@example.test',
      verificationUrl: 'https://app.example.test/verify#token=secret',
    });

    await processor.drain();

    expect(mail.sendEmailVerificationEmail).toHaveBeenCalledWith(
      'new@example.test',
      'https://app.example.test/verify#token=secret',
    );
  });

  it('does not deliver cancelled/expired links', async () => {
    repository.isLinkPending.mockResolvedValue(false);

    await processor.drain();

    expect(repository.markOutboxCancelled).toHaveBeenCalledWith({
      id: 'outbox-id',
      claimToken: 'claim-token-id',
    });
    expect(mail.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('schedules a retry without logging delivery secrets', async () => {
    mail.sendPasswordResetEmail.mockRejectedValue(
      new Error('sensitive details'),
    );

    await processor.drain();

    expect(repository.markOutboxFailed).toHaveBeenCalledWith({
      id: 'outbox-id',
      relatedId: 'link-id',
      claimToken: 'claim-token-id',
      attempts: 1,
      errorCode: 'SMTP_DELIVERY_FAILED',
    });
  });
});
