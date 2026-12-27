#!/bin/bash
# `pnpm tla:check`: runs TLC on the fast set, every model in specs/tla/ but
# the slow ones in SLOW (about a minute). `pnpm tla:check --full` adds them
# (about 25 minutes). `pnpm tla:check <model>...` runs only the named ones
# (`pnpm tla:check PlanningDiagram.liveness`).
#
# A model is `<Module>.cfg` or `<Module>.<variant>.cfg`, checked against
# `<Module>.tla`. A model that pins one of today's bugs says so with a line
#   \* expect: <text TLC prints>
# and passes only when TLC fails and prints that text. Every other model
# passes only when TLC finds no error. TLC's full output, counterexample
# traces included, goes to stdout.
#
# tla2tools.jar is downloaded once, checked against a pinned sha256, and cached
# outside git in ${XDG_CACHE_HOME:-~/.cache}/cvm-tla. Needs Java 11 or later.
# TLA_WORKERS (default 4) caps TLC's worker threads.
set -euo pipefail

TLA_VERSION="v1.7.4"
TLA_SHA256="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
TLA_URL="https://github.com/tlaplus/tlaplus/releases/download/${TLA_VERSION}/tla2tools.jar"

root="$(cd "$(dirname "$0")/.." && pwd)"
spec_dir="$root/specs/tla"
cache_dir="${XDG_CACHE_HOME:-$HOME/.cache}/cvm-tla"
jar="$cache_dir/tla2tools-${TLA_VERSION}.jar"
workers="${TLA_WORKERS:-4}"
# The full PlanningDiagram model: 33M states, ~22 min locally, ~58 min on CI.
SLOW=("PlanningDiagram")

full=0
if [ "${1:-}" = "--full" ]; then
  full=1
  shift
fi

if ! command -v java > /dev/null 2>&1; then
  echo "ERROR: tla:check needs Java (11 or later) on PATH, and none was found." >&2
  echo "Install a JRE, for example: sudo apt install openjdk-21-jre-headless" >&2
  exit 1
fi

sha_of() { sha256sum "$1" | cut -d' ' -f1; }

if [ ! -f "$jar" ] || [ "$(sha_of "$jar")" != "$TLA_SHA256" ]; then
  mkdir -p "$cache_dir"
  echo "Downloading tla2tools.jar ${TLA_VERSION}"
  curl -fsSL -o "$jar.part" "$TLA_URL"
  actual="$(sha_of "$jar.part")"
  if [ "$actual" != "$TLA_SHA256" ]; then
    rm -f "$jar.part"
    echo "ERROR: tla2tools.jar sha256 is $actual, expected $TLA_SHA256" >&2
    exit 1
  fi
  mv "$jar.part" "$jar"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

failed=0
shopt -s nullglob
if [ "$#" -gt 0 ]; then
  cfgs=()
  for name in "$@"; do cfgs+=("$spec_dir/$name.cfg"); done
else
  cfgs=()
  for cfg in "$spec_dir"/*.cfg; do
    name="$(basename "$cfg" .cfg)"
    skip=0
    if [ "$full" -eq 0 ]; then
      for slow in "${SLOW[@]}"; do [ "$name" = "$slow" ] && skip=1; done
    fi
    if [ "$skip" -eq 1 ]; then
      echo "Skipping $name.cfg (slow; run \`pnpm tla:check --full\`)"
    else
      cfgs+=("$cfg")
    fi
  done
fi
if [ "${#cfgs[@]}" -eq 0 ]; then
  echo "ERROR: no .cfg files in $spec_dir" >&2
  exit 1
fi

for cfg in "${cfgs[@]}"; do
  name="$(basename "$cfg" .cfg)"
  module="${name%%.*}"
  expect="$(sed -n 's/^\\\* expect: //p' "$cfg")"
  echo ""
  echo "=== $name.cfg ($module.tla)${expect:+, expecting: $expect}"
  set +e
  (cd "$spec_dir" && java -XX:+UseParallelGC -cp "$jar" tlc2.TLC \
    -workers "$workers" -metadir "$work/$name" \
    -config "$name.cfg" "$module.tla") 2>&1 | tee "$work/$name.log"
  status="${PIPESTATUS[0]}"
  set -e
  if [ -n "$expect" ]; then
    if [ "$status" -ne 0 ] && grep -qF "$expect" "$work/$name.log"; then
      echo "=== $name: failed as expected"
    else
      echo "=== $name: FAIL, expected TLC to report: $expect" >&2
      failed=1
    fi
  elif [ "$status" -ne 0 ]; then
    echo "=== $name: FAIL (TLC exit $status)" >&2
    failed=1
  else
    echo "=== $name: ok"
  fi
done

exit "$failed"
