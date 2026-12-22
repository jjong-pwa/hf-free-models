"""모델 카드(README)에서 간략한 설명을 뽑아 캐시합니다.

모델이 수정되지 않았다면 이전에 받아 둔 설명을 그대로 써서
매일 바뀐 모델의 README만 새로 받습니다.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

RAW = os.environ.get("HF_RAW_URL", "https://huggingface.co")
MAX_LEN = 320

_FRONT = re.compile(r"\A---\s*\n.*?\n---\s*\n", re.S)
_CODE = re.compile(r"```.*?```|~~~.*?~~~", re.S)
_COMMENT = re.compile(r"<!--.*?-->", re.S)
_IMG = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_REFLINK = re.compile(r"\[([^\]]*)\]\[[^\]]*\]")
_TAG = re.compile(r"<[^>]+>")
_URL = re.compile(r"https?://\S+")
_SKIP_LINE = re.compile(r"^\s*(#|\||>|!\[|\[!\[|-{3,}|={3,}|\*{3,}|<)")
_SKIP_START = re.compile(
    r"^(this model card|model card|<!--|\[|table of contents|license:|citation|---)", re.I
)

_BOILER = re.compile(r"base template for new models|More Information Needed|automatically generated|has been pushed to the Hub", re.I)


def _clean_inline(s: str) -> str:
    s = _IMG.sub("", s)
    s = _LINK.sub(r"\1", s)
    s = _REFLINK.sub(r"\1", s)
    s = _TAG.sub("", s)
    s = _URL.sub("", s)
    s = re.sub(r"[*_`]{1,3}", "", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip(" -•:")


def extract_summary(md: str) -> str:
    md = md.replace("\r\n", "\n")
    md = _FRONT.sub("", md)
    md = _COMMENT.sub("", md)
    md = _CODE.sub("\n", md)
    # HTML 블록(<div>...</div>, <p align=center> 등) 줄 단위 제거
    paras, cur = [], []
    for line in md.split("\n"):
        if not line.strip():
            if cur:
                paras.append(" ".join(cur)); cur = []
            continue
        if _SKIP_LINE.match(line):
            if cur:
                paras.append(" ".join(cur)); cur = []
            continue
        # 목록 항목은 문단으로 이어 붙임
        cur.append(re.sub(r"^\s*([-*+]|\d+\.)\s+", "", line))
    if cur:
        paras.append(" ".join(cur))

    out = ""
    for p in paras:
        t = _clean_inline(p)
        letters = len(re.findall(r"[A-Za-z가-힣\u4e00-\u9fff\u3040-\u30ff]", t))
        if letters < 40 or _SKIP_START.match(t) or _BOILER.search(t):
            continue
        out = (out + " " + t).strip() if out else t
        if len(out) >= 160:
            break
    if len(out) > MAX_LEN:
        cut = out[:MAX_LEN]
        m = re.search(r"^(.*[.!?。])\s", cut)
        out = m.group(1) if m and len(m.group(1)) > 120 else cut.rstrip() + "…"
    return out


def _fetch_readme(mid: str, token: str | None) -> str | None:
    url = f"{RAW}/{urllib.parse.quote(mid)}/raw/main/README.md"
    headers = {"User-Agent": "hf-free-models-collector/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
            return r.read(200_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            return ""  # README 없음/접근 불가: 빈 설명으로 캐시
        return None  # 일시 오류: 다음에 다시 시도
    except Exception:
        return None


def update_descriptions(models: list[dict], cache_path: Path, token: str | None, workers: int = 8, limit: int = 5000) -> dict[str, str]:
    cache: dict[str, dict] = {}
    if cache_path.exists():
        cache = json.loads(cache_path.read_text(encoding="utf-8"))

    todo = [m for m in models if cache.get(m["id"], {}).get("m") != m["modified"]][:limit]
    print(f"- 모델 설명 갱신: {len(todo)}개 (캐시 {len(models) - len(todo)}개)", file=sys.stderr)

    def work(m):
        md = _fetch_readme(m["id"], token)
        return m, (None if md is None else extract_summary(md))

    done = 0
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        for m, summary in ex.map(work, todo):
            if summary is not None:
                cache[m["id"]] = {"m": m["modified"], "d": summary}
                done += 1
    print(f"  {done}개 완료", file=sys.stderr)

    keep = {m["id"] for m in models}
    cache = {k: v for k, v in cache.items() if k in keep}
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return {k: v["d"] for k, v in cache.items()}
