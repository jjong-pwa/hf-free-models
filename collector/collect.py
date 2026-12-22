#!/usr/bin/env python3
"""Hugging Face 무료 모델 일일 수집기.

허깅페이스 공개 API에서 인기·트렌딩·신규 모델을 모아
라이선스와 다운로드 가능 여부를 분류한 뒤 site/data/ 에 저장합니다.

외부 패키지 없이 파이썬 표준 라이브러리만 사용합니다.

사용법:
    python collector/collect.py                # 기본 설정으로 수집
    python collector/collect.py --per-sort 500 # 정렬 기준별 수집 개수 조정
    HF_TOKEN=hf_xxx python collector/collect.py  # (선택) 토큰으로 요청 한도 완화
"""
from __future__ import annotations

import argparse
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
from describe import update_descriptions  # noqa: E402

API = os.environ.get("HF_API_URL", "https://huggingface.co/api/models")
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "site" / "data"

# 정렬 기준별로 모델을 모읍니다. (정렬키, 설명)
SORTS = [
    ("trendingScore", "트렌딩"),
    ("downloads", "다운로드 순"),
    ("likes", "좋아요 순"),
    ("createdAt", "신규"),
]

EXPAND = [
    "author",
    "downloads",
    "likes",
    "pipeline_tag",
    "library_name",
    "tags",
    "gated",
    "private",
    "disabled",
    "createdAt",
    "lastModified",
    "trendingScore",
    "safetensors",
    "gguf",  # API가 거부하면 자동으로 빠짐 (목록 맨 끝에 둘 것)
]

# 라이선스 분류 -------------------------------------------------------------
# commercial : 상업적 이용까지 자유로운 오픈 라이선스
# conditional: 무료지만 조건(사용자 수 제한, 사용 정책 등)이 붙는 라이선스
# noncommercial: 무료이나 비상업적 용도만 허용
PERMISSIVE = {
    "apache-2.0", "mit", "bsd", "bsd-2-clause", "bsd-3-clause", "bsd-3-clause-clear",
    "cc0-1.0", "cc-by-4.0", "cc-by-3.0", "cc-by-2.0", "cc-by-sa-4.0", "cc-by-sa-3.0",
    "unlicense", "isc", "zlib", "artistic-2.0", "ecl-2.0", "afl-3.0", "bsl-1.0",
    "mpl-2.0", "lgpl-3.0", "lgpl-2.1", "lgpl-lr", "gpl-3.0", "gpl-2.0", "gpl", "agpl-3.0",
    "epl-2.0", "epl-1.0", "osl-3.0", "odc-by", "pddl", "odbl", "wtfpl", "postgresql",
    "ncsa", "ofl-1.1", "cdla-permissive-2.0", "cdla-permissive-1.0", "cdla-sharing-1.0",
    "c-uda",
}
CONDITIONAL_PATTERNS = [
    r"^llama\d", r"^gemma", r"openrail", r"^deepseek", r"^bigcode", r"^apple",
    r"^intel-research", r"^h-research", r"^etalab", r"^cc-by-nd",
    r"^qwen", r"^falcon", r"^nvidia", r"^tencent", r"^mistral", r"^other$",
    r"^bigscience",
]
NONCOMMERCIAL_PATTERNS = [r"-nc\b", r"-nc-", r"non-?commercial", r"research"]


def classify_license(lic: str | None) -> str:
    if not lic:
        return "unknown"
    l = lic.lower()
    for p in NONCOMMERCIAL_PATTERNS:
        if re.search(p, l):
            return "noncommercial"
    if l in PERMISSIVE:
        return "commercial"
    for p in CONDITIONAL_PATTERNS:
        if re.search(p, l):
            return "conditional"
    if l == "unknown":
        return "unknown"
    return "conditional"


# HTTP ----------------------------------------------------------------------
def http_get(url: str, token: str | None, retries: int = 4):
    headers = {"User-Agent": "hf-free-models-collector/1.0", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=60) as resp:
                body = resp.read().decode("utf-8")
                return json.loads(body), resp.headers.get("Link", "")
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code in (400, 404):
                raise
            wait = 10 * (attempt + 1) if e.code == 429 else 3 * (attempt + 1)
            print(f"  ! HTTP {e.code}, {wait}s 후 재시도", file=sys.stderr)
            time.sleep(wait)
        except (urllib.error.URLError, TimeoutError) as e:
            last_err = e
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"요청 실패: {url} ({last_err})")


def next_cursor(link_header: str) -> str | None:
    m = re.search(r'<([^>]+)>;\s*rel="next"', link_header or "")
    if not m:
        return None
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(m.group(1)).query)
    return (qs.get("cursor") or [None])[0]


