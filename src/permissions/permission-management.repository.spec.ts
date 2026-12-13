import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { PERMISSION_CATALOG } from './permission-catalog';
import { PermissionManagementRepository } from './permission-management.repository';

function makeHarness(roleCode = 'TEACHER', roleStatus = 'ENABLED') {
  const transaction = {
    role: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'role-id',
        role_code: roleCode,
        status: roleStatus,
      }),
    },
    permission: {
      findMany: jest.fn(),
    },
    role_permission: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const client = {
    permission: { findMany: jest.fn() },
    role: { findUnique: jest.fn() },
    $transaction: jest.fn(
      async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    ),
  };
  const repository = new PermissionManagementRepository({
    client,
  } as unknown as PrismaService);
  return { repository, transaction, client };
}

const permission = (
  permission_code: string,
  id: string,
  status = 'ENABLED',
) => ({ id, permission_code, status });

const fullCatalogRows = (assignedCodes: string[] = []) =>
  PERMISSION_CATALOG.map((entry, index) => ({
    permission_code: entry.permissionCode,
    name: entry.name,
    description: entry.description,
    module_category: entry.moduleCategory,
    status: entry.status,
    role_permission: assignedCodes.includes(entry.permissionCode)
      ? [{ role_id: 'role-id' }]
      : [],
    id: `permission-${index}`,
  }));

describe('PermissionManagementRepository', () => {
  it('lists a module-filtered catalog and makes disabled permissions unassignable', async () => {
    const { repository, client } = makeHarness();
    client.permission.findMany.mockResolvedValue(
      fullCatalogRows().filter(
        ({ module_category }) => module_category === '分組與團隊競賽',
      ) as never,
    );

    const catalog = await repository.listCatalog('分組與團隊競賽');
    expect(catalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          permissionCode: 'ORGANIZATION_COMPETITION_MANAGE',
          name: '組織間競賽管理',
          moduleCategory: '分組與團隊競賽',
          status: 'DISABLED',
          assignable: false,
        }),
      ]),
    );
    expect(client.permission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { module_category: '分組與團隊競賽' } }),
    );
  });

  it('returns the full catalog with assigned and unassigned state', async () => {
    const { repository, client } = makeHarness();
    client.role.findUnique.mockResolvedValue({
      id: 'role-id',
      role_code: 'TEACHER',
      status: 'ENABLED',
    } as never);
    client.permission.findMany.mockResolvedValue(
      fullCatalogRows(['M05_READ']) as never,
    );

    await expect(repository.findRoleMapping('TEACHER')).resolves.toEqual(
      expect.objectContaining({
        roleCode: 'TEACHER',
        permissions: expect.arrayContaining([
          expect.objectContaining({
            permissionCode: 'M05_READ',
            assigned: true,
            assignable: true,
            effective: true,
          }),
          expect.objectContaining({
            permissionCode: 'M04_WRITE',
            assigned: false,
            assignable: true,
            effective: false,
          }),
        ]),
      }),
    );
  });

  it('rejects updates for disabled roles without changing mappings', async () => {
    const { repository, transaction } = makeHarness('TEACHER', 'DISABLED');

    await expect(
      repository.replaceRolePermissions('TEACHER', ['M05_READ']),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.role_permission.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects unknown permissions before deleting existing mappings', async () => {
    const { repository, transaction } = makeHarness();
    transaction.permission.findMany.mockResolvedValue([]);

    await expect(
      repository.replaceRolePermissions('TEACHER', ['UNKNOWN_PERMISSION']),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.role_permission.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects disabled permissions before deleting existing mappings', async () => {
    const { repository, transaction } = makeHarness();
    transaction.permission.findMany.mockResolvedValue([
      permission(
        'ORGANIZATION_COMPETITION_MANAGE',
        'permission-id',
        'DISABLED',
      ),
    ]);

    await expect(
      repository.replaceRolePermissions('TEACHER', [
        'ORGANIZATION_COMPETITION_MANAGE',
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.role_permission.deleteMany).not.toHaveBeenCalled();
  });

  it('atomically replaces the full mapping for an enabled role', async () => {
    const { repository, transaction, client } = makeHarness();
    transaction.permission.findMany
      .mockResolvedValueOnce([permission('M05_READ', 'permission-id')])
      .mockResolvedValueOnce(fullCatalogRows(['M05_READ']));

    await expect(
      repository.replaceRolePermissions('TEACHER', ['M05_READ']),
    ).resolves.toEqual(
      expect.objectContaining({
        roleCode: 'TEACHER',
        permissions: expect.arrayContaining([
          expect.objectContaining({
            permissionCode: 'M05_READ',
            assigned: true,
          }),
          expect.objectContaining({
            permissionCode: 'M05_WRITE',
            assigned: false,
          }),
        ]),
      }),
    );
    expect(client.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'Serializable' }),
    );
    expect(transaction.role_permission.deleteMany).toHaveBeenCalledWith({
      where: { role_id: 'role-id' },
    });
    expect(transaction.role_permission.createMany).toHaveBeenCalledWith({
      data: [{ role_id: 'role-id', permission_id: 'permission-id' }],
    });
  });

  it('keeps required administrative capabilities on the last SYSTEM_ADMIN', async () => {
    const { repository, transaction } = makeHarness('SYSTEM_ADMIN');
    transaction.permission.findMany.mockResolvedValueOnce([
      permission('M04_READ', 'permission-m04-read'),
    ]);
    transaction.$queryRaw.mockResolvedValueOnce([{ count: 1n }]);

    await expect(
      repository.replaceRolePermissions('SYSTEM_ADMIN', ['M04_READ']),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.role_permission.deleteMany).not.toHaveBeenCalled();
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('permits SYSTEM_ADMIN mapping replacement when both core capabilities remain', async () => {
    const { repository, transaction } = makeHarness('SYSTEM_ADMIN');
    transaction.permission.findMany
      .mockResolvedValueOnce([
        permission('M03_WRITE', 'permission-m03'),
        permission('M04_WRITE', 'permission-m04'),
      ])
      .mockResolvedValueOnce(fullCatalogRows(['M03_WRITE', 'M04_WRITE']));
    transaction.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 1n }]);

    await expect(
      repository.replaceRolePermissions('SYSTEM_ADMIN', [
        'M03_WRITE',
        'M04_WRITE',
      ]),
    ).resolves.toMatchObject({ roleCode: 'SYSTEM_ADMIN' });
    expect(transaction.role_permission.deleteMany).toHaveBeenCalledTimes(1);
  });
});
