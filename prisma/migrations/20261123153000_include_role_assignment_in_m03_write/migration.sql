-- M03-09 role assignment is authorized by the existing M03_WRITE permission.
-- Additive update: do not rewrite the already-applied M03 permission seed migration.
UPDATE app.permission
SET description = '建立及維護老師正式帳號、發起邀請與管理角色指派。',
    updated_at = statement_timestamp()
WHERE permission_code = 'M03_WRITE';
