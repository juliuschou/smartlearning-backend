# 2026-12-22 CI Prisma Client generation fix

## Goal / Acceptance criteria
- Ensure each isolated CI job that compiles/tests Prisma imports generates the ignored `generated/prisma-app` client before use.
- Client generation must be database-independent; generated files and secrets are not committed.

## Checklist
- [x] Confirm CI failure is caused by missing generated Prisma Client in isolated OpenAPI and Unit tests jobs.
- [x] Verify the Prisma 7 generate command using the repo schema without database access.
- [x] Add generation steps to the OpenAPI and Unit tests jobs only.
- [x] Run Prisma generation, build, full unit tests, OpenAPI export/client/name checks, and workflow formatting checks.
- [x] Record results and remaining CI limitations.

## Results
- `./node_modules/.bin/prisma generate --schema prisma/schema.prisma`: PASS; generated Prisma Client 7.10.1 to the ignored output directory without database access.
- `npm run build`: PASS.
- `npm test -- --runInBand`: PASS (41 suites / 302 tests).
- `npm run openapi:export`: PASS; output is under ignored `dist/`.
- `npm run openapi:client:check`: PASS; generated client typings under ignored `dist/`.
- `npm run openapi:names:check`: PASS (55 curated glossary rules).
- `node_modules/.bin/prettier --check .github/workflows/ci.yml`: PASS.
- `git diff --check`: PASS. No DB/Docker commands were used. Remote CI has not yet been rerun on this follow-up branch.

## Working Notes
- PR #7 was merged; work is on follow-up branch `fix/ci-prisma-client-generation` from latest `origin/main`.
- Generated Prisma Client output is ignored under `generated/prisma-app`; do not commit it.
- The migration job is isolated and does not share generated files with other jobs; it does not need this step.

---

# 2026-12-22 M06 PUBLIC_APP_URL 環境設定修正

## Goal / Acceptance criteria
- 修正活動加入資訊缺少或無效 `PUBLIC_APP_URL` 的設定問題；錯誤設定在啟動時明確拒絕且不洩漏設定值。
- 所有適用的 tracked `.env*.example` 宣告 HTTP(S) 前端 base URL；不得修改任何實際 `.env` 或憑證。
- 有效 URL 可正常傳入加入資訊服務；除缺少/無效設定由 runtime 503 改為 startup fail-fast 外，既有 API response contract 不變。

## Checklist
- [x] 實作啟動時 `PUBLIC_APP_URL` 格式驗證，並由 controller 使用 AuthConfig/ConfigService。
- [x] 同步更新所有適用的 app environment templates（含 production/staging；MinIO/CP8 專用模板不配置 app env）。
- [x] 補上缺值、協定/認證/路徑/query 格式錯誤與有效值測試。
- [x] 執行 targeted tests、typecheck、lint、format 與模板完整性檢查。
- [x] 記錄 Results 與未驗證事項。

## Working Notes
- 使用 `src/main.ts` 現有 `AuthConfig` fail-fast assertion pattern；目前 controller 延遲至 endpoint 才讀 `process.env.PUBLIC_APP_URL`。
- 只更新 tracked example templates；`.env.development`、`.env.test`、`.env.production`、`.env.sandbox-rehearsal` 等實際檔案保留不動。

## Results
- `AuthConfig.publicAppUrl` 透過 `ConfigService` 驗證必填、HTTP(S)、hostname，拒絕 credentials/path/query/fragment/trailing slash；`src/main.ts` 在 listen 前讀取驗證值，因此設定錯誤會 fail fast。活動 controller 改用 `AuthConfig`，加入資訊 URL 組合仍由既有 repository/service 邏輯處理。
- `.env.example`、`.env.development.example`、`.env.test.example`、`.env.production.example`、`ops/staging-replica/.env.staging.example` 已宣告 key；production sample 的 `CORS_ORIGIN` 與 `PUBLIC_APP_URL` 同為可替換的 HTTPS frontend placeholder。MinIO rehearsal 與 CP8 範例不屬 Nest app env 模板，未加 app 設定。
- 驗證：`npm test -- --runInBand auth.config.spec.ts activities.controller.spec.ts` PASS（2 suites / 8 tests）；`npm run typecheck` PASS；`npm run lint:check` PASS；`npm run format:check` PASS；`git diff --check` PASS。環境模板 grep 確認 5 個 app env templates 都有設定。
- 未改任何實際 `.env`。實際開發環境 `.env.development` 目前缺少 `PUBLIC_APP_URL`，所以依新 fail-fast 行為啟動會失敗；使用者需在該本機檔新增 `PUBLIC_APP_URL=http://localhost:3001`（並在 deployment env 設定真實前端 origin），再重啟 backend。其餘實際 `.env` 未在本次核驗，亦未修改；未跑 DB integration/Docker。

---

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

---

# 2026-12-15 M06 教學活動管理實作

