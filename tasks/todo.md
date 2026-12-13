# 2026-12-09 M04 Role–Permission Mapping Backend

## Goal / acceptance criteria
- [x] Add a versioned permission catalog with module classification, enabled/assignable status, and disabled P1 permission; seed only spec-approved default mappings.
- [x] Add authenticated M04 catalog and full fixed-role mapping queries, then an atomic full-set replacement endpoint with strict DTO validation and last-write-wins semantics.
- [x] Protect the last effective SYSTEM_ADMIN retaining M04_WRITE and M03_WRITE; serialize mapping changes with role/account invariant writers.
- [x] Preserve login-time permission snapshots for ordinary mapping changes and keep account/role disable revocation behavior intact (existing behavior retained; integration scenario added).
- [x] Update OpenAPI and tests; add an API/Action authorization inventory for current M02–M04 handlers and document that future module routes need entries when implemented.

## Risk & rollback
- Risk: high — authorization, role-permission data integrity, concurrent last-admin protection.
- Rollback: revert this feature's application/docs/tests; keep additive migration seed rows in place; no destructive migration or automatic DB rollback.
- No Docker, database, migration deployment, or DB integration tests without separate explicit authorization and fresh disposable DB preflight.

## Working notes
- M04 spec decisions are authoritative: fixed roles, full-set atomic replacement, last-write-wins, multi-role union, snapshot-on-login, and disabled P1.
- `permission`, `role_permission` and composite key already exist; do not alter schema without evidence.
- Existing M02 role lifecycle remains M02; M04 catalog/mapping writes use M04_READ/M04_WRITE.
- Existing invariant advisory lock currently documents account/role/assignment writers; extend its predicate protection to ROLE_PERMISSION changes and ensure every competing writer that affects the required capability is serialized.

## Steps
- [x] Reconcile current catalog/migration contents against M04 default matrix and select only supported, documented V1 module permissions; use `ORGANIZATION_COMPETITION_MANAGE` for P1 per the user's decision.
- [x] Implement catalog metadata + additive idempotent migration and unit tests for catalog mapping.
- [x] Implement complete catalog/mapping read API and Swagger contract.
- [x] Implement M04 full-set update with atomic validation/write, shared lock, last-admin post-state guard, and unit tests.
- [x] Add disposable-DB integration scenarios for M04 seed, API authorization, all-or-nothing validation, and login snapshots; execution still requires fresh DB authorization.
- [x] Run targeted tests, typecheck/build, scoped ESLint, OpenAPI export and glossary-name validation; full lint status recorded below.
- [x] Record Results and unresolved scope.

## Results — 2026-12-10

- Implemented the M04 permission catalog, role mapping read/replace API, atomic repository updates, last-effective-admin invariant, shared API/Action permission inventory, additive seed migration, and focused unit/integration coverage.
- Targeted unit tests: PASS — 4 suites / 25 tests. Existing M02/M03 authorization regression tests: PASS — 2 suites / 32 tests.
- `npm run typecheck`: PASS. `npm run build`: PASS. `npx eslint` on all M04-changed TypeScript source/spec files: PASS (no diagnostics). Targeted Prettier check and `git diff --check`: PASS.
- `npm run openapi:export` and `npm run openapi:names:check`: PASS (55 GLOSSARY rules); verified the three `/permissions` endpoints in exported OpenAPI.
- `npm run lint:check` (whole repository): FAIL due to existing Prettier violations in unrelated account spec files; scoped ESLint for changed M04 files passes. Whole-repository formatting is not applied to avoid unrelated churn.
- Not run: DB-backed integration tests, migrations, Docker, or database operations. They require explicit authorization and a newly created isolated disposable DB environment; the M04 integration scenarios are authored but remain unverified against PostgreSQL.
- Residual scope: API/Action mapping inventory covers existing M02–M04 handlers only; catalog entries for future modules do not claim those routes/actions are implemented or protected.

