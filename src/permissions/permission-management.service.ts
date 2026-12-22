import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma-app/client';
import { RoleCode, ROLE_CODES } from '../roles/role.dto';
import { MODULE_PERMISSION_CODES } from './permission-action-map';
import { PermissionModule } from './permission-catalog';
import { PermissionManagementRepository } from './permission-management.repository';

export const M04_READ_PERMISSION = MODULE_PERMISSION_CODES.M04_READ;
export const M04_WRITE_PERMISSION = MODULE_PERMISSION_CODES.M04_WRITE;

@Injectable()
export class PermissionManagementService {
  private readonly logger = new Logger(PermissionManagementService.name);

  constructor(private readonly repository: PermissionManagementRepository) {}

  async listCatalog(
    moduleCategory: PermissionModule | undefined,
    permissionCodes: string[],
  ) {
    this.assertPermission(permissionCodes, M04_READ_PERMISSION);
    try {
      return await this.repository.listCatalog(moduleCategory);
    } catch {
      this.logger.error('Permission catalog query failed.');
      throw this.unavailable();
    }
  }

  async findRoleMapping(roleCode: string, permissionCodes: string[]) {
    this.assertPermission(permissionCodes, M04_READ_PERMISSION);
    const code = this.parseRoleCode(roleCode);
    try {
      return await this.repository.findRoleMapping(code);
    } catch (error) {
      this.rethrowKnown(error);
      this.logger.error('Role permission mapping query failed.');
      throw this.unavailable();
    }
  }

  async replaceRolePermissions(
    roleCode: string,
    permissionCodes: string[],
    actorPermissionCodes: string[],
  ) {
    this.assertPermission(actorPermissionCodes, M04_WRITE_PERMISSION);
    const code = this.parseRoleCode(roleCode);
    if (new Set(permissionCodes).size !== permissionCodes.length) {
      throw new BadRequestException({
        code: 'DUPLICATE_PERMISSION_CODES',
        message: 'The permissionCodes list must not contain duplicates.',
      });
    }

    try {
      return await this.repository.replaceRolePermissions(
        code,
        permissionCodes,
      );
    } catch (error) {
      this.rethrowKnown(error);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        this.logger.error(
          'Role permission update serialization retry exhausted.',
        );
        throw new ServiceUnavailableException({
          code: 'ROLE_PERMISSION_RETRY_REQUIRED',
          message:
            'The role permissions could not be updated. Retry the request.',
        });
      }
      this.logger.error('Role permission update failed.');
      throw this.unavailable();
    }
  }

  private parseRoleCode(value: string): RoleCode {
    if ((ROLE_CODES as readonly string[]).includes(value)) {
      return value as RoleCode;
    }
    throw new NotFoundException({
      code: 'ROLE_NOT_FOUND',
      message: 'The requested role does not exist.',
    });
  }

  private assertPermission(codes: string[], required: string): void {
    if (!codes.includes(required)) {
      throw new ForbiddenException({
        code: 'M04_PERMISSION_REQUIRED',
        message: 'You are not allowed to perform this permission operation.',
      });
    }
  }

  private rethrowKnown(error: unknown): void {
    if (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException ||
      error instanceof ServiceUnavailableException
    ) {
      throw error;
    }
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'PERMISSION_SERVICE_UNAVAILABLE',
      message: 'Permission management is temporarily unavailable.',
    });
  }
}
