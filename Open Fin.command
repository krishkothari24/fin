#!/bin/zsh
# Open this checkout on a Mac with dependencies already installed. A fresh
# launch is always offline. The launcher owns the readiness check.
emulate -L zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/opt/node@24/bin:/usr/local/opt/node@22/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v pnpm >/dev/null || [[ ! -d node_modules ]]; then
  print -u2 'Complete the Node and pnpm setup in README.md first.'
  exit 1
fi
pnpm local:start
/usr/bin/open "http://127.0.0.1:4387"