---

# 2026-12-01 老師分頁：指定既有隔離 run

- [x] 將 45 筆老師測試獨立；明確 opt-in 可用已驗證、非空的專用 run。
- [x] 離線驗證：typecheck、Prettier、工具及 guard 單元測試共 16/16、Jest 探索及 `git diff --check` 通過。其他套件仍走原先 guard。
- [x] 新增 `TEST_TEACHER_PAGINATION_KEEP_TEACHERS=1`：案例通過後只清理暫時管理者及其 session，保留 45 筆老師並輸出搜尋標記；未啟用或案例失敗仍清理全部 fixture。
- [ ] 實機驗證：未連線、未執行 Jest 案例、未寫入既有資料庫。

# 2026-12-01 老師清單 45 筆分頁驗收

- [x] 確認 `GET /teachers` 契約、現有 fixture 與隔離 DB guard。
- [x] 新增測試：20／20／5／0、總數與下一頁、穩定排序、空結果與無效 limit。
- [x] 離線檢查：`npm run typecheck`、老師查詢／控制器單元測試 12/12、測試檔 Prettier 與 `git diff --check` 通過。Jest 整合設定只列舉測試檔，未連 DB。
- [ ] 在新隔離 run 執行整合測試與清理驗證。唯讀 preflight 因既有 run `sltest-20261130141513-587aeeb9` 停止；不重用或刪除既有環境。

# 2026-11-21 M02 Role Management Backend

## Goal / acceptance criteria
- [ ] Implement backend role list and detail for fixed `SYSTEM_ADMIN` / `TEACHER`, including reserved marker, status, M04 permission summary, safe errors, and no sensitive fields.
- [ ] Keep role code/name/description immutable and reject fixed-role deletion or metadata mutation.
- [ ] Implement authorized role enable/disable with atomic protection for every enabled account's final effective role and the last effective system administrator; preserve assignments and immediately revoke affected sessions; re-enable must not revive revoked sessions.
- [ ] Keep `USER_ROLE` assignment changes owned by M03; do not expose M02 assignment writes. Preserve multi-role/no implicit TEACHER semantics in login authorization.
- [ ] Enforce server-side authentication and M04-defined permission contract; accurately document OpenAPI and cover acceptance behavior with tests.

## Risk & rollback
- Risk: high; role/auth/session integrity and a cross-account concurrency invariant.
- Affected: role reads/status, login-session revocation, account/assignment boundary, OpenAPI and tests.
- Rollback: revert this feature's code/tests/docs/migration (if any) only; never automatically revert live database state or delete resources.
- No Docker, database, migration, account provisioning, or external service operations absent separate explicit approval and fresh isolated test DB preflight.

## Working notes
- The M02 source spec is `/home/user/projects/smartLearning/docs/智學互動平台/20_系統分析/M02 角色管理—使用者需求與驗收規格.md`; authoritative terminology is `/home/user/projects/smartLearning/docs/智學互動平台/20_系統分析/GLOSSARY.md`.
- Existing M01 auth/session code and Prisma role models exist; no maintained M02 role controller/service or M03 assignment API was found. `AuthRepository.revokeSessionsForRole(roleId)` exists, as does session snapshot/validation logic.
- M04 permission-summary service/API and permission codes are not yet implemented/confirmed. Must not invent permission codes or represent dependency failure as an empty summary; fail closed and document dependency integration.
- M03 owns `USER_ROLE` writes and account disablement; must not implement these through M02. Last-admin guarantee spans M02/M03 operations, so cross-module transaction/locking integration is a key acceptance dependency.
- Worktree started with unrelated `.gitignore` modification; preserve it.

