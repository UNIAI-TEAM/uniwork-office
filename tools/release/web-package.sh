#!/usr/bin/env bash
# Copies one web package (dist-web-<version>.tar.gz of a web-<version> release)
# to the download bucket behind https://uniworkos.com/downloads/office/, so that
# the UniWork build does not need this repository's releases. Run by the mirror
# job of .github/workflows/release-installers.yml; see "Web package" in
# tools/release/README.md.
#
#   tools/release/web-package.sh --dir <files> --version 0.1.0-<short sha> \
#     [--base-url https://uniworkos.com/downloads/office] [--dry-run]
#
# <files> holds dist-web-<version>.tar.gz and dist-web-<version>.tar.gz.sha256.
#
# Object keys: web/<version>/dist-web-<version>.tar.gz, then its .sha256.
# A published version never changes (UniWork pins the URL with its hash): the
# same bytes again are left alone, other bytes are refused. Nothing below web/
# is ever deleted, neither here nor by the prune of apt-repo.sh.
#
# Env: the OFFICE_S3_* values of bucket.sh. Test hook: WEB_PACKAGE_TARGET_DIR=<dir>
# writes the same keys as files instead of S3.
set -euo pipefail

die() {
  echo "web-package: $*" >&2
  exit 1
}

log() {
  echo "web-package: $*"
}

dir=''
version=''
base_url=https://uniworkos.com/downloads/office
dry_run=false
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dir) dir="${2:-}"; shift 2 ;;
    --version) version="${2:-}"; shift 2 ;;
    --base-url) base_url="${2:-}"; shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{7,40}$ ]] || die "--version must look like 0.1.0-42a5254"
if [ -z "$dir" ] || [ ! -d "$dir" ]; then die "--dir must name the directory holding the web package"; fi

target_dir="${WEB_PACKAGE_TARGET_DIR:-}"
backend=s3
if [ -n "$target_dir" ]; then
  backend=dir
  mkdir -p "$target_dir"
  target_dir="$(cd "$target_dir" && pwd)"
elif $dry_run && [ -z "${OFFICE_S3_BUCKET:-}" ]; then
  backend=none
else
  for name in OFFICE_S3_ENDPOINT OFFICE_S3_BUCKET OFFICE_S3_ACCESS_KEY_ID OFFICE_S3_SECRET_ACCESS_KEY; do
    [ -n "${!name:-}" ] || die "$name is not set"
  done
  command -v aws >/dev/null || die "aws (AWS CLI v2) is missing"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# shellcheck source=tools/release/bucket.sh
. "$(dirname "${BASH_SOURCE[0]}")/bucket.sh"

file="dist-web-$version.tar.gz"
key="web/$version/$file"
for name in "$file" "$file.sha256"; do
  [ -f "$dir/$name" ] || die "$name is missing in $dir"
done
hash="$(sha256sum <"$dir/$file" | cut -d' ' -f1)"
read -r named_hash named_file _ <"$dir/$file.sha256" || true
if [ "$named_hash" != "$hash" ] || [ "${named_file#\*}" != "$file" ]; then
  die "$file.sha256 does not name this $file (sha256 $hash)"
fi
gzip -t "$dir/$file" || die "$file is not a whole gzip file"

if get "$key" "$work/published"; then
  published="$(sha256sum <"$work/published" | cut -d' ' -f1)"
  [ "$published" = "$hash" ] ||
    die "$key is already published with other bytes (sha256 $published); a published version never changes, build a new one"
  log "$key is already published with the same bytes"
else
  put "$dir/$file" "$key" '' application/gzip
fi
# last: the hash file is there only when the package is
if get "$key.sha256" "$work/published.sha256"; then
  read -r published _ <"$work/published.sha256" || true
  [ "$published" = "$hash" ] || die "$key.sha256 is already published with another hash ($published)"
else
  put "$dir/$file.sha256" "$key.sha256" '' 'text/plain; charset=utf-8'
fi

log "sha256 $hash"
log "url $base_url/$key"
