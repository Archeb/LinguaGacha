#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

case "$(uname -m)" in
  x86_64|amd64) arch="x64"; go_arch="amd64" ;;
  aarch64|arm64) arch="arm64"; go_arch="arm64" ;;
  *)
    echo "Unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

export PATH="$PWD/build/dev-tools/node_modules/node-linux-${arch}/bin:$PWD/build/dev-tools/go/bin:$PATH"

if ! node -e "process.exit(Number(process.versions.node.split('.')[0] !== '26'))" 2>/dev/null; then
  echo "Preparing local Node.js 26..."
  npm install --prefix build/dev-tools --no-audit --no-fund --ignore-scripts "node-linux-${arch}@26"
fi

need_go=0
if ! go_ver="$(go version 2>/dev/null)" || echo "$go_ver" | grep -q "gccgo"; then
  need_go=1
else
  go_minor="$(echo "$go_ver" | sed -n 's/.*go1\.\([0-9]*\).*/\1/p')"
  if [ -z "$go_minor" ] || [ "$go_minor" -lt 27 ]; then
    need_go=1
  fi
fi
if [ "$need_go" -eq 1 ]; then
  echo "Preparing local Go 1.27.5..."
  mkdir -p build/dev-tools
  rm -rf build/dev-tools/go
  curl -fsSL "https://go.dev/dl/go1.27.5.linux-${go_arch}.tar.gz" | tar -C build/dev-tools -xzf -
fi
if [ -d "$PWD/build/dev-tools/go" ]; then
  export GOROOT="$PWD/build/dev-tools/go"
fi

if [ ! -x "node_modules/.bin/electron-vite" ]; then
  npm ci --include=optional
fi

exec npm run dev "$@"