## Steps
- [x] Inspect existing auth/session/Prisma/error/OpenAPI patterns and identify authoritative M04/M01 contracts.
- [x] Design minimal M02 controller/service/repository contract and explicit cross-module dependencies. User approved defining the minimal M04 permission contract in this task.
- [x] Implement fixed role listing/detail, immutable metadata boundary, and M04 permission summary catalog.
- [x] Implement role state changes with serializable final-role/last-admin checks and same-transaction session revocation.
- [ ] Add focused tests mapped to every applicable M02 acceptance scenario, including error/dependency/concurrency paths; M03-owned assignment tests remain outside M02 because that module is absent.
- [ ] Run authorized offline verification and validate OpenAPI; no DB-backed tests without the required approval and fresh disposable DB.
- [ ] Record Results with exact verification and unresolved cross-module acceptance blockers.

---

# 2026-11-23 M03-03 Account Creation (Teacher API + First Admin Bootstrap)

## Goal / acceptance criteria
- [x] `POST /teachers` (M03-03): 登入且具 `M03_WRITE` 的系統管理者可建立老師帳號 — 帳號狀態 `INVITED`、`email_verified=false`、同一筆交易指派 `TEACHER` 角色（含 `assigned_by`）、建立 7 天 `INVITATION` 一次性連結與加密 `TEACHER_INVITATION` outbox 工作。
- [x] 欄位規則依 M03 spec：姓名去空白後 1–100 code points、帳號名稱 `^[A-Za-z0-9._-]{3,32}$` 全平台唯一（不分大小寫）、Email ≤254 標準格式唯一（不分大小寫）、電話選填 E.164；重複回 409 `EMAIL_ALREADY_EXISTS` / `ACCOUNT_NAME_ALREADY_EXISTS`。
- [x] Bootstrap `npm run bootstrap:admin`（`src/bootstrap/bootstrap-admin.ts` + 純邏輯 `bootstrapAdmin()`）：憑證僅來 env var、無 TTY/argv 外洩；同一筆交易建立 ACTIVE 帳號 + 有效 `SYSTEM_ADMIN` 指派（`assigned_by=null`）；冪等重跑安全停止 exit 0；失敗整筆回滾 exit 非 0。
- [x] Migration `20261123000000_add_m03_account_management_permissions`：seed `M03_READ`/`M03_WRITE` 僅映射 `SYSTEM_ADMIN`（鏡像 M02 前例，註明 M04 擁有運行時維護）。
- [x] OpenAPI：new path `/teachers` exported，`openapi:names:check` 通過；「重送以 409 為衝突結果（無 Idempotency-Key 持久化）」已記錄於契約文件。

## Risk & rollback
- Risk: medium-high（帳號建立/邀請連結/bootstrap 交易邊界）；migration 為純新增 seed（additive）。
- Rollback: revert 本功能 code/tests/docs/migration；live DB seed rows 為 additive，不需資料復原。
- Docker/DB 操作（`db:test:up`、`test:integration`）需使用者另行明確同意，本次未執行。

## Working notes
- 冪等偏离：`user_account` 無 `idempotency_key` 欄位；單筆建立以「衝突即冪等（重送 → 409，不產生第二列）」+ OpenAPI 文件揭露。批次管理（M03 spec 要求冪等識別碼）為後續工作時須補齊。
- 邀請啟用端點（一次性連結設密碼）屬 M01/M03 後續工作；outbox 寄送程序（`email-outbox.processor`）目前仍僅以密碼重設流程為已驗證路徑 — 邀請信 payload 用同一加密機制（`encryptPayload` 已泛化），送達流程待邀請啟用功能一併驗證。
- Bootstrap 憑證交付管道（郵件/一次性下載）依《第一個帳號與角色建立指引》屬「待核定」部署契約；本實作只保證 env 輸入 + 不落 log/版本控制。
- 整合測試已寫好待執行：`test/accounts.integration-spec.ts`（HTTP 全流程，模板=auth spec）與 `test/bootstrap-admin.integration-spec.ts`（直接 import `bootstrapAdmin()`）；兩者皆 `TEST_DB_RUN_ID` + `assertIntegrationReady` 閘門，僅測試時清理自建資料。

