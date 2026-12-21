#!/bin/sh
# Optional, private build of the upstream PostgreSQL tools for loopback use.
# No package manager, system service, global PATH edit or existing data change.
set -eu
cd "$(dirname "$0")/.."
umask 077
version=16.16
sha=9d5cd8633043b75740d5d59749c6b7365e6aeb53c47098b1a5e80bb18f87881a
prefix="$PWD/.fin-tools/pgsql-$version"
if [ -d "$prefix" ]; then
  "$prefix/bin/pg_ctl" --version
  exit 0
fi
if [ "$(id -u)" = 0 ]; then
  echo "Run as a regular user." >&2
  exit 1
fi
for binary in make cc curl tar shasum; do
  command -v "$binary" >/dev/null || { echo "Missing build tool $binary." >&2; exit 1; }
done
mkdir -p .fin-tools
build=$(mktemp -d "$PWD/.fin-tools/build.XXXXXXXX")
trap 'rm -rf "$build"' EXIT
cd "$build"
archive="postgresql-$version.tar.bz2"
curl --fail --silent --show-error --location --retry 3 --proto '=https' -o "$archive" "https://ftp.postgresql.org/pub/source/v$version/$archive"
printf "%s  %s\n" "$sha" "$archive" | shasum -a 256 -c -
tar -xjf "$archive"
cd "postgresql-$version"
# The private listener and clients use SCRAM on loopback with the C locale.
./configure --quiet --prefix="$prefix" --without-readline --without-icu
make --silent -j4
make --silent DESTDIR="$build/staged" install
mv "$build/staged$prefix" "$prefix"
"$prefix/bin/pg_ctl" --version
echo "Private PostgreSQL tools ready. Existing database directories are unchanged."
