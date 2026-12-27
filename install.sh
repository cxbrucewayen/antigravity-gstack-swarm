#!/usr/bin/env bash
# macOS & Linux installer for Antigravity, Codex CLI and Claude Code.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
GSTACK_REPO_URL="${GSTACK_REPO_URL:-https://github.com/garrytan/gstack.git}"
GSTACK_DEST="${GSTACK_ROOT:-$HOME/.gemini/gstack}"
PLUGIN_DEST="$HOME/.gemini/config/plugins/gstack-swarm"

command -v node >/dev/null 2>&1 || { echo "Error: Node.js (>= 20) is required." >&2; exit 1; }
HOST_TOOL="$REPO_ROOT/scripts/hosts.mjs"
for arg in "$@"; do
  if [ "$arg" = --dry-run ]; then
    exec node "$HOST_TOOL" plan "$@"
  fi
done
PLAN="$(node "$HOST_TOOL" plan "$@")"
SELECTED="${PLAN#*:}"
if [[ "$PLAN" == reuse:* ]]; then
  echo "Reusing $GSTACK_DEST; preserving Antigravity and existing launchers."
  NATIVE="$(printf '%s\n' "$SELECTED" | tr ',' '\n' | grep -v '^agy$' | paste -sd, -)"
  exec node "$HOST_TOOL" deploy --hosts "$NATIVE"
fi
[[ "$PLAN" == bootstrap:* ]] || { echo 'Invalid installation plan.' >&2; exit 1; }

echo "==> [1/6] Checking prerequisites (Node.js >= 20, git, jq, Bun)..."
node "$REPO_ROOT/scripts/stage-runtime.mjs" check "$GSTACK_DEST" "$PLUGIN_DEST"
command -v git >/dev/null 2>&1 || { echo "Error: git is required." >&2; exit 1; }

if ! command -v bun >/dev/null 2>&1; then
  echo "    Installing Bun..."
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi

echo "==> [2/6] Cloning or updating garrytan/gstack in $GSTACK_DEST..."
mkdir -p "$(dirname "$GSTACK_DEST")"
if [ -d "$GSTACK_DEST/.git" ]; then
  git -C "$GSTACK_DEST" pull --ff-only
else
  git clone --depth 1 "$GSTACK_REPO_URL" "$GSTACK_DEST"
fi

echo "==> [3/6] Injecting Antigravity Full-Tier Host & Zero-Trust Swarm Lock Engine..."
if [[ ",$SELECTED," == *,agy,* ]]; then
  node "$REPO_ROOT/scripts/stage-runtime.mjs" generator "$GSTACK_DEST" "$PLUGIN_DEST"
else
  node "$REPO_ROOT/scripts/stage-runtime.mjs" copy "$GSTACK_DEST" "$PLUGIN_DEST"
  chmod +x "$GSTACK_DEST/bin/gstack-swarm-lock.mjs" "$GSTACK_DEST/bin/gstack-test-matrix.mjs" "$GSTACK_DEST/bin/gstack-dispatch.mjs"
fi

mkdir -p "$HOME/.local/bin"
if [ ! -e "$HOME/.local/bin/gstack" ] && [ ! -L "$HOME/.local/bin/gstack" ]; then
  cat > "$HOME/.local/bin/gstack" <<'EOF'
#!/usr/bin/env bash
exec node "${GSTACK_ROOT:-$HOME/.gemini/gstack}/bin/gstack-dispatch.mjs" "$@"
EOF
  chmod +x "$HOME/.local/bin/gstack"
fi

echo "==> [4/6] Installing dependencies & compiling native binaries + 64 upstream skills..."
(
  cd "$GSTACK_DEST"
  bun install
  if [ ! -f .gstack-installed-hosts ]; then
    printf '%s\n' "$SELECTED" | tr ',' '\n' > .gstack-installed-hosts
  fi
  bash scripts/build.sh
  bun run build:diagram-render
  if [[ ",$SELECTED," == *,agy,* ]]; then
    bun --no-env-file --config=/dev/null scripts/gen-skill-docs.ts --host agy
  fi
  if [ "${SKIP_BROWSER_DOWNLOAD:-0}" != "1" ]; then
    npx playwright install chromium
  fi
)

echo "==> [5/6] Publishing managed packages..."
node "$HOST_TOOL" deploy --hosts "$SELECTED"
if [[ ",$SELECTED," != *,agy,* ]]; then exit 0; fi

(
  cd "$GSTACK_DEST"
  . bin/gstack-state-root.sh
  . bin/gstack-install-registry.sh
  gstack_state_root_select
  GSTACK_STATE_ROOT="$_gstack_sr_root"
  VER="$(tr -d '\r\n' < VERSION)"
  gstack_install_registry_upsert "agy" "global" "-" "$PLUGIN_DEST/skills" "$GSTACK_DEST" "$GSTACK_DEST" "$VER" "true" "committed"
)

echo "==> [6/6] Running verification tests & gstack doctor..."
(cd "$REPO_ROOT" && node --test tests/*.test.mjs)
node "$GSTACK_DEST/bin/gstack-dispatch.mjs" doctor
echo "SUCCESS! Antigravity GStack Swarm is installed and active (ensure ~/.local/bin is on your PATH)."
