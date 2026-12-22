import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TeacherBatchRequestDto } from './teacher-batch.dto';

const accountId = '123e4567-e89b-42d3-a456-426614174000';

async function errorsFor(body: unknown) {
  return validate(plainToInstance(TeacherBatchRequestDto, body));
}

describe('TeacherBatchRequestDto', () => {
  it('accepts a 1-item reactivation batch and a 100-item role batch', async () => {
    await expect(
      errorsFor({ operation: 'ENABLE', items: [{ accountId }] }),
    ).resolves.toHaveLength(0);
    const items = Array.from({ length: 100 }, (_, index) => ({
      accountId: `123e4567-e89b-42d3-a456-${index.toString().padStart(12, '0')}`,
      roleCodes: ['TEACHER'],
    }));
    await expect(
      errorsFor({ operation: 'ASSIGN_ROLES', items }),
    ).resolves.toHaveLength(0);
  });

  it('rejects batches outside the 1–100 bound and duplicate accounts', async () => {
    await expect(
      errorsFor({ operation: 'DISABLE', items: [] }),
    ).resolves.not.toHaveLength(0);
    const tooMany = Array.from({ length: 101 }, (_, index) => ({
      accountId: `123e4567-e89b-42d3-a456-${index.toString().padStart(12, '0')}`,
    }));
    await expect(
      errorsFor({ operation: 'DISABLE', items: tooMany }),
    ).resolves.not.toHaveLength(0);
    await expect(
      errorsFor({ operation: 'ENABLE', items: [{ accountId }, { accountId }] }),
    ).resolves.not.toHaveLength(0);
  });

  it('requires non-empty roles only for role assignment', async () => {
    await expect(
      errorsFor({ operation: 'ASSIGN_ROLES', items: [{ accountId }] }),
    ).resolves.not.toHaveLength(0);
    await expect(
      errorsFor({
        operation: 'ASSIGN_ROLES',
        items: [{ accountId, roleCodes: [] }],
      }),
    ).resolves.not.toHaveLength(0);
    await expect(
      errorsFor({
        operation: 'DISABLE',
        items: [{ accountId, roleCodes: ['TEACHER'] }],
      }),
    ).resolves.not.toHaveLength(0);
    await expect(
      errorsFor({
        operation: 'ASSIGN_ROLES',
        items: [{ accountId, roleCodes: ['UNSUPPORTED'] }],
      }),
    ).resolves.not.toHaveLength(0);
  });
});
