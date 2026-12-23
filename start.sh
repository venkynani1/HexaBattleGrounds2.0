#!/bin/sh
cd "$(dirname "$0")" || exit 1
[ -f dist/server/index.js ] || { npm install && npm run build; }
[ -d node_modules ] || npm install --omit=dev
exec node dist/server/index.js
