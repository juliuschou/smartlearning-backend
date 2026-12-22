import { PERMISSION_CATALOG } from './permission-catalog';
import { PERMISSION_ACTION_MAP } from './permission-action-map';

describe('PERMISSION_ACTION_MAP', () => {
  it('maps each currently implemented management API action to a known permission', () => {
    const catalogCodes = new Set(
      PERMISSION_CATALOG.map(({ permissionCode }) => permissionCode),
    );

    expect(PERMISSION_ACTION_MAP.length).toBeGreaterThan(0);
    for (const action of PERMISSION_ACTION_MAP) {
      expect(catalogCodes.has(action.permissionCode)).toBe(true);
    }
  });

  it('does not map an HTTP method and route more than once', () => {
    const actionKeys = PERMISSION_ACTION_MAP.map(
      ({ method, route }) => `${method} ${route}`,
    );

    expect(new Set(actionKeys).size).toBe(actionKeys.length);
  });

  it('maps M06 activity routes to the module-specific read and write permissions', () => {
    expect(PERMISSION_ACTION_MAP).toEqual(
      expect.arrayContaining([
        { method: 'GET', route: '/activities', permissionCode: 'M06_READ' },
        {
          method: 'GET',
          route: '/activities/:activityId',
          permissionCode: 'M06_READ',
        },
        { method: 'POST', route: '/activities', permissionCode: 'M06_WRITE' },
        {
          method: 'POST',
          route: '/activities/:activityId/end',
          permissionCode: 'M06_WRITE',
        },
      ]),
    );
  });

  it('uses the module-specific read and write permissions for current APIs', () => {
    expect(PERMISSION_ACTION_MAP).toEqual(
      expect.arrayContaining([
        {
          method: 'GET',
          route: '/permissions',
          permissionCode: 'M04_READ',
        },
        {
          method: 'GET',
          route: '/permissions/roles/:roleCode',
          permissionCode: 'M04_READ',
        },
        {
          method: 'PUT',
          route: '/permissions/roles/:roleCode',
          permissionCode: 'M04_WRITE',
        },
      ]),
    );
  });
});
