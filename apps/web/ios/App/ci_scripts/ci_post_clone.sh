#!/bin/bash
set -euo pipefail

cd "${CI_PRIMARY_REPOSITORY_PATH:?Run this hook from Xcode Cloud}"

if [[ ! "${FIN_SUPABASE_PUBLISHABLE_KEY:-}" =~ ^sb_publishable_[a-zA-Z0-9_-]+$ ]]; then
  echo 'Set FIN_SUPABASE_PUBLISHABLE_KEY to the Fin client publishable key.' >&2
  exit 1
fi

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) === 24 ? 0 : 1)'; then
  brew install node@24
  export PATH="$(brew --prefix node@24)/bin:$PATH"
fi

pnpm_version="$(node -p 'require("./package.json").packageManager.split("@")[1]')"
npx --yes "pnpm@$pnpm_version" install --frozen-lockfile
npx --yes "pnpm@$pnpm_version" ios:sync

umask 077
printf 'FIN_SUPABASE_REF = mzpnqhqgclmqddktbcvf\nFIN_SUPABASE_KEY = %s\n' \
  "$FIN_SUPABASE_PUBLISHABLE_KEY" > apps/web/ios/App/Connected.xcconfig
