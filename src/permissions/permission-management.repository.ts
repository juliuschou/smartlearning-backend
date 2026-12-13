import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma-app/client';
import { PrismaService } from '../database/prisma.service';
import { lockRoleIntegrityInvariants } from '../roles/role-invariants';
import { RoleCode } from '../roles/role.dto';
import {
  DISABLED_V1_PERMISSION_CODES,
  PERMISSION_CATALOG,
  PermissionModule,
} from './permission-catalog';

const REQUIRED_ADMIN_PERMISSION_CODES = ['M03_WRITE', 'M04_WRITE'] as const;

@Injectable()
export class PermissionManagementRepository {
  constructor(private readonly prismaService: PrismaService) {}

  async listCatalog(moduleCategory?: PermissionModule) {
    const rows = await this.prismaService.client.permission.findMany({
      where: moduleCategory ? { module_category: moduleCategory } : undefined,
      orderBy: [{ module_category: 'asc' }, { permission_code: 'asc' }],
      select: {
        permission_code: true,
        name: true,
        description: true,
        module_category: true,
        status: true,
      },
    });

    this.assertCatalog(rows, moduleCategory);
    return rows.map((permission) => this.toCatalogEntry(permission));
  }

  async findRoleMapping(roleCode: RoleCode) {
    const role = await this.prismaService.client.role.findUnique({
      where: { role_code: roleCode },
      select: { id: true, role_code: true, status: true },
    });
    if (!role) {
      throw new NotFoundException({
        code: 'ROLE_NOT_FOUND',
        message: 'The requested role does not exist.',
      });
    }

    const permissions = await this.prismaService.client.permission.findMany({
      orderBy: [{ module_category: 'asc' }, { permission_code: 'asc' }],
      select: {
        permission_code: true,
        name: true,
        description: true,
        module_category: true,
        status: true,
        role_permission: {
          where: { role_id: role.id },
          select: { role_id: true },
        },
      },
    });

    this.assertCatalog(permissions);
    return {
      roleCode: role.role_code as RoleCode,
      roleStatus: role.status,
      permissions: permissions.map((permission) => ({
        ...this.toCatalogEntry(permission),
        assigned: permission.role_permission.length > 0,
        effective:
          permission.status === 'ENABLED' &&
          !DISABLED_V1_PERMISSION_CODES.has(permission.permission_code) &&
          permission.role_permission.length > 0,
      })),
    };
  }