## Steps
- [x] Migration（M03 權限碼 seed）
- [x] `src/accounts/`：DTO / repository / service / controller / module，掛入 `app.module.ts`；`AuthSecurityService`、`ResetMailService` 由 AuthModule export
- [x] 單元測試 15 全數通過（dto / service / controller / module-wiring + bootstrap 參數驗證）
- [x] `src/bootstrap/bootstrap-admin.ts` + `bootstrap-admin.core.ts`（測試可 import）
- [x] 兩支整合測試撰寫完成（執行需依 Docker rules 事先取得同意）
- [x] `npm run openapi:export` + `openapi:names:check` 通過（`/teachers` + 201/400/401/403/409/503 記載）
- [x] lint:check / typecheck / npm test(117 passed) / build 全數通過
- [x] 整合測試於全新 disposable test DB 執行完成（run `20261123120405-51186847`，使用者同意）

## Results（2026-11-23）

**整合測試（disposable test DB run 20261123120405-51186847，postgres:16，4 migrations，users 同意執行）**
- `npm run test:integration`：4 suites，15 passed，1 skipped（opt-in dev DB 檢查，符合設計）
- 新增 `test/accounts.integration-spec.ts`：6 cases passed —
  201 全鏈路（INVITED/TEACHER assigned_by/7 天 INVITATION 連結 PENDING/加密 outbox PENDING，回應無密碼與 token）、未登入 401、TEACHER 呼叫者 403、大小寫重複 email/accountName 409 且不建第二列、8 種無效 payload 400、缺 CSRF/非信任 Origin 403。
- 新增 `test/bootstrap-admin.integration-spec.ts`：4 cases passed —
  同一交易建立 ACTIVE 帳號+SYSTEM_ADMIN 指派（assigned_by null）並可 argon2 verify、冪等重跑（帳號與指派數不變）、已存在無管理者 Email 安全停止（回滾指派）、密碼政策拒絕完全回滾。
- 執行後驗證 clean baseline：user_account/user_role/one_time_link/email_outbox/login_session 皆 0（僅剩 migration seed 的角色/權限目錄 10 列）。
- 清理：容器與 network 以精確識別移除；volumes `sltest-20261123120405-51186847_{test_pgdata,test_db_secrets}` 依腳本設計保留待處置。

**整合測試期間修正的程式問題**
1. Raw SQL 唯一性衝突經 driver adapter 以 `P2010`（非 P2002）呈現，實際 Postgres 約束名在 `meta.driverAdapterError.cause`；`accounts.service.ts` 改為解析約束名（`uq_user_email_lower` / `uq_user_account_name`）回對應 409，並以 Jest probe 確認錯誤形狀後刪除 probe。
2. 整合測試 app 未經 `main.ts` bootstrap 須手動掛全域 `ValidationPipe`（測試端修正，與 production 行為一致）。
3. 邀請 outbox 需要 `EMAIL_OUTBOX_ENABLED`/`PASSWORD_RESET_URL`/`RESET_OUTBOX_ENCRYPTION_KEY`/`TEACHER_INVITATION_URL`；整合測試以 fixture 值注入（不實際寄信，只驗證資料面）。

**離線驗證（最終）**
- `lint:check` 0 errors、`typecheck` 乾淨、`npm test` 117/117 passed、`npm run build` 成功
- `openapi:export` + `openapi:names:check`：`/teachers` 已記載（201/400/401/403/409/503），55 條 GLOSSARY 規則通過
- Bootstrap CLI 冒煙：`node dist/src/bootstrap/bootstrap-admin.js` 無 DATABASE_URL 時 exit 1 並輸出明確錯誤，無秘密外洩

