#!/usr/bin/env bash
# Builds the web version into dist/, ready to be served as static assets.
#
# Needs naga (cargo install naga-cli), which translates the desktop app's shaders to GLSL.
set -euo pipefail

cd "$(dirname "$0")/.."

OUT=dist

rm -rf "$OUT"
mkdir "$OUT"
cp web/static/* "$OUT/"
translate() {
    cat assets/shaders/scene.wgsl - web/sample.wgsl > "$OUT/$1.wgsl"
    naga "$OUT/$1.wgsl" "$OUT/$1.frag" \
        --profile es300 --entry-point fragment_sample --shader-stage fragment
    rm "$OUT/$1.wgsl"
}
for shader in assets/shaders/objects/*.wgsl; do
    grep -v '^#' "$shader" | translate "$(basename "$shader" .wgsl)"
done
# The versions for very close to the surface replace what is in #ifndef CLOSE_UP
for shader in web/close-ups/*.wgsl; do
    name=$(basename "$shader" .wgsl)
    sed '/^#ifndef CLOSE_UP/,/^#endif/d' "assets/shaders/objects/$name.wgsl" | cat - "$shader" |
        translate "$name-close-up"
done

# Everything the page loads goes into a directory named after its contents, so browsers can keep
# it without asking again
VERSION=$(cd "$OUT" && sha256sum -- * | sha256sum | cut -c1-12)
mkdir -p "$OUT/assets/$VERSION"
mv "$OUT"/*.js "$OUT"/*.css "$OUT"/*.frag "$OUT/assets/$VERSION/"
sed -i.bak -E "s#(href|src)=\"([a-z0-9_-]+\.(js|css|frag))\"#\1=\"assets/$VERSION/\2\"#" "$OUT/index.html"
rm "$OUT/index.html.bak"
printf '/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n' > "$OUT/_headers"
