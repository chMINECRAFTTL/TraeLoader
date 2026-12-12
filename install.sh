#!/usr/bin/env bash
# macOS / Linux 一键注入脚本
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "[TraeLoader] 未检测到 Node.js，请先安装：https://nodejs.org/"
  exit 1
fi
node src/manager.cjs inject "$@"
node src/manager.cjs autostart on
