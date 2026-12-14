#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
if command -v node >/dev/null 2>&1; then
  node serve.mjs
else
  echo "Node.js 18+ is required: https://nodejs.org"
  exit 1
fi
