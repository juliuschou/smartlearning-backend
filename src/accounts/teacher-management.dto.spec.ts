import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TeacherQueryDto } from './teacher-query.dto';
import { UpdateTeacherDto } from './update-teacher.dto';

describe('TeacherQueryDto', () => {
  it('uses page/offset defaults and accepts allowed filters and sort', async () => {
    const dto = plainToInstance(TeacherQueryDto, {
      search: '  teacher  ',
      status: 'ACTIVE',
      page: '2',
      limit: '100',
      sortBy: 'email',
      sortDirection: 'asc',
    });
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(100);
    expect(dto.search).toBe('teacher');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid page, limit, status, and sort', async () => {
    const dto = plainToInstance(TeacherQueryDto, {
      page: '0',
      limit: '101',
      status: 'UNKNOWN',
      sortBy: 'passwordHash',
      sortDirection: 'sideways',
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining([
        'page',
        'limit',
        'status',
        'sortBy',
        'sortDirection',
      ]),
    );
  });
});

describe('UpdateTeacherDto', () => {
  const expectedUpdatedAt = '2026-11-28T12:34:56.123456Z';

  it('accepts Unicode names, normalized fields, and null phone clearing', async () => {
    const dto = plainToInstance(UpdateTeacherDto, {
      expectedUpdatedAt,
      name: ` 😀${'😀'.repeat(59)} `,
      accountName: ' teacher_01 ',
      email: ' NEW@example.test ',
      phone: null,
    });
    expect(dto.name).toBe('😀'.repeat(60));
    expect(dto.accountName).toBe('teacher_01');
    expect(dto.email).toBe('NEW@example.test');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid version, empty name, malformed account name, email, and phone', async () => {
    const dto = plainToInstance(UpdateTeacherDto, {
      expectedUpdatedAt: 'not-a-date',
      name: '  ',
      accountName: 'x',
      email: 'bad',
      phone: '123',
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining([
        'expectedUpdatedAt',
        'name',
        'accountName',
        'email',
        'phone',
      ]),
    );
  });
});
