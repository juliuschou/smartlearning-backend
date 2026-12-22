# Lessons

## 直接寫入的整合測試 fixture 也要符合資料庫約束

- **Failure mode:** 老師分頁 fixture 初稿省略 `password_hash`，但直接以 Prisma 建立帳號時不會經過建立老師的服務。
- **Detection signal:** `prisma/schema.prisma` 標示該欄位必填，初始 migration 另有限制雜湊長度的 CHECK。
- **Prevention rule:** 新增直接寫入的 fixture 時，先比對 Prisma 必填欄位與 migration 的 CHECK，並讓離線編譯涵蓋整合測試檔；使用既有合成帳號的雜湊，不引入真實憑證。

## PostgreSQL 系統 schema 不應誤判為使用者資料

- **Failure mode:** 新建 PostgreSQL DB 的空資料驗收查詢只排除 `pg_catalog` 與 `information_schema`，漏掉 `pg_toast` 等以 `pg_` 開頭的系統 schema，讓乾淨資料庫被錯誤判為非空。
- **Detection signal:** PostgreSQL healthy、DB identity 正確、沒有使用者資料表，但 `information_schema.schemata` 仍列出 `pg_toast`；驗收工具在 migration 前中止。
- **Prevention rule:** 判斷使用者 schema/table 時排除所有 `pg_` 系統 schema（並明確允許 `public` 與目標 app schema），同時分開查詢資料表與 schema；先在新鮮空 DB 驗證 catalog 查詢，才執行 migration。
- **Tripwire:** disposable DB 的 pre-migration check 必須回報使用者 schema/table 名稱且忽略系統 schema；空資料庫應通過，出現任何非系統使用者物件則 fail closed。

## Shell 提示輸入語法需兼顧 Bash 與 Zsh

- **Failure mode:** 操作手冊使用 `read -p` 提示輸入，但 Zsh 會把 `-p` 解讀為讀取 coprocess，並在沒有 coprocess 時回報 `read: -p: no coprocess`。
- **Detection signal:** 使用者在 Zsh 執行輸入指令時出現上述錯誤；Bash 可用不代表 Zsh 相容。
- **Prevention rule:** 面向 Bash/Zsh 新手的手冊避免使用 shell 專屬的 `read -p`；用 `printf` 顯示提示，再用 `IFS= read -r` 收普通輸入，密碼則加 `-s` 隱藏輸入，並以 Bash 和 Zsh 語法確認。
- **Tripwire:** 搜尋交付給使用者的 shell 指令是否含 `read -p`；若手冊宣稱支援多種 shell，對互動輸入語法分別做 Bash/Zsh 相容性檢查。

## BLOCKED 前置條件必須阻止使用者執行後續範例

- **Failure mode:** 操作文件雖說測試帳號不存在並標記 BLOCKED，後文仍把 Login 指令展示成可直接執行，使用者因此輸入佔位文字並收到失敗回覆。
- **Detection signal:** 文件同一流程既寫「先停下／無法繼續」，又顯示沒有被明確禁用的可複製命令。
- **Prevention rule:** 若前置條件未滿足且沒有可用解法，緊鄰命令區塊以醒目狀態標記「不可執行」，並在相關步驟直接寫 BLOCKED；不要讓下游範例看起來像現行可操作步驟。
- **Tripwire:** 文件審閱時搜尋 `BLOCKED`、`先停`、`不可執行`，檢查同一區塊後是否仍緊接可複製命令，並確認有清楚解鎖條件。

## 使用者要求修正時不要把執行授權誤解成改方向

- **Failure mode:** 使用者明確要求修正既有失敗後，回覆要求選擇方向，令其澄清「不是改方向」並延誤修正。
- **Detection signal:** 使用者給出明確修正要求與失敗證據，但回覆仍把決策退回使用者，而不是依證據採取最小修正。
- **Prevention rule:** 把「修正」視為授權改動目標程式；先保留原始行為契約，修正已定位的根因。只在會觸及未授權共享資源時停止該驗證步驟，不能把它擴大成不執行程式修正。
- **Tripwire:** 結束前確認已有最小程式變更，並分開標示已完成的程式修正、已執行的安全檢查，以及任何因授權邊界而未執行的共享資源測試。

## 先解決使用者眼前的登入阻塞

- **Failure mode:** 使用者詢問登入畫面帳密從哪裡取得時，回答偏重風險說明與抽象流程選擇，沒有直接提供能建立手動登入帳號的步驟／工具。
- **Detection signal:** 使用者明確再次指出其目標是建立帳號密碼並手動登入驗證。
- **Prevention rule:** 先確認登入介面實際缺少什麼，區分自動測試 transient fixture 和人工可登入帳號；提出能讓操作者建立自己知道密碼的本機測試帳號的具體方案，再列出資料庫授權與安全限制。
- **Tripwire:** 最終交付必須包含可操作的建立命令、帳密由誰設定／如何取得、手動登入路徑、精確撤銷步驟，以及哪些步驟因資料庫授權尚未執行。

