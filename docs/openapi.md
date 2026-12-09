# OpenAPI 契約

後端提供實際 API 的 OpenAPI JSON 規格。這份規格是前後端共同依據；前端專案自行選擇工具，依規格產生、驗證及維護其 API 呼叫程式碼。後端不在此 repository 產生或維護前端 client package。

## 取得規格

- 執行中的服務：`GET /openapi.json`
- 本機／CI 匯出：`npm run openapi:export`
- 匯出檔案：`dist/openapi.json`（建置輸出，會被 Git 忽略，不需提交）

`npm run openapi:export` 會先建置 NestJS app，再建立 OpenAPI 文件並檢查 OpenAPI 3 格式與文件版本；此流程不啟動 HTTP server，也不連線資料庫。`npm run openapi:client:check` 會用 `openapi-typescript` 將匯出規格轉成暫存型別檔，確認產生工具能接受這份規格；產物留在被忽略的 `dist/`，不提交，也不代表前端正式 client 已產生或驗證。`npm run openapi:names:check` 會檢查匯出文件中的路徑、操作名稱、標籤、參數及 schema／欄位名稱有沒有使用詞彙規範明確列出的不建議用詞。檢查使用 `tools/openapi/glossary-rules.json` 內由權威詞彙表整理出的規則；詞彙表更新時需同步檢查與更新此檔。

## 服務端點啟用政策

- 非 production 環境預設啟用 `/openapi.json`。
- production 環境預設關閉；部署端明確設定 `OPENAPI_ENABLED=true` 才啟用。
- `OPENAPI_ENABLED=false` 可在非 production 環境關閉端點。
- 啟用 production 端點前，部署方須確認其網路可見範圍符合環境政策。

## 更新流程

1. 修改實際 Controller、DTO、驗證規則或回應行為。
2. 使用 `@nestjs/swagger` decorators 描述真實請求、回應、認證、狀態碼與錯誤；清單 API 也需描述已確認的分頁契約。
3. 執行 `npm run openapi:export` 並檢視 `dist/openapi.json` 中變更的路徑與 schema。
4. 讓前端專案從服務的 `/openapi.json` 或其取得的規格檔更新前端 client；前端工具、輸出位置、測試與版本控制均由前端專案決定。

## 目前 API 範圍與限制

OpenAPI 由 NestJS `src/openapi.ts` 依執行中的 Controller decorators 動態產生，不是手工維護的靜態 endpoint 清單。Auth controller 已提供 CSRF、登入、登出及登入 Session 驗證；帳號本人資料讀取／更新與本人密碼修改亦由該 controller 提供。Roles controller 已提供角色清單／明細查詢、及固定系統角色的啟用／停用狀態維護；角色代碼、名稱及描述於 V1 為唯讀（PUT／DELETE 以 405 回應表述不可變更）。Teachers controller 已提供 `POST /teachers` 新增老師帳號（M03-03）：僅具 `M03_WRITE` 權限的登入系統管理者可呼叫；新帳號一律以 `INVITED` 建立並在同一筆資料庫交易內指派 `TEACHER` 角色、建立 7 天有效的一次性邀請連結與加密 Email 寄件工作；Email 與帳號名稱不分大小寫唯一，重複時回覆 `EMAIL_ALREADY_EXISTS` 或 `ACCOUNT_NAME_ALREADY_EXISTS`（授權管理者專屬端點，無帳號枚舉風險）。重送同一請求不會建立第二個帳號：以 409 衝突回覆做為重送結果；此端點未提供 Idempotency-Key 持久化（批次管理待 M03 後續批次功能補齊）。Teachers controller 另提供 `PATCH /teachers/{accountId}/roles`（M03-09）：具 `M03_WRITE` 的登入管理者以 `roleCodes` 提交非空的完整角色集合，僅接受已啟用的 V1 固定角色；ACTIVE 帳號不得移除最後有效角色、平台不得失去最後一位有效 SYSTEM_ADMIN，且不得自我升權或修改 DISABLED 帳號角色。角色差異與完整性檢查在同一交易中完成，重複提交相同集合不會建立重複關聯；一般角色異動於重新登入後生效。每次新增或調整實際 endpoint，必須補上 Swagger 描述並執行匯出檢查。

