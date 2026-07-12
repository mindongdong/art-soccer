#!/usr/bin/env bash
# Regenerate gallery thumbnails (PLAN §9) with headless Chrome.
#
# Every match in public/data/matches.json is rendered in ?shot=1 mode (finished
# sculpture, fixed camera pose, no UI) so the thumbnails compare height and
# color honestly. Re-run after any shader/tuning change, with a dev server up:
#
#   cd web && npm run dev -- --port 5199   # in another terminal
#   npm run thumbnails                     # or: bash scripts/thumbnails.sh
set -euo pipefail
cd "$(dirname "$0")/.."

BASE_URL="${1:-http://localhost:5199}"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OUT_DIR="public/thumbs"

if [ ! -x "$CHROME" ]; then
  echo "error: Chrome not found at $CHROME" >&2
  exit 1
fi
mkdir -p "$OUT_DIR"

ids=$(python3 -c "import json; print(' '.join(str(e['match_id']) for e in json.load(open('public/data/matches.json'))))")
for id in $ids; do
  "$CHROME" --headless=new --hide-scrollbars --window-size=520,780 \
    --virtual-time-budget=9000 \
    --screenshot="$OUT_DIR/$id.png" \
    "$BASE_URL/?m=$id&shot=1" 2>/dev/null
  echo "thumb $OUT_DIR/$id.png"
done