## Readline 互動提示必須由同一個介面輸出

- **Failure mode:** CLI 先用 `process.stdout.write` 寫提示，再建立 `readline.Interface` 並以空 prompt 問題，互動終端可能看起來停住、沒有可見輸入提示。
- **Detection signal:** 指令已進入 Node 程序，但終端只顯示啟動命令與游標，沒有 Email／輸入提示。
- **Prevention rule:** 普通文字輸入直接使用 `rl.question(提示字串, callback)`；隱藏輸入則在切換 raw mode 後輸出明確提示。每個互動步驟都要有可見提示，且非 TTY 時安全拒絕。
- **Tripwire:** 對互動式 CLI 檢查每個 `question` 都帶非空提示；人工驗收時確認第一個提示在輸入前可見，不能只以非互動測試通過代表 UX 已驗證。

## Jest mock 的一次性回傳值需先清空舊佇列

- **Failure mode:** 測試在 `mockResolvedValueOnce()` 已排入預設回傳值後，再追加特定情境的回傳序列，結果情境資料落在舊佇列之後，讓不變條件測試走錯分支。
- **Detection signal:** 預期拒絕的交易測試反而成功，檢查發現被測 query 收到的是前一個測試設定或預設 mock 結果。
- **Prevention rule:** 對同一個 mock 重新安排有順序的回傳值前先呼叫 `mockReset()`，再逐項設定 lock、目標資料與 aggregate query 的結果。
- **Tripwire:** 寫有多個 `$queryRaw` 呼叫的交易測試時，逐次核對每個 mock 回傳值對應的 query 順序，並在首個 domain error 測試中驗證寫入 mock 未被呼叫。

## 更新 task checklist 前必須保留既有歷史

- **Failure mode:** 以整檔 Write 建立新任務區塊，覆寫了累積中的 `tasks/todo.md` 歷史紀錄。
- **Detection signal:** `git diff --stat` 顯示 todo 檔大量刪除，遠超本次新增任務區塊。
- **Prevention rule:** 更新任務追蹤前先讀取完整檔案；以精確 Edit 在尾端附加區塊，不得用 Write 替換累積檔案。若發現覆寫，保留證據並取得使用者同意後才從基準版本恢復。
- **Tripwire:** 修改前後比對 `git diff --numstat -- tasks/todo.md`；若刪除行數非預期，停止交付並先確認恢復方案。

## 新增測試檔前先確認路徑是否已有內容

- **Failure mode:** 以 `Write` 建立測試檔時，未先讀取同名既有檔案，覆蓋了原有驗收案例。
- **Detection signal:** `git diff` 顯示既有測試大量刪除，或工作樹初始狀態與目前檔案清單不一致。
- **Prevention rule:** 寫入前先 `Read` 目標路徑；若檔案存在，以精確 `Edit` 補充測試，不以新檔內容取代整檔。建立後檢查 diff 確認舊案例保留。
- **Tripwire:** 對每個新測試檔確認 `git status` 與 `git diff --stat -- <path>`；任何非預期刪除都先恢復既有測試再繼續。

## Raw SQL alias 必須與 TypeScript row 型別同步

- **Failure mode:** 變更 Raw SQL SELECT alias 後，未同步 `$queryRaw<T>` 的 row 欄位型別，導致 TypeScript 仍以舊欄位名稱推論，編譯失敗。
- **Detection signal:** typecheck 回報 row property 不存在，雖 SQL 已輸出新 alias，泛型型別或 mock fixture 仍使用舊欄位名稱。
- **Prevention rule:** 修改 raw-query SELECT alias 時，同步更新 query result generic、資料轉換和所有 mock fixtures；以 typecheck 和 repository unit test 驗證。
- **Tripwire:** 對新增／改名 alias 搜尋舊欄位名，確認 SQL alias、泛型 property、service access 及測試 mock 完全一致。

## Nest feature module 必須匯入 controller guard 與 repository 依賴

- **Failure mode:** 新增 `ActivitiesModule` 時只註冊 controller/service/repository，未匯入提供 `AuthSessionGuard`、`AuthConfig` 與 `PrismaService` 的 `AuthModule`／`PrismaModule`；模組單元測試以 mock guard 通過，但完整 AppModule bootstrap 在 integration suite 失敗。
- **Detection signal:** 使用 `AppModule` 建立測試應用時，Nest 回報 feature module 無法解析 controller guard 或 repository dependency。
- **Prevention rule:** 新 feature module 對照最近似的既有 module，明確匯入依賴 provider 所屬 module；至少保留一個透過真實 `AppModule` bootstrap 的 integration test，避免只以 mock guard 的 OpenAPI unit spec 當成模組 wiring 驗證。
- **Tripwire:** 每個新 controller/module 在 integration setup 中由 `AppModule` 建立一次；若測試只提供 mock service/guard，需另外驗證實際 module dependency graph。

