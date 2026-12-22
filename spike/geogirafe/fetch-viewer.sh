#!/bin/sh
# Copies the static GeoGirafe 1.3.0 build out of the official image, pinned by digest.
# The container is never started. Output goes to vendor/, which is gitignored.
set -eu
cd "$(dirname "$0")"
image="geogirafe/viewer@sha256:028c2997c9b72136aab974f425d7bed743b81626f71d4f00a3d4794203da5c89"
docker pull --platform linux/amd64 "$image"
id=$(docker create --platform linux/amd64 "$image")
trap 'docker rm "$id" >/dev/null' EXIT
rm -rf vendor
mkdir vendor
docker cp "$id:/var/www/localhost/htdocs" vendor/htdocs
grep -q '"version":"1.3.0"' vendor/htdocs/about.json
echo "GeoGirafe 1.3.0 is in spike/geogirafe/vendor/htdocs"
