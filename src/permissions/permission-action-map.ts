export const MODULE_PERMISSION_CODES = {
  M02_READ: 'M02_READ',
  M02_WRITE: 'M02_WRITE',
  M03_READ: 'M03_READ',
  M03_WRITE: 'M03_WRITE',
  M04_READ: 'M04_READ',
  M04_WRITE: 'M04_WRITE',
  M05_READ: 'M05_READ',
  M05_WRITE: 'M05_WRITE',
  M06_READ: 'M06_READ',
  M06_WRITE: 'M06_WRITE',
} as const;

export type PermissionAction = {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  route: string;
  permissionCode: string;
};

/**
 * Auditable permission mapping for the API actions implemented in this backend.
 * Catalog entries for modules without controllers are not API coverage claims;
 * their concrete routes must be added when those modules are implemented.
 * Resource-owner, activity-host, business-state, CSRF, and authentication checks
 * remain additional independent controls in the owning module.
 */
export const PERMISSION_ACTION_MAP: readonly PermissionAction[] = [
  {
    method: 'GET',
    route: '/roles',
    permissionCode: MODULE_PERMISSION_CODES.M02_READ,
  },
  {
    method: 'GET',
    route: '/roles/:roleCode',
    permissionCode: MODULE_PERMISSION_CODES.M02_READ,
  },
  {
    method: 'PATCH',
    route: '/roles/:roleCode/status',
    permissionCode: MODULE_PERMISSION_CODES.M02_WRITE,
  },
  {
    method: 'GET',
    route: '/teachers',
    permissionCode: MODULE_PERMISSION_CODES.M03_READ,
  },
  {
    method: 'GET',
    route: '/teachers/:accountId',
    permissionCode: MODULE_PERMISSION_CODES.M03_READ,
  },
  {
    method: 'GET',
    route: '/teachers/:accountId/activities',
    permissionCode: MODULE_PERMISSION_CODES.M03_READ,
  },
  {
    method: 'PATCH',
    route: '/teachers/:accountId',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers/batch',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers/:accountId/disable',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers/:accountId/activate',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers/:accountId/reactivate',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers/:accountId/invitation/resend',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'POST',
    route: '/teachers/:accountId/password-reset',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'PATCH',
    route: '/teachers/:accountId/roles',
    permissionCode: MODULE_PERMISSION_CODES.M03_WRITE,
  },
  {
    method: 'GET',
    route: '/permissions',
    permissionCode: MODULE_PERMISSION_CODES.M04_READ,
  },
  {
    method: 'GET',
    route: '/permissions/roles/:roleCode',
    permissionCode: MODULE_PERMISSION_CODES.M04_READ,
  },
  {
    method: 'PUT',
    route: '/permissions/roles/:roleCode',
    permissionCode: MODULE_PERMISSION_CODES.M04_WRITE,
  },
  {
    method: 'GET',
    route: '/activities',
    permissionCode: MODULE_PERMISSION_CODES.M06_READ,
  },
  {
    method: 'GET',
    route: '/activities/:activityId',
    permissionCode: MODULE_PERMISSION_CODES.M06_READ,
  },
  {
    method: 'POST',
    route: '/activities',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'PATCH',
    route: '/activities/:activityId/settings',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'POST',
    route: '/activities/:activityId/grouping/confirm',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'POST',
    route: '/activities/:activityId/grouping/unlock-rebuild',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'POST',
    route: '/activities/:activityId/join-information',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'POST',
    route: '/activities/:activityId/join-information/revoke',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'POST',
    route: '/activities/:activityId/start',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'POST',
    route: '/activities/:activityId/end',
    permissionCode: MODULE_PERMISSION_CODES.M06_WRITE,
  },
  {
    method: 'GET',
    route: '/question-sets',
    permissionCode: MODULE_PERMISSION_CODES.M05_READ,
  },
  {
    method: 'GET',
    route: '/question-sets/:questionSetId',
    permissionCode: MODULE_PERMISSION_CODES.M05_READ,
  },
  {
    method: 'POST',
    route: '/question-sets',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'PATCH',
    route: '/question-sets/:questionSetId',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'DELETE',
    route: '/question-sets/:questionSetId',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'POST',
    route: '/question-sets/:questionSetId/restore',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'POST',
    route: '/question-sets/:questionSetId/copy',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'PUT',
    route: '/question-sets/:questionSetId/tags',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'POST',
    route: '/question-sets/:questionSetId/questions',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'PATCH',
    route: '/question-sets/:questionSetId/questions/:questionId',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
  {
    method: 'DELETE',
    route: '/question-sets/:questionSetId/questions/:questionId',
    permissionCode: MODULE_PERMISSION_CODES.M05_WRITE,
  },
];
