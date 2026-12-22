-- M06 activity display settings. Nullable values preserve the platform policy
-- default until an administrator-defined default is available.
ALTER TABLE app.teaching_session
  ADD COLUMN anonymous_mode boolean,
  ADD COLUMN nickname_enabled boolean;

COMMENT ON COLUMN app.teaching_session.anonymous_mode IS
  'M06 anonymous display setting; NULL means no activity-level override.';
COMMENT ON COLUMN app.teaching_session.nickname_enabled IS
  'M06 nickname setting; NULL means no activity-level override.';
