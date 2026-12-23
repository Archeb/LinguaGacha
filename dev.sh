#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

case "$(uname -m)" in
  x86_64|amd64) arch="x64" ;;
  aarch64|arm64) arch="arm64" ;;
  *)
    echo "Unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

export PATH="$PWD/build/dev-tools/node_modules/node-linux-${arch}/bin:$PATH"

if ! node -e "process.exit(Number(process.versions.node.split('.')[0] !== '26'))" 2>/dev/null; then
  echo "Preparing local Node.js 26..."
  npm install --prefix build/dev-tools --no-audit --no-fund --ignore-scripts "node-linux-${arch}@26"
fi

if [ ! -x "node_modules/.bin/electron-vite" ]; then
  npm ci --include=optional
fi

exec npm run dev "$@"
