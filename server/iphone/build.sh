#!/bin/sh
set -eu
version=09a3a9c625d2149cd3019be66772d20cbfbe1019
digest=8c776b8684b82b8e932fda7cde3a7f9531289385006725cdffb53c36a97b6dd9
src=$(cd "$(dirname "$0")" && pwd)
dest="$HOME/Library/Caches/paseo-simulator"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=${1:-"$work/pinky.tgz"}
if [ $# -eq 0 ]; then
  curl -fsSL "https://codeload.github.com/DIYgod/pinky/tar.gz/$version" -o "$archive"
fi
echo "$digest  $archive" | shasum -a 256 -c -
tar -xzf "$archive" -C "$work"
cd "$work/pinky-$version"
mkdir cmd/paseo-iphone
cp "$src"/*.go cmd/paseo-iphone/
# Compile Pinky's WebCodecs converter with the bridge in the same package.
for f in codec.go codec_test.go; do
  sed 's/^package webmirror$/package main/' "internal/webmirror/$f" > "cmd/paseo-iphone/$f"
done
go test -mod=readonly ./cmd/paseo-iphone
go build -mod=readonly -trimpath -ldflags="-s -w" -o "$work/iphone" ./cmd/paseo-iphone
mkdir -p "$dest"
cp LICENSE "$dest/iphone-pinky-LICENSE"
mv "$work/iphone" "$dest/iphone-09a3a9c6"