## Goal / Acceptance criteria
依 `M06 教學活動管理—使用者需求與驗收規格.md` 實作 M06 API；授權及主持者範圍檢查、題目快照、活動清單分頁、設定／模式鎖定、加入資訊與冪等結束均符合規格，OpenAPI 與測試同步更新。

## Checklist
- [x] 盤點 M06 schema、M05 題庫快照、auth/permission、API 慣例及既有 lifecycle 邊界
- [x] 新增 activities 模組及 DTO/response/errors/controller/service/repository
- [x] 建立活動、題目快照、活動檢視與分頁清單
- [x] 設定驗證及分組確認／解鎖重建／首道計分題鎖定原子狀態轉換
- [x] 加入資訊輪替／撤銷及活動冪等結束
- [x] 新增 M06 integration spec，覆蓋建立／冪等、權限與 owner scope、分組歷史、加入資訊、活動結束及 DB trigger
- [x] 完成成功的 M06 integration run（team_no 回歸斷言改為分別驗證封存／有效分組的 1-based 順序；全新隔離 run 通過）
- [x] 驗證 lint/format/typecheck/build/Prisma schema；OpenAPI 以 in-memory unit contract test 驗證
- [x] 檢查 diff 並整理結果與未驗證項目

## Working Notes
- 已有 M06 權限 catalog、活動核心資料表及不可變題目快照模型；route map 原先缺 M06 routes，已補登。新增 `anonymous_mode`／`nickname_enabled` 與 `session_team.is_active` schema 欄位及 migrations，僅獲授權修改檔案，未執行 migration。
- TEAM 重建透過 `is_active=false` 保留舊隊伍與隊員關聯，再建有效隊伍；唯一性只套用有效隊伍；相同設定重送不會再次重建隊伍。
- 活動建立及加入資訊建立／輪替要求 `Idempotency-Key`；重送一致請求重播原結果，同 key 不同活動／資源請求回覆衝突。
- 首道計分題開放時由資料庫 trigger 在相同交易設定活動模式鎖定並鎖住有效隊伍；不另提供可提前呼叫的 HTTP 鎖定操作。
- 嚴禁未經明確同意執行 migration、DDL、Compose 啟動或會隱式改 DB 的整合測試。
- 高風險範圍：活動授權、不可變快照與併發生命週期；以新增模組為主，可透過 revert 回復。

## Results
- 新增 `src/activities/` M06 controller/service/repository、DTO、回應、guard 及測試；註冊活動模組與 M06 permission route map。
- 新增三個 additive migration 與 Prisma schema 欄位；依使用者授權，migration 只套用於三個新建的 disposable test DB run，測試環境皆已精確清理，未接觸 `smartlearning-dev-db`。
- 驗證（2026-12-15）：目標 Jest unit suites 4/4、26/26 tests 通過；`npm run lint:check`、`npm run format:check`、`npm run typecheck`、`npm run build`、`npm run prisma:dev:validate` 全通過；`git diff --check` 無錯誤。
- M06 integration spec 曾發現並修正三項問題：ActivitiesModule 缺少 Auth/Prisma module imports、JSONB builder bind parameter 未明確 cast、分組重建使用不存在的 `SETTLED` enum literal（改為資料庫定義的 `COMPLETED`）。整合測試未取得成功結果：修正前的兩次 API 執行分別因上述 SQL 問題回覆 503；修正後最後一次命令被 auto-mode 安全檢查阻擋，該次 0 tests 執行。故 M06 真實 DB integration 行為仍未驗證通過。
- disposable DB run IDs：`20261215111909-7b34b917`、`20261215114038-28d65a3a`、`20261215114906-77a62919`；三個 run 的容器、資料／秘密 volumes 及 networks 均依核准範圍清理。最後 `db:test:preflight` PASS；只剩開發 DB 資源。
- OpenAPI routes 以不連資料庫的 in-memory unit spec 驗證；未執行 `npm run openapi:export`。未 commit。
- M06 team history regression correction：`test/activities.integration-spec.ts` 改為分別斷言 inactive 舊隊伍與 active 新隊伍各自按 `team_no` 排序（兩組均為 1-based）；未改 production numbering。
- 最新驗證（2026-12-15）：`TEST_DB_RUN_ID=20261215140339-1d9cc55f NODE_ENV=test npm run test:integration -- --runTestsByPath test/activities.integration-spec.ts` PASS（1 suite / 1 test）；9 migrations 全數成功，`db:test:assert-integration` PASS。通過後精確移除該 run 的容器、兩個 volumes、兩個 networks；資源查詢為空，最終 `db:test:preflight` PASS。

## 2026-12-17 修正：M06 活動設定在 TEAM 模式下的保存失敗

### 問題
UI 在 TEAM 活動按「保存活動設定」一律回 400，前端只顯示通用文案「提交內容不符合欄位或契約規則，整筆未保存」。

