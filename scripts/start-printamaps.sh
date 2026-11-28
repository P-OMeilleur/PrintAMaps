#!/usr/bin/env bash
# Start PrintAMaps at http://localhost:8765/ (serves the folder this script is in).
set -e
PORT="${PORT:-8765}"
DIR="$(cd "$(dirname "$0")" && pwd)"
# When run from the repo's scripts/ folder, serve the built app in ../dist.
if [ ! -f "$DIR/index.html" ] && [ -f "$DIR/../dist/index.html" ]; then DIR="$(cd "$DIR/../dist" && pwd)"; fi
cd "$DIR"
if [ ! -f index.html ]; then echo "index.html not found in $DIR"; exit 1; fi
if command -v python3 >/dev/null; then SERVER=(python3 -m http.server "$PORT" --bind 127.0.0.1)
elif command -v node >/dev/null; then SERVER=(node -e "require('http').createServer((q,s)=>{const f=require('path').join('$DIR',decodeURIComponent(q.url.split('?')[0])==='/'?'index.html':decodeURIComponent(q.url.split('?')[0]));require('fs').readFile(f,(e,d)=>{if(e){s.writeHead(404);return s.end()}s.writeHead(200,{'Content-Type':f.endsWith('.html')?'text/html; charset=utf-8':'application/octet-stream'});s.end(d)})}).listen($PORT,'127.0.0.1')")
else echo "Needs python3 or node."; exit 1; fi
echo "PrintAMaps: http://localhost:$PORT/  (Ctrl+C to stop)"
( sleep 1; command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT/" >/dev/null 2>&1 || true ) &
exec "${SERVER[@]}"
