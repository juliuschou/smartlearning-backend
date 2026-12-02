import { Logger } from '@nestjs/common';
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

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('schedules an SMTP retry without logging delivery secrets', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    mail.sendPasswordResetEmail.mockRejectedValueOnce(
      Object.assign(new Error('fake SMTP secret'), { code: 'FAKE_SECRET' }),
    );

    await processor.drain();

    expect(warn.mock.calls).toEqual([
      ['Email outbox delivery failed; retry scheduled; stage=smtp.'],
    ]);
    expect(error).not.toHaveBeenCalled();
    expect(repository.markOutboxSent).not.toHaveBeenCalled();
    expect(repository.markOutboxFailed).toHaveBeenCalledWith({
      id: 'outbox-id',
      relatedId: 'link-id',
      claimToken: 'claim-token-id',
      attempts: 1,
      errorCode: 'FAKE_SECRET',
    });
  });

  it('logs permanent decryption failure without calling SMTP', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    repository.claimOutboxBatch.mockResolvedValueOnce([
      { ...job, attempts: 5 },
    ]);
    mail.decryptPayload.mockImplementationOnce(() => {
      throw new Error('fake key secret', { cause: new Error('fake token') });
    });

    await processor.drain();

    expect(error.mock.calls).toEqual([
      ['Email outbox job permanently failed; stage=decrypt.'],
    ]);
    expect(warn).not.toHaveBeenCalled();
    expect(mail.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(mail.sendTeacherInvitationEmail).not.toHaveBeenCalled();
    expect(mail.sendEmailVerificationEmail).not.toHaveBeenCalled();
    expect(repository.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 5 }),
    );
  });

  it('distinguishes a state write failure after sending from SMTP failure', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    repository.markOutboxSent.mockRejectedValueOnce(
      new Error('fake DB secret'),
    );

    await processor.drain();

    expect(mail.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls).toEqual([
      ['Email outbox delivery failed; retry scheduled; stage=mark_sent.'],
    ]);
  });

  it('identifies the prior stage if recording the failure also fails', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    mail.decryptPayload.mockImplementationOnce(() => {
      throw new Error('fake key secret');
    });
    repository.markOutboxFailed.mockRejectedValueOnce(
      new Error('fake DB secret'),
    );

    await processor.drain();

    expect(error.mock.calls).toEqual([
      ['Email outbox failure state update failed; prior_stage=decrypt.'],
    ]);
  });
});
