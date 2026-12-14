# 2026-12-13 M05 題庫管理實作

## Goal
依 M05 驗收規格實作題庫管理 API（M05-01～M05-06）。計畫檔：~/.claude/plans/transient-weaving-hoare.md

## Checklist
- [x] 權限登錄：permission-action-map.ts 加 M05_READ/M05_WRITE 與 routes
- [x] src/question-sets/ 模組骨幹（module/controller/service/repository + DTOs + responses）
- [x] DTO/題型規則驗證 spec
- [x] service spec（權限/規則/404/複製命名）
- [x] repository spec
- [x] app.module 註冊
- [x] test/question-sets.integration-spec.ts + fixture
- [x] Verify：lint/format/typecheck/prisma validate/單元/整合/build/openapi export/命名檢查

## Working Notes
- Schema 完備不需 migration；M05_READ/W 已在 catalog+seed；僅缺 action map 登錄。
- 授權模式：service 手動檢查 permissionCodes；owner 檢查 SQL WHERE（404 不洩漏）。
- D10 最後提交者勝：不帶版本檢查。
- 選項唯一靠 DB 索引 uq_option_text_unique_in_q（lower(trim(option_text))）；tag 唯一 uq_tag_owner_name。
- integration 需 disposable test DB；執行前確認 docker preflight。

## Results
- M05 題庫管理 API（M05-01～M05-06）實作完成：src/question-sets/（module/controller/service/repository/DTOs）、permission-action-map 登錄 M05_READ/M05_WRITE、app.module 註冊、test/question-sets.integration-spec.ts。
- 測試環境：全新 disposable test DB run_id 20261213121216-c88973fb（project sltest-20261213121216-c88973fb，port 5432 loopback，6 migrations，0 業務資料列），舊測試 run volumes 由使用者手動刪除後重建。
- 驗證（2026-12-13）：
  - test:integration（TEST_DB_RUN_ID=20261213121216-c88973fb）：8 suites / 33 passed / 1 skipped，exit 0。
  - 單元測試、lint:check、format:check、typecheck：全綠（修正 M05 新碼 unused imports 與 prettier 格式後重跑）。
- 未 commit；待使用者 review。
- 測試環境 cleanup：run 20261213121216-c88973fb 的容器/network/2 volumes 已以精確名稱刪除，僅剩 dev-db 資源。
