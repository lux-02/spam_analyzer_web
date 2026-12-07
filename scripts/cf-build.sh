#!/bin/bash
# Build the Worker bundle. OpenNext inlines .env* files into the bundle, so refuse to build if any exist.
# Only public NEXT_PUBLIC_* values are exported (inlined into the browser bundle by next build).
set -euo pipefail
cd "$(dirname "$0")/.."
if ls -a | grep -qE '^\.env|^\.dev\.vars'; then echo "refusing: env file present" >&2; exit 1; fi
export NEXT_PUBLIC_BASE_URL="https://mail.n2f.site"
export NEXT_PUBLIC_GA_ID="G-4DHH164981"
export NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION="xgLQRSfbUSTRfVabCZqQFzwUejV-oOMegnvKCmbKSZo"
export NEXT_PUBLIC_NAVER_SITE_VERIFICATION="3f3f0a5ba1a8148c2ca0190dc00cdcbd6d0c6de8"
# Turnstile stays off until the owner sets BOTH keys (utils/turnstile.js requires both):
export NEXT_PUBLIC_TURNSTILE_SITE_KEY="0x4AAAAAAFdsw3gm_JhGftKY"
export NEXT_TELEMETRY_DISABLED=1
npx opennextjs-cloudflare build
