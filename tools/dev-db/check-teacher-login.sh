#!/usr/bin/env bash
# 驗證 xyz@gmail.com / xyzxyz12 能否登入目前啟動中的 backend。
# 用法: bash tools/dev-db/check-teacher-login.sh [BASE_URL] [FRONTEND_ORIGIN]
# 預設 BASE_URL=http://localhost:3000，FRONTEND_ORIGIN=http://localhost:3001
# FRONTEND_ORIGIN 必須在 backend 的 CORS_ORIGIN 清單內，否則會被 origin 檢查擋成 403。
set -euo pipefail

BASE="${1:-http://localhost:3000}"
ORIGIN="${2:-http://localhost:3001}"
EMAIL="xyz@gmail.com"
PASSWORD="xyzxyz12"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT

echo "== 1. 取得 CSRF =="
CSRF_JSON=$(curl -sS -c "$JAR" "$BASE/auth/csrf")
TOKEN=$(printf '%s' "$CSRF_JSON" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).csrfToken||'')}catch{console.log('')}})")
if [ -z "$TOKEN" ]; then
  echo "FAIL: 拿不到 csrfToken，回應=$CSRF_JSON"
  exit 1
fi
echo "PASS: 取得 csrfToken"

echo "== 2. 登入 $EMAIL =="
BODY=$(printf '{"email":"%s","password":"%s"}' "$EMAIL" "$PASSWORD")
RESP=$(curl -sS -b "$JAR" -c "$JAR" -w '\n%{http_code}' \
  -H 'Content-Type: application/json' \
  -H "Origin: $ORIGIN" \
  -H "X-CSRF-Token: $TOKEN" \
  -X POST "$BASE/auth/login" -d "$BODY")

HTTP=$(printf '%s' "$RESP" | tail -n1)
BODY_OUT=$(printf '%s' "$RESP" | sed '$d')
echo "HTTP $HTTP"
echo "$BODY_OUT"

if [ "$HTTP" = "200" ] && printf '%s' "$BODY_OUT" | grep -q '"authenticated":true'; then
  echo "PASS: 登入成功，畫面測試可用"
else
  echo "FAIL: 登入未成功（預期 200 + authenticated:true）"
  exit 1
fi

echo "== 3. 讀取登入身分 =="
curl -sS -b "$JAR" -w '\nHTTP %{http_code}\n' "$BASE/auth/me"
