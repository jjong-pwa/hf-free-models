#!/usr/bin/env bash
# llama.cpp 를 내려받아 설명 생성용 모델 서버를 띄웁니다. (리눅스 x64, GH_TOKEN 필요)
set -euo pipefail
MODEL="${1:-unsloth/gemma-4-E4B-it-GGUF:Q4_K_M}"
DIR="$(mktemp -d)"
# 최신 배포는 파일이 아직 올라오는 중일 수 있어 최근 배포를 차례로 확인
URL="$(gh api 'repos/ggml-org/llama.cpp/releases?per_page=20' \
  --jq '[.[].assets[] | select(.name | test("bin-ubuntu-x64\\.(tar\\.gz|zip)$")) | .browser_download_url][0] // empty')"
if [ -z "$URL" ]; then
  echo "llama.cpp 리눅스 파일을 찾지 못했습니다. 최근 배포의 파일:"
  gh api 'repos/ggml-org/llama.cpp/releases?per_page=3' --jq '.[] | .tag_name, (.assets[].name | "  " + .)'
  exit 1
fi
echo "$URL"
curl -fsSL "$URL" -o "$DIR/pkg"
case "$URL" in *.zip) unzip -q "$DIR/pkg" -d "$DIR" ;; *) tar xzf "$DIR/pkg" -C "$DIR" ;; esac
BIN="$(find "$DIR" -name llama-server -type f | head -1)"
nohup "$BIN" -hf "$MODEL" --no-mmproj --port 8080 --parallel 4 -c 8192 --reasoning-budget 0 > /tmp/llama-server.log 2>&1 &
for _ in $(seq 180); do
  curl -sf http://127.0.0.1:8080/health > /dev/null && { echo "모델 준비 완료"; exit 0; }
  kill -0 $! 2>/dev/null || break
  sleep 5
done
tail -30 /tmp/llama-server.log
exit 1