  async replaceRolePermissions(roleCode: RoleCode, permissionCodes: string[]) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.prismaService.client.$transaction(
          async (transaction) => {
            await lockRoleIntegrityInvariants(transaction);

            const role = await transaction.role.findUnique({
              where: { role_code: roleCode },
              select: { id: true, role_code: true, status: true },
            });
            if (!role) {
              throw new NotFoundException({
                code: 'ROLE_NOT_FOUND',
                message: 'The requested role does not exist.',
              });
            }
            if (role.status !== 'ENABLED') {
              throw new ConflictException({
                code: 'ROLE_NOT_ENABLED',
                message: 'Permissions cannot be changed for a disabled role.',
              });
            }

            const uniqueCodes = [...new Set(permissionCodes)];
            if (uniqueCodes.length !== permissionCodes.length) {
              throw new BadRequestException({
                code: 'DUPLICATE_PERMISSION_CODES',
                message:
                  'The permissionCodes list must not contain duplicates.',
              });
            }

            const supportedCodes = new Set(
              PERMISSION_CATALOG.map(({ permissionCode }) => permissionCode),
            );
            const unsupportedCodes = uniqueCodes.filter(
              (code) => !supportedCodes.has(code),
            );
            if (unsupportedCodes.length > 0) {
              throw new BadRequestException({
                code: 'UNKNOWN_PERMISSION_CODES',
                message: 'One or more permission codes are not in the catalog.',
                invalidPermissionCodes: unsupportedCodes,
              });
            }

            const permissions = await transaction.permission.findMany({
              where: { permission_code: { in: uniqueCodes } },
              select: { id: true, permission_code: true, status: true },
            });
            const foundCodes = new Set(
              permissions.map(({ permission_code }) => permission_code),
            );
            const unknownCodes = uniqueCodes.filter(
              (code) => !foundCodes.has(code),
            );
            if (unknownCodes.length > 0) {
              throw new BadRequestException({
                code: 'UNKNOWN_PERMISSION_CODES',
                message: 'One or more permission codes are not in the catalog.',
                invalidPermissionCodes: unknownCodes,
              });
            }

            const unassignableCodes = permissions
              .filter(
                ({ permission_code, status }) =>
                  status !== 'ENABLED' ||
                  DISABLED_V1_PERMISSION_CODES.has(permission_code),
              )
              .map(({ permission_code }) => permission_code);
            if (unassignableCodes.length > 0) {
              throw new BadRequestException({
                code: 'PERMISSION_CODES_NOT_ASSIGNABLE',
                message:
                  'One or more permissions are disabled and cannot be assigned.',
                invalidPermissionCodes: unassignableCodes,
              });
            }

            if (roleCode === 'SYSTEM_ADMIN') {
              const administrators = await transaction.$queryRaw<
                Array<{ count: bigint }>
              >(Prisma.sql`
            SELECT COUNT(DISTINCT account.id)::bigint AS count
            FROM app.user_account AS account
            JOIN app.user_role AS assignment
              ON assignment.user_account_id = account.id
            JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
            WHERE account.status = 'ACTIVE'::app.user_status_e
              AND assigned_role.role_code = 'SYSTEM_ADMIN'
              AND assigned_role.status = 'ENABLED'::app.role_status_e
          `);
              const administratorCount = administrators[0]?.count ?? 0n;
              const submittedCodes = new Set(uniqueCodes);
              if (
                administratorCount === 0n ||
                REQUIRED_ADMIN_PERMISSION_CODES.some(
                  (code) => !submittedCodes.has(code),
                )
              ) {
                throw new ConflictException({
                  code: 'LAST_SYSTEM_ADMIN_CAPABILITY_REQUIRED',
                  message:
                    'At least one active system administrator must retain account-management and role-permission maintenance access.',
                });
              }
            }

            await transaction.role_permission.deleteMany({
              where: { role_id: role.id },
            });
            if (permissions.length > 0) {
              await transaction.role_permission.createMany({
                data: permissions.map(({ id }) => ({
                  role_id: role.id,
                  permission_id: id,
                })),
              });
            }

            const updatedPermissions = await transaction.permission.findMany({
              orderBy: [{ module_category: 'asc' }, { permission_code: 'asc' }],
              select: {
                permission_code: true,
                name: true,
                description: true,
                module_category: true,
                status: true,
                role_permission: {
                  where: { role_id: role.id },
                  select: { role_id: true },
                },
              },
            });

            this.assertCatalog(updatedPermissions);
            return {
              roleCode: role.role_code as RoleCode,
              roleStatus: role.status,
              permissions: updatedPermissions.map((permission) => ({
                ...this.toCatalogEntry(permission),
                assigned: permission.role_permission.length > 0,
                effective:
                  permission.status === 'ENABLED' &&
                  !DISABLED_V1_PERMISSION_CODES.has(
                    permission.permission_code,
                  ) &&
                  permission.role_permission.length > 0,
              })),
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034' &&
          attempt < 2
        ) {
          // The shared advisory lock serializes invariant writers. Retry with a
          // fresh serializable snapshot so same-role updates remain last-write-wins.
          continue;
        }
        throw error;
      }
    }
  }

  private toCatalogEntry(permission: {
    permission_code: string;
    name: string;
    description: string;
    module_category: string;
    status: string;
  }) {
    return {
      permissionCode: permission.permission_code,
      name: permission.name,
      description: permission.description,
      moduleCategory: permission.module_category,
      status: permission.status,
      assignable:
        permission.status === 'ENABLED' &&
        !DISABLED_V1_PERMISSION_CODES.has(permission.permission_code),
    };
  }

  private assertCatalog(
    rows: Array<{
      permission_code: string;
      name: string;
      description: string;
      module_category: string;
      status: string;
    }>,
    moduleCategory?: PermissionModule,
  ): void {
    const expected = PERMISSION_CATALOG.filter(
      (permission) =>
        moduleCategory === undefined ||
        permission.moduleCategory === moduleCategory,
    );
    const actualByCode = new Map(
      rows.map((permission) => [permission.permission_code, permission]),
    );
    const isComplete =
      rows.length === expected.length &&
      expected.every((permission) => {
        const actual = actualByCode.get(permission.permissionCode);
        return (
          actual !== undefined &&
          actual.name === permission.name &&
          actual.description === permission.description &&
          actual.module_category === permission.moduleCategory &&
          actual.status === permission.status
        );
      });

    if (!isComplete) {
      throw new InternalServerErrorException({
        code: 'PERMISSION_CATALOG_UNAVAILABLE',
        message: 'The permission catalog could not be verified.',
      });
    }
  }
}
