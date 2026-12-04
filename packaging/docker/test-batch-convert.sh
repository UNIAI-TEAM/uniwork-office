#!/usr/bin/env bash
# Exercise launcher discovery, naming and exit status without starting Electron.
set -eu
runner="$(cd "$(dirname "$0")" && pwd)/batch-convert"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/in" "$root/out"
cat >"$root/convert" <<'SH'
#!/usr/bin/env bash
set -eu
cp "$2" "$6"
printf '{"status":"ok"}\n'
SH
chmod +x "$root/convert"
export GENOFFICE_INPUT_DIR="$root/in" GENOFFICE_OUTPUT_DIR="$root/out" GENOFFICE_XVFB=0 GENOFFICE_BIN="$root/convert"
# Optional exclusions must not turn an empty input array into a file named "".
rc=0
GENOFFICE_EXCLUDE='obsolete' bash "$runner" >"$root/log" 2>&1 || rc=$?
[[ $rc == 2 ]] || { cat "$root/log"; exit 1; }

printf 'first' >"$root/in/Field Notes.docx"
printf 'second' >"$root/in/Field Notes.md"
printf 'ignore' >"$root/in/obsolete.md"
GENOFFICE_EXCLUDE='obsolete' GENOFFICE_PARALLEL=2 bash "$runner" >"$root/log"
grep -q '"status":"ok","total":2,"converted":2,"failed":0' "$root/log"
cmp "$root/in/Field Notes.docx" "$root/out/Field Notes.pdf"
cmp "$root/in/Field Notes.md" "$root/out/Field Notes.md.pdf"
[[ ! -e "$root/out/obsolete.pdf" ]]