def build_url(sort: str, limit: int, expand: list[str], cursor: str | None = None) -> str:
    params = [("sort", sort), ("direction", "-1"), ("limit", str(limit))]
    params += [("expand[]", e) for e in expand]
    if cursor:
        params.append(("cursor", cursor))
    return f"{API}?{urllib.parse.urlencode(params)}"


def fetch_sorted(sort: str, total: int, token: str | None) -> list[dict]:
    expand = list(EXPAND)
    page_size = min(total, 1000)
    url = build_url(sort, page_size, expand)
    out: list[dict] = []
    while url and len(out) < total:
        try:
            data, link = http_get(url, token)
        except urllib.error.HTTPError as e:
            # 일부 expand 키를 API가 거부하면 하나씩 빼며 재시도
            if e.code == 400 and len(expand) > 6:
                dropped = expand.pop()
                print(f"  ! expand '{dropped}' 제외 후 재시도", file=sys.stderr)
                url = build_url(sort, page_size, expand)
                continue
            raise
        if not isinstance(data, list) or not data:
            break
        out.extend(data)
        cursor = next_cursor(link)
        url = build_url(sort, page_size, expand, cursor) if cursor else None
        time.sleep(0.5)
    return out[:total]


# 변환 ----------------------------------------------------------------------
def tag_value(tags: list[str], prefix: str) -> list[str]:
    return [t.split(":", 1)[1] for t in tags if t.startswith(prefix + ":")]


