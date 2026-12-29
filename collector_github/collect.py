#!/usr/bin/env python3
"""깃허브의 무료 AI 프로젝트를 모아 site/github/data/repos.json 으로 저장합니다. (표준 라이브러리만 사용)

    python collector_github/collect.py            # 전체 수집 (5~10분)
    python collector_github/collect.py --quick    # 주제 몇 개만 빠르게

GITHUB_TOKEN 환경 변수가 있으면 검색 한도가 분당 10회에서 30회로 늘어납니다.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from classify import BLOCK, category, license_class, license_from_text, readme_facts  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TOKEN = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
UA = "free-ai-projects-collector/1.0"

TOPICS = [
    "llm", "ai", "ai-agents", "ai-agent", "agents", "generative-ai", "large-language-models", "rag",
    "mcp", "mcp-server", "claude-code", "chatgpt", "ollama", "local-llm", "llm-inference",
    "stable-diffusion", "image-generation", "video-generation", "text-to-speech", "speech-recognition",
    "ocr", "machine-learning", "deep-learning", "computer-vision", "fine-tuning",
]
# 주제 태그를 달지 않은 새 프로젝트를 찾기 위한 검색어
WORDS = ["llm", "\"ai agent\"", "agent", "claude", "codex", "gpt", "mcp", "rag", "\"text to speech\"", "diffusion"]


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def search(q: str, sort: str, page: int) -> list[dict]:
    url = "https://api.github.com/search/repositories?" + urllib.parse.urlencode(
        {"q": q, "sort": sort, "order": "desc", "per_page": 100, "page": page})
    headers = {"User-Agent": UA, "Accept": "application/vnd.github+json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=40) as r:
                left = int(r.headers.get("x-ratelimit-remaining", "1"))
                reset = int(r.headers.get("x-ratelimit-reset", "0"))
                items = json.load(r)["items"]
            if left <= 0:
                time.sleep(max(1, min(65, reset - time.time() + 1)))
            return items
        except urllib.error.HTTPError as e:
            if e.code in (403, 429):
                wait = e.headers.get("retry-after")
                reset = int(e.headers.get("x-ratelimit-reset") or 0)
                time.sleep(int(wait) if wait else max(5, min(65, reset - time.time() + 1)))
            elif e.code >= 500:
                time.sleep(3 * (attempt + 1))
            else:
                raise
        except (urllib.error.URLError, TimeoutError):
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"검색 실패: {q}")


def fetch_readme(full: str, branch: str) -> str | None:
    """README 본문. 없으면 "", 일시 오류면 None."""
    for name in ("README.md", "readme.md", "README.rst", "Readme.md", "README.MD"):
        url = "https://raw.githubusercontent.com/%s/%s/%s" % (full, urllib.parse.quote(branch), name)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=25) as r:
                return r.read(400_000).decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code != 404:
                return None
        except Exception:
            return None
    return ""


def fetch_license(full: str, branch: str) -> str:
    for name in ("LICENSE", "LICENSE.md", "LICENSE.txt"):
        url = "https://raw.githubusercontent.com/%s/%s/%s" % (full, urllib.parse.quote(branch), name)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=25) as r:
                return r.read(100_000).decode("utf-8", "replace")
        except Exception:
            continue
    return ""


def examine(r: dict) -> dict | None:
    md = fetch_readme(r["full_name"], r["default_branch"])
    if md is None:
        return None
    facts = readme_facts(md)
    if license_class(r["license"].get("spdx_id") or "") == "check":
        facts["lic"] = license_from_text(fetch_license(r["full_name"], r["default_branch"]))
    return facts


def read(p: Path, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def write(p: Path, obj):
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(p)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=ROOT / "site" / "github" / "data")
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--pages", type=int, default=2, help="검색마다 가져올 쪽수 (1쪽 = 100개)")
    a = ap.parse_args()
    a.data.mkdir(parents=True, exist_ok=True)

    now = dt.datetime.now(dt.timezone.utc)
    today = (now + dt.timedelta(hours=9)).date()  # 한국 날짜
    ago = lambda d: (today - dt.timedelta(days=d)).isoformat()

    qs = []
    for t in TOPICS[:3] if a.quick else TOPICS:
        qs.append((f"topic:{t} stars:>=1000 pushed:>={ago(90)}", a.pages))
        qs.append((f"topic:{t} stars:>=50 created:>={ago(45)}", 1))
    for w in WORDS[:2] if a.quick else WORDS:
        qs.append((f"{w} in:name,description stars:>=100 created:>={ago(45)}", 1))
        qs.append((f"{w} in:name,description stars:>=20 created:>={ago(8)}", 1))

    found: dict[str, dict] = {}
    failed = 0
    for i, (q, pages) in enumerate(qs, 1):
        try:
            for p in range(1, pages + 1):
                items = search(q, "stars", p)
                for r in items:
                    found[r["full_name"]] = r
                if len(items) < 100:
                    break
        except Exception as e:  # 검색 하나가 실패해도 나머지는 계속
            failed += 1
            log("  !", q, e)
        if i % 10 == 0:
            log(f"- 검색 {i}/{len(qs)} · {len(found)}개")
    if failed > len(qs) / 3:
        log("검색이 많이 실패해서 기존 데이터를 그대로 둡니다.")
        return 1

    # 무료로 쓸 수 있는 것만: 라이선스가 없는 저장소는 법적으로 사용 허락이 없으므로 제외
    keep = {k: r for k, r in found.items()
            if r.get("license") and not r["archived"] and not r["fork"] and not r.get("disabled")
            and not BLOCK.search(f"{k} {r['description'] or ''}")}
    log(f"- 후보 {len(found)}개 중 라이선스가 있는 {len(keep)}개")

    first_seen = read(a.data / "first_seen.json", {})
    stars = read(a.data / "stars.json", {})
    cache = read(a.data / "readme.json", {})

    # README는 저장소가 바뀌었고 마지막으로 읽은 지 5일이 지났을 때만 다시 읽음
    def stale(k):
        c = cache.get(k)
        return not c or (c["p"] != keep[k]["pushed_at"] and c["d"] < ago(5))

    todo = [k for k in keep if stale(k)]
    log(f"- README 읽기 {len(todo)}개")
    with cf.ThreadPoolExecutor(24) as ex:
        for k, facts in zip(todo, ex.map(lambda k: examine(keep[k]), todo)):
            if facts is not None:
                cache[k] = {"p": keep[k]["pushed_at"], "d": today.isoformat(), **facts}

    out = []
    for k, r in keep.items():
        c = cache.get(k, {})
        first_seen.setdefault(k, today.isoformat())
        n = r["stargazers_count"]
        hist = [h for h in stars.get(k, []) if h[0] != today.isoformat() and h[0] >= ago(8)]
        age = max(1, (today - dt.date.fromisoformat(r["created_at"][:10])).days)
        if hist:  # 실제로 늘어난 별
            days = max(1, (today - dt.date.fromisoformat(hist[0][0])).days)
            gain, real = (n - hist[0][1]) / days, True
        else:     # 기록이 없으면 생긴 뒤 평균
            gain, real = n / age, False
        stars[k] = hist + [[today.isoformat(), n]]
        lic = (r["license"] or {}).get("spdx_id") or "NOASSERTION"
        desc = re.sub(r"\s+", " ", re.sub(r":[a-z0-9_+-]+:", "", r["description"] or "")).strip()[:350]
        home = r["homepage"] or ""
        out.append({
            "id": k, "desc": desc, "cat": category(k, desc, r["topics"]), "lang": r["language"] or "",
            "lic": lic, "licClass": c.get("lic") or license_class(lic), "stars": n, "gain": round(gain, 1), "real": real,
            "created": r["created_at"][:10], "pushed": r["pushed_at"][:10], "firstSeen": first_seen[k],
            "topics": r["topics"][:8], "home": home if home.startswith(("https://", "http://")) else "",
            "cmds": c.get("cmds", []), "links": c.get("links", {}), "read": k in cache,
            "key": bool(c.get("key")), "local": bool(c.get("local")),
        })
    out.sort(key=lambda x: -x["gain"])

    live = set(keep)
    baseline = min(first_seen.values(), default=today.isoformat())
    new = [x["id"] for x in out if x["firstSeen"] == today.isoformat() and baseline != today.isoformat()]
    write(a.data / "repos.json", {"meta": {
        "updated": now.isoformat(timespec="seconds"), "date": today.isoformat(), "baseline": baseline,
        "newToday": len(new), "scanned": len(found)}, "repos": out})
    write(a.data / "first_seen.json", first_seen)
    write(a.data / "stars.json", {k: v for k, v in stars.items() if k in live or v[-1][0] >= ago(8)})
    write(a.data / "readme.json", {k: v for k, v in cache.items() if k in live})
    log(f"완료: {len(out)}개 (오늘 새로 {len(new)}개)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