**待核定／後續**
- 邀請啟用端點（一次性連結設密碼）屬 M01/M03 後續；outbox 邀請信送達流程需屆時驗證
- Bootstrap 憑證交付管道依指引屬「待核定」部署契約
- 批次管理補 Idempotency-Key 持久化（本次以衝突即冪等 + OpenAPI 揭露）
- 兩個舊 run 的 retained volumes（已刪 `20261122153112` 與本次 `20261123120405` 的 pgdata/secrets 仍在）待處置

---

# 2026-11-23 M03-09 Role Assignment API + Integration Tests

## Goal / acceptance criteria
- [ ] Add `PATCH /teachers/:accountId/roles` replacing an account's fixed role set; use `M03_WRITE` as explicitly selected by user.
- [ ] Only existing enabled V1 roles (`SYSTEM_ADMIN`, `TEACHER`) accepted; preserve assignments not removed, avoid duplicates, record actor for newly assigned roles.
- [ ] Reject self-promotion, disabled targets, invalid or empty role sets, removing an ACTIVE account's final effective role, and removing the last effective system administrator; no partial writes.
- [ ] Every assignment mutation obtains `lockRoleIntegrityInvariants` and performs predicate checks + write atomically.
- [ ] Add unit and disposable-DB HTTP integration tests; update Swagger/OpenAPI and M03_WRITE permission description consistently.

## Risk & rollback
- Risk: high — authorization and last-role/last-admin integrity.
- Affected: accounts API/service/repository, role invariant lock, permission catalog migration, OpenAPI, tests.
- Rollback: revert application/API/tests/docs; do not automatically revert deployed DB state. Any existing migration description must be updated using a new additive migration, not by rewriting an applied migration.
- No Docker, DB, migration, account provisioning, or external-service operation without separate explicit authorization and fresh isolated DB preflight.

## Working notes
- Contract decision: `M03_WRITE` will authorize M03-09 per user choice; update permission description to state role assignment is included.
- API contract: `PATCH /teachers/:accountId/roles` replaces the target's final `roleCodes` set; add/remove are handled atomically and repeated identical sets are idempotent.
- Role replacement, teacher creation, and bootstrap now acquire the same cross-module advisory lock; M03-03 business behavior is otherwise unchanged.
- Integration spec must use explicit `TEST_DB_RUN_ID` and `assertIntegrationReady`; each DB run must be newly created and disposable. No DB-backed test execution is authorized by this task yet.

## Steps
- [x] Implement DTO/controller/service/repository and atomic invariant checks.
- [x] Add focused unit tests for validation, authorization, mapping, and service error handling.
- [x] Add disposable-DB HTTP integration test covering success, duplicate/idempotent replacement, invited target (including empty-set rejection), unknown account/role, final-role/admin constraints, concurrent admin self-demotions, self-promotion, disabled target, auth/CSRF/Origin, and unchanged DB state on rejection. (Disabled-role branch has repository unit coverage; integration test avoids mutating the migration-seeded role catalog.)
- [x] Add additive migration updating `M03_WRITE` permission description; do not modify an already-applied migration.
- [ ] Export/check OpenAPI, run targeted unit tests and offline lint/typecheck/build. (Verification in progress.)
- [ ] Run DB integration test only after separate authorization and fresh test DB setup; record exact results and cleanup.
- [ ] Record Results, verification scope, and unverified DB scenarios.

---

# 2026-11-29 M03 Full-Stack Remainder

## Goal / acceptance criteria
- [ ] Complete M03-07 disable and M03-11 delete-as-disable, M03-10 privacy-safe teacher activity summaries, and M03 batch operations (1–100, all-or-none, idempotent replay), retaining previously implemented query/profile/role/reactivate/invitation/reset APIs.
- [ ] Add a minimal reusable M07 activity-termination service using the existing schema; terminate IN_PROGRESS sessions, revoke join information, release active control leases, record the event, and preserve results/history.
- [ ] Enforce per-operation M03 authorization, current state, last-effective-admin and role invariants, credential revocation, atomic account/role writes, and durable batch replay/mismatch semantics.
- [ ] Update OpenAPI and map all 43 M03 Gherkin scenarios to implementation/tests or an explicitly unresolved cross-module blocker; no unsupported claims.

