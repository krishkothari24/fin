#!/bin/zsh
# Set up a fresh Mac checkout and open the local workspace with bank sync off.
emulate -L zsh
set -eu
umask 077
cd -- "${0:A:h}"
export PATH="$PWD/.fin-tools/pnpm/node_modules/.bin:/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/node@22/bin:/usr/local/opt/node@24/bin:/usr/local/opt/node@22/bin:$PATH:/opt/homebrew/bin:/usr/local/bin"
unset NODE_OPTIONS NODE_DEBUG NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED SSLKEYLOGFILE
export CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 NO_UPDATE_NOTIFIER=1

# Don't switch PostgreSQL majors underneath an existing database.
major=16
if [[ -f .fin-local/postgres/PG_VERSION ]]; then
  major="$(<.fin-local/postgres/PG_VERSION)"
  if [[ "$major" != <14-> ]]; then
    print -u2 'Check the existing PostgreSQL version before starting Fin.'
    exit 1
  fi
fi
if [[ "$major" == 16 && -x .fin-tools/pgsql-16.16/bin/pg_ctl ]]; then
  export PATH="$PWD/.fin-tools/pgsql-16.16/bin:$PATH"
else
  export PATH="/opt/homebrew/opt/postgresql@${major}/bin:/usr/local/opt/postgresql@${major}/bin:$PATH"
fi
if ! command -v node >/dev/null || ! node -e 'const [major,minor] = process.versions.node.split(".").map(Number); process.exit(major>22 || (major===22 && minor>=12) ? 0 : 1)' ||
   ! command -v pg_ctl >/dev/null || [[ "$(pg_ctl --version)" != *" ${major}."* ]]; then
  print -u2 "Fin needs Node.js 22.12+ and PostgreSQL $major tools."
  print -u2 'With Homebrew, run this in Terminal, then open Fin again.'
  print -u2 "  brew install node@22 postgresql@$major"
  exit 1
fi
if ! command -v pnpm >/dev/null; then
  print 'Installing pnpm inside this folder…'
  npm install --prefix "$PWD/.fin-tools/pnpm" --ignore-scripts --no-package-lock --no-fund --no-audit pnpm@10.11.0
  rehash
fi
if [[ ! -x apps/web/node_modules/.bin/vite || ! -x apps/api/node_modules/.bin/prisma ]] ||
   ! cmp -s pnpm-lock.yaml node_modules/.pnpm/lock.yaml; then
  print 'Installing the dependencies for this version of Fin.'
  pnpm install --frozen-lockfile
fi
print 'Opening the local workspace. Keep this window open until Fin is ready.'
node scripts/local.mjs --background
print 'Use Stop Fin.command when you finish.'
if [[ "${1:-}" != "--no-browser" ]]; then
  /usr/bin/open "http://127.0.0.1:4387"
fi