忘記密碼請求與一次性密碼重設 API 已提供，透過持久化加密 Email outbox 排程寄送；只有在套用 `email_outbox` migration、設定 `EMAIL_OUTBOX_ENABLED=true`、Gmail SMTP App Password、`PASSWORD_RESET_URL` 與 `RESET_OUTBOX_ENCRYPTION_KEY` 後才會啟用。`PASSWORD_RESET_URL` 必須是無 query、無 fragment 的乾淨 HTTP(S) 頁面網址；Backend 將一次性 token 加在 `#token=...` fragment，避免 token 進入 HTTP request URL 或 referrer。公開請求回覆不揭露帳號是否存在，寄送失敗由 outbox 重試並以不含收件人／token／秘密的伺服器紀錄告警。`RESET_OUTBOX_ENCRYPTION_KEY` 應以 `openssl rand -base64 32` 產生並在 pending 郵件排空前保持不變；Gmail SMTP App Password 應由部署 secret 管理機制注入。`POST /teachers` 的邀請信同樣經加密 outbox 寄送，使用 `TEACHER_INVITATION_URL`（必須是無 query、無 fragment、無帳密的乾淨 HTTP(S) 網址；token 加 fragment）；outbox processor 依寄件工作種類支援密碼重設、老師邀請及 Email 驗證信；Email 變更驗證需設定 `EMAIL_VERIFICATION_URL`。`POST /auth/invitation/activate` 接受一次性邀請 token 與符合密碼政策的新密碼，在同一交易消耗邀請連結、將 `INVITED` 帳號轉為 `ACTIVE`、標記 Email 已驗證並儲存 Argon2 雜湊；無效、過期、已使用連結或帳號沒有啟用中的 TEACHER 角色均拒絕，回應不含秘密。

## M03 教師查詢與基本資料維護

- `GET /teachers`：需登入且具 `M03_READ`；支援 `search`（姓名／帳號名稱／Email）、`status`、`page`（起始值 1）、`limit`（預設 20、上限 100；offset 上限 100000）、`sortBy`（createdAt/name/accountName/email/status）及 `sortDirection`（asc/desc）。結果以排序欄位加 accountId 穩定排序，回傳 items、page、limit、totalItems、totalPages、hasNextPage；超出範圍頁碼回傳空 items。
- `GET /teachers/{accountId}`：需 `M03_READ`；僅回傳老師管理欄位、Email 驗證狀態與角色代碼，不包含密碼雜湊、Session 或一次性憑證。不存在或非老師帳號回覆一致的 404。
- `PATCH /teachers/{accountId}`：需 `M03_WRITE` 及 CSRF；接受 `expectedUpdatedAt` 與 name/accountName/email/phone 的部分更新。過期版本回 409；Email 或帳號名稱重複回 409；電話可傳 null 清除。
- `POST /teachers/{accountId}/activate`：需 `M03_WRITE` 及 CSRF；僅將 `INVITED` 老師直接設為 `ACTIVE`，且必須至少有一個啟用中的固定角色。檢查與狀態更新在共用帳號／角色 invariant lock 及同一 Serializable transaction 內完成；只更新狀態與更新時間，不標記 Email 已驗證、不修改密碼／邀請連結，也不建立或變更 Session。回傳 `{accountId,status:ACTIVE}`；非 `INVITED` 或沒有啟用角色回 409。
- `POST /teachers/{accountId}/reactivate`：需 `M03_WRITE` 及 CSRF；僅重新啟用 `DISABLED` 老師，且必須至少有一個啟用中的固定角色；檢查與狀態更新在共用帳號／角色 invariant lock 及同一 Serializable transaction 內完成。回傳 `{accountId,status:ACTIVE}`；不重建或復原任何已撤銷 Session。停用路徑暫未提供，因停用成功需先接上 M07 活動終止契約。
- Email 變更時，系統在同一交易更新 Email、設為未驗證、建立 7 天單次連結並排入加密 outbox；7 天是本實作採用的期限，M01/M03 未另定期限。每帳號 60 秒共享郵件冷卻。需設定 `EMAIL_VERIFICATION_URL`，驗證前不得建立新登入 Session。`POST /auth/email/verify` 使用 CSRF 與一次性 token 完成驗證。
- 分頁採頁碼／位移；預設與上限是本 API 契約，不是全專案固定設定。
- `POST /teachers/{accountId}/invitation/resend`：需登入、`M03_WRITE` 及 CSRF；僅 `INVITED` 老師可重發。交易中使舊邀請失效並建立新的 7 天單次邀請連結與加密 outbox 工作；邀請／Email 驗證共用每帳號 60 秒寄送冷卻，冷卻中回 429 且不建立新連結。202 回應只表示寄送工作已排程，不代表郵件已送達。
- `POST /teachers/{accountId}/password-reset`：需登入、`M03_WRITE` 及 CSRF；只透過 M01 對符合條件的已驗證管道排入密碼重設流程，不提供或回傳密碼／token。目標不存在、停用或不具可用管道時仍使用相同 202 受理訊息；重設連結期限、冷卻及成功後撤銷 Session 依 M01（目前 30 分鐘、每帳號 60 秒、成功重設撤銷全部 Session）。
- M03 需求未指定 HTTP 路徑；上述管理路徑及 `POST /auth/invitation/activate` 為本次採用並由 Swagger 匯出的 API 契約。
