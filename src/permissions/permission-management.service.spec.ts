import { Logger } from '@nestjs/common';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma-app/client';
import { PermissionManagementRepository } from './permission-management.repository';
import {
  M04_READ_PERMISSION,
  M04_WRITE_PERMISSION,
  PermissionManagementService,
} from './permission-management.service';

describe('PermissionManagementService', () => {
  let repository: jest.Mocked<
    Pick<
      PermissionManagementRepository,
      'listCatalog' | 'findRoleMapping' | 'replaceRolePermissions'
    >
  >;
  let service: PermissionManagementService;

  beforeEach(() => {
    repository = {
      listCatalog: jest.fn(),
      findRoleMapping: jest.fn(),
      replaceRolePermissions: jest.fn(),
    };
    service = new PermissionManagementService(
      repository as unknown as PermissionManagementRepository,
    );
  });

  it('requires M04_READ before querying the catalog', async () => {
    await expect(service.listCatalog(undefined, [])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repository.listCatalog).not.toHaveBeenCalled();
  });

  it('returns the catalog and optional category filter', async () => {
    repository.listCatalog.mockResolvedValue([
      { permissionCode: 'M04_READ' },
    ] as never);

    await expect(
      service.listCatalog('角色與功能對應', [M04_READ_PERMISSION]),
    ).resolves.toEqual([{ permissionCode: 'M04_READ' }]);
    expect(repository.listCatalog).toHaveBeenCalledWith('角色與功能對應');
  });

  it('fails closed when the catalog dependency is unavailable', async () => {
    repository.listCatalog.mockRejectedValue(new Error('db unavailable'));

    await expect(
      service.listCatalog(undefined, [M04_READ_PERMISSION]),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('requires M04_READ and only supports fixed roles for mapping reads', async () => {
    await expect(service.findRoleMapping('TEACHER', [])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.findRoleMapping('LEARNER', [M04_READ_PERMISSION]),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.findRoleMapping).not.toHaveBeenCalled();
  });

  it('returns a fixed role mapping', async () => {
    const mapping = { roleCode: 'TEACHER', permissions: [] };
    repository.findRoleMapping.mockResolvedValue(mapping as never);

    await expect(
      service.findRoleMapping('TEACHER', [M04_READ_PERMISSION]),
    ).resolves.toEqual(mapping);
  });

  it('requires M04_WRITE before mapping mutations', async () => {
    await expect(
      service.replaceRolePermissions('TEACHER', ['M05_READ'], []),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.replaceRolePermissions).not.toHaveBeenCalled();
  });

  it('rejects duplicate permission codes before repository writes', async () => {
    await expect(
      service.replaceRolePermissions(
        'TEACHER',
        ['M05_READ', 'M05_READ'],
        [M04_WRITE_PERMISSION],
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.replaceRolePermissions).not.toHaveBeenCalled();
  });

  it('replaces the complete set for fixed roles', async () => {
    const mapping = { roleCode: 'TEACHER', permissions: [] };
    repository.replaceRolePermissions.mockResolvedValue(mapping as never);

    await expect(
      service.replaceRolePermissions(
        'TEACHER',
        ['M05_READ'],
        [M04_WRITE_PERMISSION],
      ),
    ).resolves.toEqual(mapping);
    expect(repository.replaceRolePermissions).toHaveBeenCalledWith('TEACHER', [
      'M05_READ',
    ]);
  });

  it('preserves repository business errors', async () => {
    repository.replaceRolePermissions.mockRejectedValue(
      new ConflictException({ code: 'LAST_SYSTEM_ADMIN_CAPABILITY_REQUIRED' }),
    );

    await expect(
      service.replaceRolePermissions(
        'SYSTEM_ADMIN',
        ['M03_WRITE'],
        [M04_WRITE_PERMISSION],
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps serializable transaction conflicts to retryable service errors', async () => {
    repository.replaceRolePermissions.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('serialization failure', {
        code: 'P2034',
        clientVersion: '7.10.1',
      }),
    );

    await expect(
      service.replaceRolePermissions(
        'TEACHER',
        ['M05_READ'],
        [M04_WRITE_PERMISSION],
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('logs a safe summary instead of unexpected error details', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    repository.replaceRolePermissions.mockRejectedValue(
      new Error('database password=fake-secret'),
    );

    await expect(
      service.replaceRolePermissions(
        'TEACHER',
        ['M05_READ'],
        [M04_WRITE_PERMISSION],
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(log).toHaveBeenCalledWith('Role permission update failed.');
    expect(log.mock.calls.flat().join(' ')).not.toContain('fake-secret');
    log.mockRestore();
  });
});
