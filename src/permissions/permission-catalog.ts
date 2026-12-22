export type PermissionModule =
  | '角色'
  | '老師維護'
  | '角色與功能對應'
  | '題庫'
  | '教學活動'
  | '即時控制台'
  | '即時統計與結果分析'
  | '系統設定與營運監控'
  | '分組與團隊競賽';

export interface PermissionDefinition {
  permissionCode: string;
  name: string;
  description: string;
  moduleCategory: PermissionModule;
  status: 'ENABLED' | 'DISABLED';
}

/**
 * The V1 catalog is defined by the M04 contract and the module specifications.
 * Learner actions (M08) are credential/scope based, not formal role permissions.
 */
export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  {
    permissionCode: 'M02_READ',
    name: '角色檢視',
    description: '查詢固定角色清單、角色明細及角色目前的功能授權摘要。',
    moduleCategory: '角色',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M02_WRITE',
    name: '角色狀態維護',
    description: '啟用或停用固定角色；不得修改角色基本資料或刪除角色。',
    moduleCategory: '角色',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M03_READ',
    name: '老師帳號查詢',
    description: '查詢老師帳號清單、明細及帳號狀態。',
    moduleCategory: '老師維護',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M03_WRITE',
    name: '老師帳號建立與維護',
    description: '建立及維護老師正式帳號、發起邀請與管理角色指派。',
    moduleCategory: '老師維護',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M04_READ',
    name: '角色—功能對應檢視',
    description: '查詢系統權限目錄及固定角色目前完整的角色—功能對應。',
    moduleCategory: '角色與功能對應',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M04_WRITE',
    name: '角色—功能對應維護',
    description: '以完整權限集合原子更新固定角色的角色—功能對應。',
    moduleCategory: '角色與功能對應',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M05_READ',
    name: '題庫檢視',
    description: '查詢及檢視題庫；仍須檢查題庫擁有者範圍。',
    moduleCategory: '題庫',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M05_WRITE',
    name: '題庫維護',
    description: '建立、編輯、刪除、複製及分類題庫；仍須檢查題庫擁有者範圍。',
    moduleCategory: '題庫',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M06_READ',
    name: '教學活動檢視',
    description: '查詢及檢視教學活動；仍須檢查主持老師及活動範圍。',
    moduleCategory: '教學活動',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M06_WRITE',
    name: '教學活動維護',
    description:
      '建立、修改、管理加入資訊及結束教學活動；仍須檢查主持老師與活動狀態。',
    moduleCategory: '教學活動',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M07_READ',
    name: '即時控制台檢視',
    description: '查詢即時控制台資訊；仍須檢查活動主持者與活動範圍。',
    moduleCategory: '即時控制台',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M07_WRITE',
    name: '即時控制台操作',
    description: '控制題目、公布及即時活動；仍須檢查活動主持者與活動狀態。',
    moduleCategory: '即時控制台',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M09_READ',
    name: '即時統計與結果檢視',
    description: '查詢即時統計、活動成果及排行榜；仍須檢查活動資源範圍。',
    moduleCategory: '即時統計與結果分析',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M09_WRITE',
    name: '即時統計與結果管理',
    description: '管理即時統計與結果呈現；仍須檢查活動資源及業務狀態。',
    moduleCategory: '即時統計與結果分析',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M10_READ',
    name: '系統設定與營運監控檢視',
    description: '查詢系統設定及進行中活動監控。',
    moduleCategory: '系統設定與營運監控',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M10_WRITE',
    name: '系統設定維護',
    description: '依核准權限矩陣維護系統設定。',
    moduleCategory: '系統設定與營運監控',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M11_READ',
    name: '分組與團隊競賽檢視',
    description: '查詢活動分組與團隊競賽資訊；仍須檢查主持者、模式及活動範圍。',
    moduleCategory: '分組與團隊競賽',
    status: 'ENABLED',
  },
  {
    permissionCode: 'M11_WRITE',
    name: '分組與團隊競賽維護',
    description:
      '設定分組、調整隊伍及管理團隊競賽；仍須檢查主持者、模式及活動狀態。',
    moduleCategory: '分組與團隊競賽',
    status: 'ENABLED',
  },
  {
    permissionCode: 'ORGANIZATION_COMPETITION_MANAGE',
    name: '組織間競賽管理',
    description: 'P1 預定功能；V1 停用，不可指派且不得通過授權檢查。',
    moduleCategory: '分組與團隊競賽',
    status: 'DISABLED',
  },
] as const;

export const DISABLED_V1_PERMISSION_CODES = new Set([
  'ORGANIZATION_COMPETITION_MANAGE',
]);

export const SYSTEM_ADMIN_DEFAULT_PERMISSION_CODES = [
  'M02_READ',
  'M02_WRITE',
  'M03_READ',
  'M03_WRITE',
  'M04_READ',
  'M04_WRITE',
  'M10_READ',
  'M10_WRITE',
] as const;

export const TEACHER_DEFAULT_PERMISSION_CODES = [
  'M05_READ',
  'M05_WRITE',
  'M06_READ',
  'M06_WRITE',
  'M07_READ',
  'M07_WRITE',
  'M09_READ',
  'M11_READ',
  'M11_WRITE',
] as const;
