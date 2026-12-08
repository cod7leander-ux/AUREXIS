#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="$ROOT/godot"
CACHE="$PROJECT/_downloads"
WORK="$CACHE/runtime-addons"
TERRAIN_URL="https://github.com/TokisanGames/Terrain3D/releases/download/v1.1.0-stable/Terrain3D_v1.1.0-stable.zip"
EFFEKSEER_URL="https://github.com/effekseer/EffekseerForGodot4/releases/download/1.80.5.1/EffekseerForGodot4-180_5_1.zip"

mkdir -p "$CACHE" "$PROJECT/addons"
rm -rf "$WORK"
mkdir -p "$WORK/terrain" "$WORK/effekseer"

fetch() {
  local url="$1" target="$2" sha="$3"
  if [[ ! -f "$target" ]]; then
    curl --fail --location --retry 3 --connect-timeout 20 --max-time 240 -o "$target" "$url"
  fi
  echo "$sha  $target" | sha256sum --check --status || {
    rm -f "$target"
    echo "Checksum mismatch: $target" >&2
    exit 1
  }
}

fetch "$TERRAIN_URL" "$CACHE/terrain3d.zip" "51b78bc758f5759cbc8eaaab14e5cf4e8661717e265fdd760f5abf945f15b243"
fetch "$EFFEKSEER_URL" "$CACHE/effekseer.zip" "1a4987f748156b4707659e9b96b9e28dad42614e2862dc63ec0da8408e089cb6"
unzip -q "$CACHE/terrain3d.zip" -d "$WORK/terrain"
unzip -q "$CACHE/effekseer.zip" -d "$WORK/effekseer"

terrain_dir="$(find "$WORK/terrain" -type d -path '*/addons/terrain_3d' -print -quit)"
effekseer_dir="$(find "$WORK/effekseer" -type d -path '*/addons/effekseer' -print -quit)"
[[ -n "$terrain_dir" ]] || { echo 'Terrain3D addon directory missing from archive' >&2; exit 1; }
[[ -n "$effekseer_dir" ]] || { echo 'Effekseer addon directory missing from archive' >&2; exit 1; }

rm -rf "$PROJECT/addons/terrain_3d" "$PROJECT/addons/effekseer"
cp -a "$terrain_dir" "$PROJECT/addons/terrain_3d"
cp -a "$effekseer_dir" "$PROJECT/addons/effekseer"

find "$PROJECT/addons/terrain_3d" -type f | sort > "$CACHE/terrain3d-files.txt"
find "$PROJECT/addons/effekseer" -type f | sort > "$CACHE/effekseer-files.txt"
echo "Installed Terrain3D $(wc -l < "$CACHE/terrain3d-files.txt") files"
echo "Installed Effekseer $(wc -l < "$CACHE/effekseer-files.txt") files"
