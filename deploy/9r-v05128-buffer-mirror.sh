#!/bin/bash
set -euo pipefail
NEW=/home/rpw/.local/share/9router-v0.5.128-cache1
NODE=/usr/local/lib/nodejs/node-v24.15.0-linux-x64/bin/node
OLDSTR='let b={...a};return void 0!==b.input_tokens&&(b.input_tokens+=2e3)'
INS='if(void 0===b.prompt_tokens_details&&(void 0!==b.cache_read_input_tokens||void 0!==b.cache_creation_input_tokens))b.prompt_tokens_details={cached_tokens:b.cache_read_input_tokens||0,cache_creation_tokens:b.cache_creation_input_tokens||0};'
NEWSTR="let b={...a};${INS}return void 0!==b.input_tokens&&(b.input_tokens+=2e3)"

for F in "$NEW/.next/server/chunks/2099.js" "$NEW/.next/server/chunks/5330.js"; do
  N=$(grep -cF "$OLDSTR" "$F" || true)
  [ "$N" = "1" ] || { echo "ANCHOR FAIL in $F (count: $N)"; exit 2; }
  cp "$F" "$F.orig-cache3"
  python3 - "$F" "$OLDSTR" "$NEWSTR" <<'PYEOF'
import sys
path, old, new = sys.argv[1], sys.argv[2], sys.argv[3]
src = open(path, encoding='utf-8').read()
assert src.count(old) == 1
open(path + '.patched', 'w', encoding='utf-8').write(src.replace(old, new))
PYEOF
  mv "$F.patched" "$F"
  "$NODE" --check "$F"
  echo "patched+checked: $(basename "$F")"
done
sudo -n systemctl restart 9router.service
sleep 6
systemctl is-active 9router.service
curl -s -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:20128/api/health
echo "STAGED3_OK"
