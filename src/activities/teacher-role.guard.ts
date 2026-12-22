import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';

@Injectable()
export class TeacherRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.auth.permissionSnapshot.roleCodes.includes('TEACHER')) {
      throw new ForbiddenException({
        code: 'M06_TEACHER_ROLE_REQUIRED',
        message:
          'The teacher role is required for teaching activity operations.',
      });
    }
    return true;
  }
}
