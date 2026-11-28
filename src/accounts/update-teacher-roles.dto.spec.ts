import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateTeacherRolesDto } from './update-teacher-roles.dto';

describe('UpdateTeacherRolesDto', () => {
  it('accepts each unique V1 fixed role set, including an empty set for invariant validation', async () => {
    for (const roleCodes of [
      ['TEACHER'],
      ['SYSTEM_ADMIN'],
      ['TEACHER', 'SYSTEM_ADMIN'],
      [],
    ]) {
      const dto = plainToInstance(UpdateTeacherRolesDto, { roleCodes });
      await expect(validate(dto)).resolves.toHaveLength(0);
    }
  });

  it('rejects unknown, duplicate, or non-array role codes', async () => {
    for (const roleCodes of [
      ['TEACHER', 'CUSTOM'],
      ['TEACHER', 'TEACHER'],
      'TEACHER',
      [null],
    ]) {
      const dto = plainToInstance(UpdateTeacherRolesDto, { roleCodes });
      const errors = await validate(dto);
      expect(errors.some((error) => error.property === 'roleCodes')).toBe(true);
    }
  });

  it('rejects extra fields', async () => {
    const dto = plainToInstance(UpdateTeacherRolesDto, {
      roleCodes: ['TEACHER'],
      accountId: 'untrusted',
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.some((error) => error.property === 'accountId')).toBe(true);
  });
});
