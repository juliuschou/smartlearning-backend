import { validate } from 'class-validator';
import {
  PermissionCatalogQueryDto,
  ReplaceRolePermissionsDto,
} from './permission-management.dto';

describe('Permission management DTOs', () => {
  it('accepts only a known permission module category', async () => {
    const valid = new PermissionCatalogQueryDto();
    valid.moduleCategory = '題庫';
    await expect(validate(valid)).resolves.toHaveLength(0);

    const invalid = new PermissionCatalogQueryDto();
    invalid.moduleCategory = 'unknown' as never;
    await expect(validate(invalid)).resolves.toHaveLength(1);
  });

  it('rejects duplicate permission codes at the request boundary', async () => {
    const dto = new ReplaceRolePermissionsDto();
    dto.permissionCodes = ['M05_READ', 'M05_READ'];

    const errors = await validate(dto);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'permissionCodes' }),
      ]),
    );
  });

  it('accepts an empty complete set for roles without protected admin capability', async () => {
    const dto = new ReplaceRolePermissionsDto();
    dto.permissionCodes = [];

    await expect(validate(dto)).resolves.toHaveLength(0);
  });
});
