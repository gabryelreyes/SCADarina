#!/usr/bin/env bash
# Runs SCADarina's checks against a throwaway container.
#
#   tests/run.sh                  all layers
#   tests/run.sh unit server      only the layers named (unit, server, browser)
#
# Needs Docker and Python 3. Node and the browser run in containers, unless
# SCADARINA_TEST_NATIVE_NODE=1 says to use the Node installed on this machine.
# SCADARINA_TEST_SKIP_BUILD=1 reuses an image already built as scadarina:test.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE=scadarina:test
CONTAINER=scadarina-test
PORT=5344
NATIVE_NODE="${SCADARINA_TEST_NATIVE_NODE:-0}"
SKIP_BUILD="${SCADARINA_TEST_SKIP_BUILD:-0}"

layers=("$@")
[ ${#layers[@]} -gt 0 ] || layers=(unit server browser)
needs_app=0
for layer in "${layers[@]}"; do
  case "$layer" in
    unit) ;;
    server|browser) needs_app=1 ;;
    *) echo "unknown layer: $layer (use unit, server, browser)" >&2; exit 2 ;;
  esac
done

MODELS=""
LIBRARIES=""
cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  if [ -n "$LIBRARIES" ] && [ -d "$LIBRARIES" ]; then
    rm -rf "$LIBRARIES"
  fi
  if [ -n "$MODELS" ] && [ -d "$MODELS" ]; then
    # The app runs as root inside the container, so the folder is emptied from a container too.
    docker run --rm --entrypoint sh -v "$MODELS":/m "$IMAGE" -c 'rm -rf /m/..?* /m/.[!.]* /m/*' >/dev/null 2>&1 || true
    rmdir "$MODELS" 2>/dev/null || true
  fi
}
trap cleanup EXIT

start_app() {
  if [ "$SKIP_BUILD" != "1" ]; then
    echo "== building $IMAGE"
    docker build -q -t "$IMAGE" "$ROOT/scadarina" >/dev/null
  fi
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true

  MODELS="$(mktemp -d "${TMPDIR:-/tmp}/scadarina-test-models.XXXXXX")"
  # Entries owned by root, as left behind by earlier versions of the app, and a link pointing outside the folder.
  docker run --rm --entrypoint sh -v "$MODELS":/m "$IMAGE" -c \
    'echo "cube(1);" > /m/rooted.scad && ln -s /etc/passwd /m/outside-link'

  # The fixture libraries, plus entries the library browser must not show or follow.
  LIBRARIES="$(mktemp -d "${TMPDIR:-/tmp}/scadarina-test-libraries.XXXXXX")"
  cp -r "$ROOT/tests/fixtures/libraries/." "$LIBRARIES/"
  mkdir "$LIBRARIES/.hidden"
  echo "cube(1);" > "$LIBRARIES/.hidden/secret.scad"
  ln -s /etc/passwd "$LIBRARIES/outside-link.scad"
  ln -s /etc "$LIBRARIES/outside-folder"
  chmod -R a+rX "$LIBRARIES"

  echo "== starting $CONTAINER on port $PORT"
  docker run -d --name "$CONTAINER" -p "127.0.0.1:$PORT:5000" \
    -v "$MODELS":/app/models \
    -v "$LIBRARIES":/root/.local/share/OpenSCAD/libraries:ro \
    "$IMAGE" >/dev/null

  for _ in $(seq 1 60); do
    if python3 -c 'import sys, urllib.request; urllib.request.urlopen(sys.argv[1], timeout=2)' \
      "http://127.0.0.1:$PORT/" 2>/dev/null; then
      return 0
    fi
    sleep 0.5
  done
  echo "the app did not answer on port $PORT" >&2
  docker logs --tail 40 "$CONTAINER" >&2 || true
  return 1
}

run_unit() {
  if [ "$NATIVE_NODE" = "1" ]; then
    (cd "$ROOT" && node --test "tests/unit/*.test.js")
  else
    docker run --rm -v "$ROOT":/repo:ro -w /repo node:24-alpine node --test "tests/unit/*.test.js"
  fi
}

run_server() {
  PYTHONDONTWRITEBYTECODE=1 SCADARINA_URL="http://127.0.0.1:$PORT" SCADARINA_MODELS_DIR="$MODELS" SCADARINA_CONTAINER="$CONTAINER" \
    python3 -m unittest discover -s "$ROOT/tests/server" -v
}

run_browser() {
  if [ "$NATIVE_NODE" = "1" ]; then
    (cd "$ROOT/tests/browser" && npm ci --no-fund --no-audit \
      && npx playwright install --with-deps chromium \
      && SCADARINA_URL="http://127.0.0.1:$PORT" npx playwright test)
  else
    local version
    version="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["devDependencies"]["@playwright/test"])' \
      "$ROOT/tests/browser/package.json")"
    # Mounted read-only and copied inside, so no root-owned node_modules appears in the checkout.
    docker run --rm --network "container:$CONTAINER" -e SCADARINA_URL=http://localhost:5000 \
      -v "$ROOT/tests/browser":/src:ro "mcr.microsoft.com/playwright:v${version}-noble" \
      sh -c 'cp -r /src /work && cd /work && npm ci --no-fund --no-audit && npx playwright test'
  fi
}

[ "$needs_app" = "0" ] || start_app

failed=()
for layer in "${layers[@]}"; do
  echo "== $layer checks"
  "run_$layer" || failed+=("$layer")
done

if [ ${#failed[@]} -gt 0 ]; then
  if [ "$needs_app" = "1" ]; then
    echo "== last lines of the app's log" >&2
    docker logs --tail 30 "$CONTAINER" >&2 || true
  fi
  echo "FAILED: ${failed[*]}"
  exit 1
fi
echo "ALL CHECKS PASSED"
