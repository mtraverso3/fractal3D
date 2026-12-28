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
for shader in assets/shaders/objects/*.wgsl; do
    name=$(basename "$shader" .wgsl)
    cat assets/shaders/scene.wgsl "$shader" web/sample.wgsl > "$OUT/$name.wgsl"
    naga "$OUT/$name.wgsl" "$OUT/$name.frag" \
        --profile es300 --entry-point fragment_sample --shader-stage fragment
    rm "$OUT/$name.wgsl"
done

# Everything the page loads goes into a directory named after its contents, so browsers can keep
# it without asking again
VERSION=$(cd "$OUT" && sha256sum -- * | sha256sum | cut -c1-12)
mkdir -p "$OUT/assets/$VERSION"
mv "$OUT"/*.js "$OUT"/*.css "$OUT"/*.frag "$OUT/assets/$VERSION/"
sed -i.bak -E "s#(href|src)=\"([a-z0-9_-]+\.(js|css|frag))\"#\1=\"assets/$VERSION/\2\"#" "$OUT/index.html"
rm "$OUT/index.html.bak"
printf '/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n' > "$OUT/_headers"