## PostgreSQL JSONB builder 的 bind parameter 要有明確型別

- **Failure mode:** Raw SQL 將 Prisma bind parameter 直接傳給 `jsonb_build_object`，PostgreSQL extended query protocol 無法推斷該參數型別，導致交易以 `could not determine data type of parameter` 失敗。
- **Detection signal:** PostgreSQL 記錄指出錯誤發生在 `jsonb_build_object` 的未定型參數；整個交易回滾，API 只回一般化服務錯誤。
- **Prevention rule:** JSONB builder 中每個由客戶端或程式傳入的 bind value 都明確 cast（例如 `::text`、`::integer`）；不要依賴 JS 值型別推斷 PostgreSQL bind type。
- **Tripwire:** 對新增／修改的 `jsonb_build_object` 搜尋 `${...}` interpolation，確認每個參數都有 SQL 型別 cast，並用 disposable PostgreSQL integration test 覆蓋該查詢。

## SQL enum literal 必須以 schema 定義為準

- **Failure mode:** Repository 以直覺使用 `SETTLED` 作為結算完成值，但資料庫 enum 僅定義 `PENDING` 與 `COMPLETED`，使分組重建查詢以 invalid enum value 失敗。
- **Detection signal:** Disposable PostgreSQL log 回報 `invalid input value for enum ...`；TypeScript enum／字串常數檢查未涵蓋 raw SQL literal。
- **Prevention rule:** 撰寫 raw SQL enum literal 前，對照 Prisma enum 與 migration `CREATE TYPE ... AS ENUM` 的實際值；不要依業務語意自行推導名稱。
- **Tripwire:** 對 migration 中 enum label 集合做 literal 搜尋，或以 SQL integration test 實際執行各 enum 分支；repository mock tests 不足以驗證 enum literal。

## 部分更新 API 不可要求「成對」的選填欄位

- **Failure mode:** `PATCH /activities/:id/settings` 要求 `teamCount` 與 `teamNames` 必須同時提供；前端只在 TEAM 模式送 `teamNames`，導致任何 TEAM 活動的設定保存一律 400。整合測試都送成對參數，因此測試全綠。
- **Detection signal:** UI 只顯示通用驗證文案；後端實際回 `M06_VALIDATION_FAILED`，但前端把 400/422 一律換成「不符合欄位或契約規則」，看不出被哪條規則擋下。
- **Prevention rule:** PATCH 的選填欄位不可要求其他選填欄位一起出現；由唯一來源欄位（此例 `teamNames`）推導衍生值（`teamCount`），衍生欄位只做一致性比對。前端也應在錯誤映射保留後端 `code`，不要只依 HTTP status 給通用文案。
- **Tripwire:** 為每個 PATCH 端點補一條「只送單一選填欄位」的測試；前端測試斷言實際送出的 payload 形狀，而非只斷言 API 被呼叫。

## 必要設定變數必須同時出現在範例環境檔，缺少時要能定位

- **Failure mode:** `ActivitiesController` 的加入資訊端點依賴 `PUBLIC_APP_URL`，但該變數不存在於任何 `.env*`、也不在 `.env.example`／`.env.development.example`／`.env.test.example`。任何人照範例建立環境後，按下「產生加入資訊」一律得到泛用 503，且沒有任何線索指向缺少哪個設定。
- **Detection signal:** 功能完全不可用但沒有明確錯誤；`grep PUBLIC_APP_URL` 只在程式碼命中、環境檔零命中。
- **Prevention rule:** 程式新增 `process.env.X` 讀取時，同一個變更內必須同步更新所有 `.env*.example`；缺少設定時以允許清單中的「設定名稱」寫入伺服器日誌，對外維持通用 503，不洩漏值或內部細節。
- **Tripwire:** 對 `src` 的 `process.env.*` 讀取做一次比對，確認每個名稱都存在於 `.env.example`；為缺少設定與正常設定各寫一個 controller 測試。

## 前端判斷破壞性操作，必須依該筆資料自身的狀態

- **Failure mode:** 「產生加入資訊」按鈕以「右側明細是否剛好開著且已載入加入資訊」決定 create 或 rotate。未開明細時，已有 PIN 的活動仍走 create，而後端 create 同樣會作廢舊的一組 —— 使用者未經確認就讓學生手上的 PIN 失效。
- **Detection signal:** 清單列表 API 未回傳加入資訊狀態，前端只能借用明細面板狀態做判斷；破壞性操作沒有 `window.confirm`。
- **Prevention rule:** 破壞性／不可逆操作必須以「該筆資料列自身的狀態」決定語意，不可依賴另一個面板是否開啟的副狀態；若列表缺少判斷所需欄位，應在 API 契約補上（此例 `hasJoinInformation`），而不是讓前端猜。
- **Tripwire:** 為每個破壞性列操作寫測試，斷言「不開啟明細面板」時按鈕語意與確認視窗仍正確。
