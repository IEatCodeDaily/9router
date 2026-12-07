#!/bin/bash
# 9router v0.5.128 build on serving host (proven v0.5.119->123 path).
set -euo pipefail
SRC=/home/rpw/builds/9r-v05128-src
cd "$SRC"
export PATH=/usr/local/lib/nodejs/node-v24.15.0-linux-x64/bin:$PATH
echo "node: $(node -v)"

echo "=== npm install"
npm install --no-audit --no-fund 2>&1 | tail -2

echo "=== build (postbuild does NOT run: copy assets manually after)"
npm run build 2>&1 | tail -3

echo "=== copy standalone assets"
node scripts/copy-standalone-assets.mjs 2>&1 | tail -2

echo "=== stage deploy dir"
STAND=/home/rpw/.local/share
OLD=$STAND/9router-v0.5.123-cache1
NEW=$STAND/9router-v0.5.128-cache1
rm -rf "$NEW"
mkdir -p "$NEW"
cp -a "$SRC/.next/standalone/." "$NEW/"
# runtime node_modules: deps unchanged since 0.5.123 -> hardlink the proven set
cp -al "$OLD/node_modules" "$NEW/node_modules"
# open-sse runtime executors dir (loaded by path at runtime)
mkdir -p "$NEW/open-sse"
cp -a "$SRC/open-sse/executors" "$NEW/open-sse/" 2>/dev/null || true
cp -a "$SRC/open-sse/lib" "$NEW/open-sse/" 2>/dev/null || true
[ -f "$NEW/custom-server.js" ] || cp "$SRC/custom-server.js" "$NEW/" 2>/dev/null || true

echo "=== verify local-patch markers in compiled bytes (each must be >0)"
for marker in 'CC/Agent-SDK' 'quota_exhausted' 'prompt_tokens_details'; do
  n=$(grep -rlF "$marker" "$NEW/.next/server" | wc -l)
  echo "marker '$marker': $n files"
  [ "$n" -gt 0 ] || { echo "MARKER MISSING"; exit 5; }
done

echo "BUILD_STAGE_OK"
