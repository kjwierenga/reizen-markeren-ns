#!/bin/sh
# Maak de ZIP voor de Chrome Web Store.
set -eu
cd "$(dirname "$0")"
version=$(python3 -c 'import json; print(json.load(open("manifest.json"))["version"])')
out="dist/zakelijk-markeren-voor-mijn-ns-$version.zip"
mkdir -p dist
rm -f "$out"
python3 -m zipfile -c "$out.tmp.zip" manifest.json content.js icons
mv "$out.tmp.zip" "$out"
echo "$out"