## Risk & rollback
- Risk: high — account access, credential revocation, last effective system administrator, batch consistency, activity lifecycle, and report privacy.
- Rollback: revert only this task's code/tests/docs; do not automatically reverse deployed data or delete activities/history.
- No database, Docker, migration execution, email delivery, or shared environment mutations. DB-backed tests require explicit user approval and a fresh isolated disposable DB preflight.

## Working notes
- Existing dirty M03-09 changes are user work and are a protected baseline.
- Known remaining blockers for later M03 slices: no M07 teaching-session implementation/service; M09 aggregation contract must be verified. Invitation activation/resend, admin-triggered password reset, and disabled-account reactivation are implemented using existing M01/role primitives. M03 spec does not prescribe REST paths; new route names are design decisions documented in OpenAPI.
- User selected page-number/offset pagination. This slice implements `page` starting at 1, default `limit=20`, max `limit=100`, max offset 100000, allow-listed sort fields/directions with `id` stable tie-breaker; an out-of-range page within the offset bound returns an empty page. Defaults and the offset cap are implementation decisions; M03 did not state these values.
- Existing permission catalog explicitly provides `M03_READ` and `M03_WRITE`; implemented read routes require `M03_READ`, and profile/create/role/invitation/password-reset mutations require `M03_WRITE`. These are explicit mappings; never grant based on SYSTEM_ADMIN role alone.
- Batch account/database writes remain all-or-none; M03 explicitly keeps already-terminated activities ended if a later termination fails. The implementation must preserve that split and must not claim external activity side effects are rolled back.

## Steps
- [x] Checkpoint A: confirmed page/offset choice; reviewed existing permission seed, outbox/password-reset, role lock and session revocation helpers; identified missing M07 implementation and invite sender. User then authorized including M01 Email verification in the first coding slice.
- [x] Implement and test M03-01/02 list/search, M03-04 profile edit, and M03-05 detail with bounded pagination, minimized projections, version checks, and Email re-verification.
- [ ] Implement account lifecycle status changes and delete-as-disable. `POST /teachers/{accountId}/reactivate` is implemented; disable/delete success remains blocked until an M07 termination contract is available.
- [x] Implement the M01 invitation activation flow, resend invitation, and admin-triggered password reset using existing one-time-link/outbox primitives. Routes are design decisions because M03 does not prescribe paths; see OpenAPI documentation.
- [ ] Implement teacher activity aggregation and batch operations only after M07/M09 service contracts and durable idempotency semantics are available.
- [x] Update OpenAPI and add focused unit tests for the completed query/profile slice.
- [x] Run targeted unit tests, lint, typecheck/build and OpenAPI verification for this slice.
- [ ] Run DB integration tests only after required approval and fresh isolated test DB setup.
- [x] Record Results and unresolved acceptance items for this slice.

## Results — first REST slice (2026-11-28)

