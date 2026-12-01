#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/_site"

# Compile the editor and synthesizer. BetaSoundLabs builds and serves the lab pages.
(cd "$ROOT/goldbox" && npm run build-synth && npm run build-editor)

rm -rf "$OUT"
mkdir -p "$OUT/editor" "$OUT/licenses"
cp -r "$ROOT/site/." "$OUT/"
cp "$ROOT/goldbox/website/index.html" "$OUT/editor/"
cp "$ROOT/goldbox/website/beepbox_editor.min.js" "$OUT/editor/"
cp "$ROOT/goldbox/website/user-assistant.js" "$OUT/editor/"
for file in favicon.ico apple-touch-icon.png icon_32.png icon_maskable_192.png icon_shadow_192.png icon_windows_150.png browserconfig.xml manifest.webmanifest; do
  [ ! -f "$ROOT/goldbox/website/$file" ] || cp "$ROOT/goldbox/website/$file" "$OUT/editor/"
done
cp "$ROOT/goldbox/LICENSE.md" "$OUT/licenses/GoldBox-MIT.txt"
# Serve the pinned encoder independently, with its corresponding upstream source.
LAMEJS="$ROOT/goldbox/node_modules/lamejs"
cp "$LAMEJS/lame.min.js" "$OUT/editor/lame-1.2.0.min.js"
cp "$LAMEJS/LICENSE" "$OUT/licenses/LAMEJS-NOTICE.txt"
tar -czf "$OUT/licenses/lamejs-1.2.0-source.tar.gz" -C "$LAMEJS" \
    LICENSE README.md package.json lame.all.js makeall.sh minify.sh src/js \
    -C "$ROOT/site/licenses" LGPL-3.0.txt GPL-3.0.txt
touch "$OUT/.nojekyll"
echo "BetaRox editor site assembled in $OUT"