### 根因
`ActivitiesRepository.updateSettings` 要求 `teamCount` 與 `teamNames` 必須成對提供；UI 只送 `teamNames`（且 `groupingMode === "TEAM"` 時一律送出），因此任何 TEAM 活動的 PATCH 都會被配對檢查擋下。

### Checklist
- [x] 後端移除成對規則：`teamNames` 為隊伍組成唯一來源，`teamCount` 只能用來與長度比對，單獨提供會被拒。
- [x] TEAM 模式的 `teamNames` 加上 2–10 隊、非空白、不重複、長度 ≤30 的驗證（與 unlockAndRebuild 一致）。
- [x] 由 INDIVIDUAL 切換到 TEAM 且未提供 `teamNames` 時拒絕，避免留下空分組。
- [x] Swagger DTO 描述補上契約規則。
- [x] UI：`teamNames` 只在真正變更時送出；切到 TEAM 但無隊名時本地先擋。
- [x] UI：模式選單改為受控，切換到 TEAM 時即時顯示隊名欄位。
- [x] UI：錯誤映射改用後端實際錯誤碼（`M06_*`），保留舊別名相容。
- [x] 單元測試：repository 5 個新案例；UI 新增 1 個案例並修正既有 2 個。
- [ ] 整合測試：新增回歸案例（只改 leaderboard_mode、單獨 teamCount、隊名不足）— **未執行**，見下方阻礙。

### 驗證（2026-12-17）
- `npm run typecheck`：PASS
- `npm run lint:check`：PASS
- `npm test`：40 suites / 298 tests PASS
- UI `npm run typecheck` / `eslint`：PASS
- UI `vitest run`：17 files / 155 tests PASS

### 未驗證 / 阻礙
- `test/activities.integration-spec.ts` 的新回歸案例需要全新的拋棄式 test DB。`db:test:preflight` 因既有 `sltest-20261216140038-1d900e5b` 容器（run 於 2026-12-16，已運行約 25 小時）而 FAIL。依規則不得 `docker start` 重用、也不得自行刪除；需使用者決定保留或清理後再建立新 run。

### 追加修正（2026-12-17）：加入資訊按鈕與 PUBLIC_APP_URL

- [x] `PUBLIC_APP_URL` 補進 `.env.example`、`.env.development.example`、`.env.test.example`，註明缺少時回 503 `M06_JOIN_URL_UNAVAILABLE`。
- [x] controller 抽出 `publicAppUrl()`：缺少設定時以 `Logger.error` 記錄設定名稱（不記錄值），對外維持通用 503。
- [x] 列表／明細查詢新增 `hasJoinInformation`（`EXISTS` 有效 `session_join_info`），並加入 `ActivityResponseDto`。
- [x] UI 改以列表列的 `hasJoinInformation` 決定「產生」或「輪替」，不再依賴明細面板狀態。
- [x] 「產生加入資訊」也加上確認視窗（後端 create 同樣會作廢既有的一組）。
- [x] 測試：新增 `activities.controller.spec.ts`（缺少／正常設定）、OpenAPI schema 檢查、UI 回歸 2 案例。
- [x] lessons 追加兩條：範例環境檔同步、破壞性操作依資料自身狀態判斷。

驗證（2026-12-17 追加）：後端 typecheck／lint:check／format:check PASS，`npm test` 41 suites / 301 tests PASS；UI typecheck／eslint PASS，vitest 17 files / 157 tests PASS。
仍未執行：整合測試（既有 `sltest-20261216140038-1d900e5b` 容器佔用 run identity，preflight FAIL）。

### 整合測試補驗（2026-12-17，使用既有 run）

- 使用既有 `sltest-20261216140038-1d900e5b`（Docker context `default`、healthy、migration 9/9）。
- 該 run 原有 38 筆人工 seed／UI 演練殘留；經使用者授權在該容器內 `TRUNCATE` 34 張 `app` 業務表（保留 `_prisma_migrations` 與 role／permission 基線），未動開發 DB、未刪容器／volume。
- 清空後 `db:test:assert-integration` PASS。
- `test/activities.integration-spec.ts` PASS（含本次新增的三個回歸斷言：只改 leaderboardMode、單獨 teamCount 被拒、隊名不足被拒）。
- 另以「每個套件前重置為空基線」的方式逐一執行全部 11 個整合套件，全部 PASS（合計 35 passed / 1 skipped）。
  - 全量 `npm run test:integration` 一次跑完會失敗，屬設計行為：每個套件都要求空基線，前一套件留下的資料會讓後續套件在 `assertTestTarget` 被拒。
- 收尾：最後一個套件留下的資料再次清空，`db:test:assert-integration` 回到 PASS；容器與 volume 保留未刪。
- **未驗證**：`test/ui-teacher-account.integration-spec.ts` 與 `teacher-pagination` 的 `TEST_*_ALLOW_EXISTING / KEEP_*` 模式未測；本次僅走預設的空基線路徑。