- Added `GET /teachers` for search/filter, page/offset pagination, stable allow-listed sorting, and summarized page metadata; added `GET /teachers/:accountId` with teacher-only scope and minimal fields; added `PATCH /teachers/:accountId` with field validation, case-insensitive uniqueness, and atomic `updatedAt` optimistic concurrency.
- Email edits now set `email_verified=false` and enqueue an encrypted, seven-day, single-use verification link in the same transaction. Added `POST /auth/email/verify`; login already rejects unverified addresses. Outbox processing now dispatches password reset, teacher invitation, and email-verification messages. Seven days is an implementation choice because M01/M03 do not specify Email-verification expiry.
- Read endpoints require `M03_READ`; profile writes require `M03_WRITE`. Added OpenAPI descriptions and `EMAIL_VERIFICATION_URL` configuration documentation. Corrected teacher name validation to count Unicode code points for both create and edit.
- Verification: `npm test -- --runInBand src/accounts src/auth/auth.service.spec.ts src/auth/auth.controller.spec.ts src/auth/reset-mail.service.spec.ts src/auth/email-outbox.processor.spec.ts` — PASS, 11 suites / 70 tests; `npm run typecheck` — PASS; `npm run lint:check` — PASS; `npm run openapi:export` — PASS; `npm run openapi:client:check` — PASS; `npm run openapi:names:check` — PASS (55 glossary rules); `git diff --check` — PASS.
- Not run: DB-backed integration tests, E2E tests, migrations and Docker operations. They need separate authorization and a fresh isolated disposable DB environment. No migration was added for this slice; the existing `EMAIL_VERIFICATION` one-time-link enum is reused.
- Remaining acceptance work: M03-07 disable and M03-11 delete-as-disable, M03-10 activity summary, and batch operations; M07 activity termination and M09 aggregation remain unavailable for verification.

## 2026-11-29 Scope and safety update
- User selected full-stack M03 implementation and approved a minimal M07 activity lifecycle service. Worktree was clean at task start; prior M03 slices are committed baseline.
- Normative spec contains 43 Gherkin scenarios. Existing schema already has DISABLED, login_session revocation, teaching_session, session_join_info, control_lease, activity_event_log, activity_summary, and batch_operation; avoid DDL unless a concrete deficiency is proven, and request explicit approval before schema/migration edits.
- M03 requires ending hosted IN_PROGRESS activities while preserving results/history. Existing M07 control/answer handlers are absent, so persistence transition alone cannot establish runtime refusal of future controls/answers; record this verification limitation.
- Batch must preserve activity endings even when account/role changes roll back. Confirm existing batch_operation payload/status can safely retain canonical request and replay outcome; if not, stop for explicit schema-change approval.
- Backend DB-backed tests are not authorized in this task yet; test setup implicitly deploys migrations. Do not run DB/integration/Docker operations without separate approval and fresh disposable DB preflight.

## Results — invitation and reset slice (2026-11-28)

- Added `POST /auth/invitation/activate`: validates a 7-day single-use invitation token and password policy, then atomically consumes the invitation, requires an enabled `TEACHER` role, sets the password hash, marks the Email verified, and transitions `INVITED` to `ACTIVE` under the shared role/account invariant lock.
- Added `POST /teachers/{accountId}/invitation/resend`: requires `M03_WRITE`, accepts only `INVITED` teachers, enforces the shared 60-second invitation/Email-verification cooldown, supersedes existing invitation links, and queues a new 7-day encrypted outbox message. It returns 202 with expiry metadata, not the bearer token.
- Added `POST /teachers/{accountId}/password-reset`: requires `M03_WRITE` and delegates to the M01 reset pipeline. It returns the same generic 202 body for missing, disabled, or ineligible targets; reset token/URL are never returned. M01 retains its 30-minute expiry, 60-second cooldown, and session revocation after successful reset.
- Hardened invitation URL validation to reject credentials, query strings and fragments in the configured base URL; refactored teacher invite configuration checks into `ResetMailService`. Documented all three routes and the selected paths in `docs/openapi.md`; M03 itself does not specify HTTP paths.
- Verification: targeted Jest command covering accounts and affected auth services/controllers/repositories/outbox — PASS, 13 suites / 93 tests; `npm run typecheck` — PASS; `npm run lint:check` — PASS; `npm run openapi:export` — PASS; `npm run openapi:client:check` — PASS; `npm run openapi:names:check` — PASS (55 rules); `git diff --check` — PASS.
- Not run: DB integration/E2E, migrations, Docker, or actual mail delivery. Outbox has an unavoidable send-vs-invalidation race once an SMTP send is already in flight: a stale email may still arrive after resend commits, but its one-time token is superseded and cannot be consumed. M07/M09-dependent lifecycle/activity/batch acceptance remains pending.

