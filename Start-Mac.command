#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v node >/dev/null || { echo 'Install Node.js 24+ / Node.js 24 이상을 설치하세요. https://nodejs.org/en/download'; exit 1; }
exec node start.mjs
