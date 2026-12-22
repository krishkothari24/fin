#!/bin/zsh
emulate -L zsh
set -eu
umask 077
cd -- "${0:A:h}"
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/node@22/bin:/usr/local/opt/node@24/bin:/usr/local/opt/node@22/bin:$PATH:/opt/homebrew/bin:/usr/local/bin"
unset NODE_OPTIONS NODE_DEBUG NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED SSLKEYLOGFILE
node scripts/local.mjs --stop
