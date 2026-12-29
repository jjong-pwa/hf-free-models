#!/usr/bin/env python3
"""PC에서 바로 실행: 오늘 데이터가 없으면 수집한 뒤 사이트를 브라우저로 엽니다.

    python run_local.py            # 수집(필요 시) + 사이트 열기
    python run_local.py --collect  # 무조건 새로 수집
    python run_local.py --no-serve # 수집만 (예약 작업용)
"""
import argparse
import datetime as dt
import functools
import http.server
import json
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
DATA = SITE / "data" / "models.json"


def collected_today() -> bool:
    if not DATA.exists():
        return False
    try:
        meta = json.loads(DATA.read_text(encoding="utf-8"))["meta"]
        return meta.get("date") == dt.datetime.now(dt.timezone.utc).date().isoformat()
    except Exception:
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--collect", action="store_true", help="무조건 새로 수집")
    ap.add_argument("--no-serve", action="store_true", help="수집만 하고 종료")
    ap.add_argument("--port", type=int, default=8765)
    a = ap.parse_args()

    if a.collect or not collected_today():
        print("모델 정보를 수집합니다 (1~3분 소요)...")
        subprocess.run([sys.executable, str(ROOT / "collector" / "collect.py")], check=False)
        print("깃허브 AI 프로젝트를 수집합니다 (5~10분 소요)...")
        subprocess.run([sys.executable, str(ROOT / "collector_github" / "collect.py")], check=False)
    if a.no_serve:
        return

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(SITE))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), handler)
    url = f"http://127.0.0.1:{a.port}/"
    print(f"사이트: {url}  (종료: Ctrl+C)")
    threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