## Results — account reactivation slice (2026-11-28)

- Added `POST /teachers/{accountId}/reactivate`, requiring `M03_WRITE` and CSRF. The repository serializes account/role writers using `lockRoleIntegrityInvariants`, then performs a `Serializable` transaction that scopes the target to a teacher, permits only `DISABLED → ACTIVE`, requires an enabled fixed role, and changes only account status. No revoked session is recreated or modified.
- Unit tests cover successful reactivation, absent enabled role, invalid source statuses (`ACTIVE`/`INVITED`), non-teacher scope returning not-found, permission rejection, and the absence of session-table writes. OpenAPI documents the proposed route.
- Verification: targeted Jest — PASS, 13 suites / 100 tests; `npm run typecheck` — PASS; `npm run lint:check` — PASS; `npm run openapi:export` — PASS; `npm run openapi:client:check` — PASS; `npm run openapi:names:check` — PASS (55 rules); `git diff --check` — PASS.
- Not run: DB-backed integration/E2E tests. Therefore, the HTTP-level and persisted-session acceptance path has not been verified against PostgreSQL. Disable/delete remain unimplemented because success requires an M07 active-activity termination contract; M03-10 aggregation and batch operations also remain blocked on M07/M09 boundaries.

## 2026-11-30 Teacher creation Console diagnostics

- [x] Add safe stage/reason messages without changing HTTP behavior.
- [x] Verify offline regression tests, lint, typecheck, and diff.

**Results:** `npm test -- --runInBand accounts.service.spec.ts` passed (22 tests); `npm run typecheck` and `git diff --check` passed. Targeted ESLint reported seven Prettier errors in existing activity/batch changes outside this logging patch. No DB integration or live Console repro was run.

## 2026-11-30 Email outbox Console diagnostics

- [x] Distinguish decrypt, SMTP, and state-write failures using fixed stage labels; preserve delivery and retry behavior.
- [x] Verify mocked failure paths, log privacy, formatting, and diff.

**Results:** Targeted Jest passed (8 tests). Targeted Prettier and `git diff --check` passed after formatting the spec. No live DB, SMTP, or service restart.

## 2026-12-02 Teacher batch 503 diagnostics

- [x] Add offline regression coverage and confirm failure before the fix.
- [x] Log fresh batch 503s safely; preserve HTTP responses, replay, and 4xx behavior.
- [x] Verify targeted Jest, typecheck, and diff without connecting to a database.

**Results:** `npm test -- --runInBand src/accounts/accounts.repository.spec.ts src/accounts/accounts.service.spec.ts` reproduced two missing-log failures before the fix; after the fix all 44 tests passed. `npm run typecheck` and `git diff --check` passed. No live server or DB integration run; no migration needed.

## 2026-12-02 M03-06 direct activation

- [x] Add regression tests for an authorized direct activation from INVITED, status-only persistence, and UI feedback.
- [x] Implement `POST /teachers/{accountId}/activate` without changing invitation activation or disabled-account reactivation.
- [x] Run backend and frontend focused tests, typechecks, lint, OpenAPI checks, and inspect both repository diffs.
- [x] Record verification boundaries; no database or live service operations.

**Results:** Backend focused Jest passed (3 suites / 57 tests) and `npm run typecheck` passed. Backend OpenAPI export, client check, and glossary-name check passed (55 rules). Frontend focused Vitest passed (2 files / 29 tests), `npm run typecheck`, and targeted ESLint passed. Backend targeted ESLint reported 221 `prettier/prettier` violations across the six pre-existing account source/spec files; no other lint rule failed. Avoided whole-file formatting to prevent unrelated churn. `git diff --check` passed in both repositories. No DB, migration, container, or service operations; persisted behavior remains unverified against PostgreSQL.