DTYPE_BYTES = {
    "F64": 8, "I64": 8, "U64": 8, "F32": 4, "I32": 4, "U32": 4, "BF16": 2, "F16": 2,
    "I16": 2, "U16": 2, "F8_E4M3": 1, "F8_E5M2": 1, "F8_E8M0": 1, "I8": 1, "U8": 1,
    "BOOL": 1, "F4": 0.5, "I4": 0.5, "U4": 0.5, "NF4": 0.5,
}
_NAME_PARAMS = re.compile(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*([BbMm])(?![A-Za-z0-9])")
_NAME_ACTIVE = re.compile(r"[-_]A(\d+(?:\.\d+)?)B(?![A-Za-z0-9])")


def param_count(m: dict) -> tuple[int | None, str]:
    """(파라미터 수, 출처) — safetensors > gguf > 모델 이름 순으로 추정."""
    st = m.get("safetensors") or {}
    total = st.get("total")
    if isinstance(total, (int, float)) and total > 0:
        return int(total), "st"
    from_name = None
    name = (m.get("id") or "").split("/")[-1]
    for num, unit in _NAME_PARAMS.findall(name.replace("_", "-")):
        v = float(num) * (1e9 if unit in "Bb" else 1e6)
        if 1e6 <= v <= 5e12:
            from_name = int(v)
            break
    gg = m.get("gguf") or {}
    total = gg.get("total") if isinstance(gg, dict) else None
    # 분할된 GGUF는 첫 조각 값만 오는 경우가 있어 이름의 크기와 크게 다르면 이름을 믿음
    if isinstance(total, (int, float)) and total > 0 and not (from_name and total < from_name * 0.5):
        return int(total), "gguf"
    if from_name:
        return from_name, "name"
    return None, ""


def weight_bytes(m: dict) -> int | None:
    """safetensors 자료형별 파라미터 수로 계산한 원본 가중치 용량(바이트)."""
    params = (m.get("safetensors") or {}).get("parameters") or {}
    if not isinstance(params, dict) or not params:
        return None
    total = 0.0
    for dtype, n in params.items():
        total += DTYPE_BYTES.get(str(dtype).upper(), 2) * (n or 0)
    return int(total) or None


def active_params(m: dict) -> int | None:
    """MoE 모델 이름의 'A3B' 같은 활성 파라미터 표기."""
    hit = _NAME_ACTIVE.search((m.get("id") or "").split("/")[-1])
    return int(float(hit.group(1)) * 1e9) if hit else None


SKIP_TAG_PREFIXES = ("license:", "region:", "arxiv:", "base_model:", "dataset:", "endpoints_compatible", "autotrain_compatible", "text-generation-inference", "deploy:")


def slim(m: dict, today: str, first_seen: dict[str, str]) -> dict:
    tags = m.get("tags") or []
    licenses = tag_value(tags, "license")
    lic = licenses[0] if licenses else None
    langs = [t for t in tags if re.fullmatch(r"[a-z]{2}", t)]
    base = tag_value(tags, "base_model")
    keywords = [t for t in tags if not t.startswith(SKIP_TAG_PREFIXES) and t not in langs][:15]
    mid = m.get("id") or m.get("modelId")
    gated = m.get("gated")
    params, psrc = param_count(m)
    return {
        "id": mid,
        "author": m.get("author") or (mid.split("/")[0] if "/" in mid else ""),
        "task": m.get("pipeline_tag") or "",
        "lib": m.get("library_name") or "",
        "license": lic or "",
        "licClass": classify_license(lic),
        "gated": bool(gated) and gated is not False,
        "dl": int(m.get("downloads") or 0),
        "likes": int(m.get("likes") or 0),
        "trend": int(m.get("trendingScore") or 0),
        "params": params,
        "pSrc": psrc,
        "wbytes": weight_bytes(m),
        "active": active_params(m),
        "created": (m.get("createdAt") or "")[:10],
        "modified": (m.get("lastModified") or "")[:10],
        "langs": langs[:8],
        "base": base[:1][0].split(",")[0] if base else "",
        "tags": keywords,
        "gguf": "gguf" in tags,
        "firstSeen": first_seen.get(mid, today),
    }


def is_free_and_available(m: dict) -> bool:
    if m.get("private") or m.get("disabled"):
        return False
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description="Hugging Face 무료 모델 수집기")
    ap.add_argument("--per-sort", type=int, default=1000, help="정렬 기준별 수집 개수 (기본 1000)")
    ap.add_argument("--no-desc", action="store_true", help="모델 설명(README 요약) 수집 생략")
    ap.add_argument("--out", type=Path, default=DATA_DIR, help="저장 폴더")
    args = ap.parse_args()

    token = os.environ.get("HF_TOKEN") or None
    out_dir: Path = args.out
    out_dir.mkdir(parents=True, exist_ok=True)
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()

    # 처음 발견한 날짜 기록 유지 (신규 모델 표시용)
    seen_path = out_dir / "first_seen.json"
    first_seen: dict[str, str] = {}
    if seen_path.exists():
        first_seen = json.loads(seen_path.read_text(encoding="utf-8"))
    is_first_run = not first_seen

    merged: dict[str, dict] = {}
    sources: dict[str, list[str]] = {}
    for sort, label in SORTS:
        print(f"- {label}({sort}) 수집 중...", file=sys.stderr)
        try:
            items = fetch_sorted(sort, args.per_sort, token)
        except Exception as e:  # 한 정렬이 실패해도 나머지는 계속
            print(f"  ! {sort} 실패: {e}", file=sys.stderr)
            continue
        print(f"  {len(items)}개", file=sys.stderr)
        for m in items:
            if not is_free_and_available(m):
                continue
            mid = m.get("id") or m.get("modelId")
            if not mid:
                continue
            merged.setdefault(mid, m)
            sources.setdefault(mid, []).append(sort)

    if not merged:
        print("수집된 모델이 없습니다. 기존 데이터를 유지합니다.", file=sys.stderr)
        return 1

    models = []
    for mid, m in merged.items():
        row = slim(m, today, first_seen)
        row["src"] = sources[mid]
        models.append(row)
        if mid not in first_seen:
            # 첫 실행 때는 모두 '오늘 발견'이 되지 않도록 생성일을 기준으로 기록
            first_seen[mid] = row["created"] or today if is_first_run else today
            row["firstSeen"] = first_seen[mid]

    models.sort(key=lambda r: (r["trend"], r["dl"]), reverse=True)

    if not args.no_desc:
        try:
            descs = update_descriptions(models, out_dir / "descriptions.json", token)
            for r in models:
                r["desc"] = descs.get(r["id"], "")
        except Exception as e:  # 설명 수집이 실패해도 목록은 저장
            print(f"  ! 설명 수집 실패: {e}", file=sys.stderr)

    new_today = [r["id"] for r in models if r["firstSeen"] == today]
    meta = {
        "updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "date": today,
        "count": len(models),
        "newToday": len(new_today),
        "sorts": [s for s, _ in SORTS],
    }

    (out_dir / "models.json").write_text(
        json.dumps({"meta": meta, "models": models}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    seen_path.write_text(json.dumps(first_seen, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # 날짜별 신규 기록 (최근 90일 보관)
    hist_dir = out_dir / "history"
    hist_dir.mkdir(exist_ok=True)
    (hist_dir / f"{today}.json").write_text(
        json.dumps({"date": today, "new": new_today}, ensure_ascii=False), encoding="utf-8"
    )
    cutoff = (dt.date.fromisoformat(today) - dt.timedelta(days=90)).isoformat()
    for f in hist_dir.glob("*.json"):
        if f.stem < cutoff:
            f.unlink()

    print(f"완료: 모델 {len(models)}개, 오늘 새로 발견 {len(new_today)}개", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
