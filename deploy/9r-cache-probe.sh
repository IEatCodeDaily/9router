#!/bin/bash
# Live cache-accounting probe: two identical cacheable sonnet calls; the final
# chunk must carry prompt_tokens_details with cached_tokens or cache_creation_tokens.
set -euo pipefail
python3 - <<'PYEOF'
import sqlite3, json, urllib.request, time
con=sqlite3.connect('/home/rpw/.9router/db/data.sqlite')
key=con.execute('select key from apiKeys limit 1').fetchone()[0]
filler=('The quick brown fox jumps over the lazy dog near the riverbank every single morning. '*160)
def call(tag):
    body=json.dumps({'model':'claude-sonnet-5-5',
      'messages':[{'role':'system','content':'You are a deterministic test assistant. Context to memorize:\n'+filler},{'role':'user','content':'Reply with exactly: OK'}],
      'max_tokens':16,'stream':True,'stream_options':{'include_usage':True}}).encode()
    req=urllib.request.Request('http://127.0.0.1:20128/v1/chat/completions', data=body,
        headers={'Content-Type':'application/json','Authorization':'Bearer '+key,'X-Session-Id':'cache-probe-deploy'})
    chunks=[]
    with urllib.request.urlopen(req, timeout=240) as r:
        for line in r:
            s=line.decode('utf-8','replace').strip()
            if not s: continue
            if s=='data: [DONE]': break
            if s.startswith('data: '): chunks.append(s[6:])
    last=json.loads(chunks[-1])
    print(tag,'final usage:', json.dumps(last.get('usage'))[:400])
    return last.get('usage') or {}
u0=call('call0'); time.sleep(3); u1=call('call1')
def cache_seen(u):
    d = u.get('prompt_tokens_details') or {}
    return (d.get('cached_tokens',0) or 0) + (d.get('cache_creation_tokens',0) or 0)
print('CACHE_WIRE_OK' if cache_seen(u0)>0 and cache_seen(u1)>0 else 'CACHE_WIRE_MISSING')
PYEOF
