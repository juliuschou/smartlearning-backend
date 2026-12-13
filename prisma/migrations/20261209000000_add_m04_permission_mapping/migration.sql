-- M04 V1 permission catalog and initial role mappings.
-- The catalog is system-maintained; this migration is additive and safe to replay.
INSERT INTO app.permission (permission_code, name, description, module_category, status)
VALUES
  ('M04_READ', '角色—功能對應檢視', '查詢系統權限目錄及固定角色目前完整的角色—功能對應。', '角色與功能對應', 'ENABLED'::app.permission_status_e),
  ('M04_WRITE', '角色—功能對應維護', '以完整權限集合原子更新固定角色的角色—功能對應。', '角色與功能對應', 'ENABLED'::app.permission_status_e),
  ('M05_READ', '題庫檢視', '查詢及檢視題庫；仍須檢查題庫擁有者範圍。', '題庫', 'ENABLED'::app.permission_status_e),
  ('M05_WRITE', '題庫維護', '建立、編輯、刪除、複製及分類題庫；仍須檢查題庫擁有者範圍。', '題庫', 'ENABLED'::app.permission_status_e),
  ('M06_READ', '教學活動檢視', '查詢及檢視教學活動；仍須檢查主持老師及活動範圍。', '教學活動', 'ENABLED'::app.permission_status_e),
  ('M06_WRITE', '教學活動維護', '建立、修改、管理加入資訊及結束教學活動；仍須檢查主持老師與活動狀態。', '教學活動', 'ENABLED'::app.permission_status_e),
  ('M07_READ', '即時控制台檢視', '查詢即時控制台資訊；仍須檢查活動主持者與活動範圍。', '即時控制台', 'ENABLED'::app.permission_status_e),
  ('M07_WRITE', '即時控制台操作', '控制題目、公布及即時活動；仍須檢查活動主持者與活動狀態。', '即時控制台', 'ENABLED'::app.permission_status_e),
  ('M09_READ', '即時統計與結果檢視', '查詢即時統計、活動成果及排行榜；仍須檢查活動資源範圍。', '即時統計與結果分析', 'ENABLED'::app.permission_status_e),
  ('M09_WRITE', '即時統計與結果管理', '管理即時統計與結果呈現；仍須檢查活動資源及業務狀態。', '即時統計與結果分析', 'ENABLED'::app.permission_status_e),
  ('M10_READ', '系統設定與營運監控檢視', '查詢系統設定及進行中活動監控。', '系統設定與營運監控', 'ENABLED'::app.permission_status_e),
  ('M10_WRITE', '系統設定維護', '依核准權限矩陣維護系統設定。', '系統設定與營運監控', 'ENABLED'::app.permission_status_e),
  ('M11_READ', '分組與團隊競賽檢視', '查詢活動分組與團隊競賽資訊；仍須檢查主持者、模式及活動範圍。', '分組與團隊競賽', 'ENABLED'::app.permission_status_e),
  ('M11_WRITE', '分組與團隊競賽維護', '設定分組、調整隊伍及管理團隊競賽；仍須檢查主持者、模式及活動狀態。', '分組與團隊競賽', 'ENABLED'::app.permission_status_e),
  ('ORGANIZATION_COMPETITION_MANAGE', '組織間競賽管理', 'P1 預定功能；V1 停用，不可指派且不得通過授權檢查。', '分組與團隊競賽', 'DISABLED'::app.permission_status_e)
ON CONFLICT (permission_code) DO NOTHING;

-- SYSTEM_ADMIN remains independent from TEACHER capabilities. M04_WRITE and
-- M03_WRITE are both required by the last-administrator capability invariant.
INSERT INTO app.role_permission (role_id, permission_id)
SELECT role_record.id, permission_record.id
FROM (VALUES
  ('SYSTEM_ADMIN', 'M04_READ'),
  ('SYSTEM_ADMIN', 'M04_WRITE'),
  ('SYSTEM_ADMIN', 'M10_READ'),
  ('SYSTEM_ADMIN', 'M10_WRITE'),
  ('TEACHER', 'M05_READ'),
  ('TEACHER', 'M05_WRITE'),
  ('TEACHER', 'M06_READ'),
  ('TEACHER', 'M06_WRITE'),
  ('TEACHER', 'M07_READ'),
  ('TEACHER', 'M07_WRITE'),
  ('TEACHER', 'M09_READ'),
  ('TEACHER', 'M11_READ'),
  ('TEACHER', 'M11_WRITE')
) AS defaults(role_code, permission_code)
JOIN app.role AS role_record ON role_record.role_code = defaults.role_code
JOIN app.permission AS permission_record
  ON permission_record.permission_code = defaults.permission_code
WHERE role_record.status = 'ENABLED'::app.role_status_e
  AND permission_record.status = 'ENABLED'::app.permission_status_e
ON CONFLICT (role_id, permission_id) DO NOTHING;
