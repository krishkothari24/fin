#!/bin/sh
# Portable CLI for Apple silicon Macs. Does not install a system service.
set -eu
cd "$(dirname "$0")/.."
umask 077
if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  echo "This installation is for Apple silicon Macs. Use your own local Ollama runtime on other platforms." >&2
  exit 1
fi
if [ -S .fin-local/launcher.sock ] && curl --silent --fail --max-time 2 http://127.0.0.1:4387/api/health/ready >/dev/null; then
  echo "Stop Fin first with pnpm local:stop." >&2
  exit 1
fi
mkdir -p .fin-local/ollama
cd .fin-local/ollama
curl --fail --location --retry 3 --proto '=https' -o ollama.tgz https://github.com/ollama/ollama/releases/download/v0.40.22/ollama-darwin.tgz
echo '52d17a0e4611b998c30aab437361a93503e0a9d0c9dc89e8f7eec21794aaa042  ollama.tgz' | shasum -a 256 -c -
tar -xzf ollama.tgz
rm ollama.tgz
export HOME="$PWD" OLLAMA_HOST=127.0.0.1:11731 OLLAMA_NO_CLOUD=1 OLLAMA_KV_CACHE_DISK_SIZE=0 OLLAMA_KV_CACHE_POLICY=lean OLLAMA_MODELS="$PWD/models"
./ollama serve >serve.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
sleep 2
kill -0 "$pid"
model=qwen3:4b-instruct
if [ "$(sysctl -n hw.memsize)" -ge 23622320128 ]; then model=qwen3.5:9b; fi
./ollama pull "$model"
echo "Installed $model. Start Fin with pnpm local:start."
