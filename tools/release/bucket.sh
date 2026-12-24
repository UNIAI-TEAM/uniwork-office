# shellcheck shell=bash
# The download bucket behind https://uniworkos.com/downloads/office/, for the
# scripts that write to it (apt-repo.sh, web-package.sh). Sourced, never run.
#
# The caller sets, before sourcing: work (a temporary directory), backend
# (s3 | dir | none), target_dir (for dir), dry_run (true | false) and die().
# Env for s3: OFFICE_S3_ENDPOINT, OFFICE_S3_BUCKET, OFFICE_S3_ACCESS_KEY_ID,
# OFFICE_S3_SECRET_ACCESS_KEY, OFFICE_S3_REGION (optional, default hn-2).

aws_config="$work/aws-config"
printf '[default]\ns3 =\n    addressing_style = path\n' >"$aws_config"

# The endpoint and the credentials go to the aws process only, as environment.
aws_cli() {
  AWS_ENDPOINT_URL="${OFFICE_S3_ENDPOINT:-}" \
    AWS_ACCESS_KEY_ID="${OFFICE_S3_ACCESS_KEY_ID:-}" \
    AWS_SECRET_ACCESS_KEY="${OFFICE_S3_SECRET_ACCESS_KEY:-}" \
    AWS_DEFAULT_REGION="${OFFICE_S3_REGION:-hn-2}" \
    AWS_CONFIG_FILE="$aws_config" \
    AWS_SHARED_CREDENTIALS_FILE=/dev/null \
    AWS_EC2_METADATA_DISABLED=true \
    AWS_REQUEST_CHECKSUM_CALCULATION=when_required \
    AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
    AWS_PAGER='' \
    aws "$@"
}

# put <local file> <key> [cache-control] [content-type]
put() {
  local src="$1" key="$2" cache="${3:-}" type="${4:-}"
  if $dry_run; then
    echo "PUT $key${cache:+ (Cache-Control: $cache)}${type:+ (Content-Type: $type)}"
    return
  fi
  case "$backend" in
    dir)
      mkdir -p "$(dirname "$target_dir/$key")"
      cp "$src" "$target_dir/$key.part"
      mv -f "$target_dir/$key.part" "$target_dir/$key"
      ;;
    s3)
      local args=(--only-show-errors --no-progress)
      if [ -n "$cache" ]; then args+=(--cache-control "$cache"); fi
      if [ -n "$type" ]; then args+=(--content-type "$type"); fi
      aws_cli s3 cp "${args[@]}" "$src" "s3://$OFFICE_S3_BUCKET/$key"
      ;;
  esac
}

# get <key> <local file>: 0 = downloaded, 1 = the object does not exist
get() {
  local key="$1" dest="$2"
  case "$backend" in
    none) return 1 ;;
    dir)
      [ -f "$target_dir/$key" ] || return 1
      cp "$target_dir/$key" "$dest" || die "could not read $key"
      ;;
    s3)
      if ! aws_cli s3 cp --only-show-errors --no-progress "s3://$OFFICE_S3_BUCKET/$key" "$dest" 2>"$work/get.err"; then
        if grep -Eq '\(404\)|NoSuchKey|Not Found|does not exist' "$work/get.err"; then
          return 1
        fi
        cat "$work/get.err" >&2
        die "could not read $key"
      fi
      ;;
  esac
}

remove() {
  local key="$1"
  if $dry_run; then
    echo "DELETE $key"
    return
  fi
  case "$backend" in
    dir) rm -f "$target_dir/$key" ;;
    s3) aws_cli s3 rm --only-show-errors "s3://$OFFICE_S3_BUCKET/$key" ;;
  esac
}

# list <prefix ending in />: the keys below it, one per line
list() {
  local prefix="$1"
  case "$backend" in
    none) ;;
    dir)
      if [ -d "$target_dir/$prefix" ]; then
        (cd "$target_dir" && find "$prefix" -type f ! -name '*.part' | sort)
      fi
      ;;
    s3)
      # a failed listing fails the run; an empty one prints "None" and is fine
      local listing
      listing="$(aws_cli s3api list-objects-v2 --bucket "$OFFICE_S3_BUCKET" --prefix "$prefix" \
        --query 'Contents[].Key' --output text)" || die "could not list $prefix"
      printf '%s\n' "$listing" | tr '\t' '\n' | { grep -v '^None$' || [ $? -eq 1 ]; } | sort
      ;;
  esac
}
