#!/usr/bin/env python3
"""모델 설명(영어 등)을 한국어로 번역해 models.json 에 descKo 로 넣습니다.

무료로 돌리기 위해 허깅페이스의 번역 모델(NLLB-200)을 CPU에서 직접 실행합니다.
한 번 번역한 문장은 translations.json 에 저장해 두고 다시 쓰므로,
첫 실행만 오래 걸리고(수십 분) 이후에는 새 설명만 번역합니다.

필요 패키지: pip install transformers sentencepiece torch
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "site" / "data"
MODEL = "facebook/nllb-200-distilled-600M"
HANGUL = re.compile(r"[가-힣]")
SENT_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])")


def key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def needs_translation(text: str) -> bool:
    if not text:
        return False
    hangul = len(HANGUL.findall(text))
    return hangul < len(text) * 0.2  # 이미 한글 위주면 그대로 사용


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=DATA)
    ap.add_argument("--max-minutes", type=float, default=90, help="이 시간이 지나면 멈추고 남은 건 다음 날 번역")
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--file", default="models.json", help="번역할 데이터 파일")
    ap.add_argument("--key", default="models", help="파일 안의 목록 이름")
    a = ap.parse_args()

    models_path = a.data / a.file
    cache_path = a.data / "translations.json"
    doc = json.loads(models_path.read_text(encoding="utf-8"))
    models = doc[a.key]
    cache: dict[str, str] = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {}

    # 번역할 문장 모으기 (문장 단위가 번역 품질이 좋음)
    todo: dict[str, str] = {}
    for m in models:
        d = m.get("desc") or ""
        if needs_translation(d) and key(d) not in cache:
            for s in SENT_SPLIT.split(d):
                s = s.strip()
                if s and ("s:" + key(s)) not in cache:
                    todo["s:" + key(s)] = s
    print(f"- 번역할 문장: {len(todo)}개 (캐시 {len(cache)}개)", file=sys.stderr)

    if todo:
        from transformers import AutoModelForSeq2SeqLM, AutoTokenizer
        import torch

        torch.set_num_threads(max(1, torch.get_num_threads()))
        tok = AutoTokenizer.from_pretrained(MODEL, src_lang="eng_Latn")
        net = AutoModelForSeq2SeqLM.from_pretrained(MODEL)
        net.eval()
        ko_id = tok.convert_tokens_to_ids("kor_Hang")
        items = sorted(todo.items(), key=lambda kv: len(kv[1]))  # 길이 비슷한 것끼리 묶어 빠르게
        start = time.time()
        done = 0
        for i in range(0, len(items), a.batch):
            if (time.time() - start) / 60 > a.max_minutes:
                print("  시간 제한 도달, 남은 문장은 다음 실행 때 번역", file=sys.stderr)
                break
            chunk = items[i : i + a.batch]
            enc = tok([t for _, t in chunk], return_tensors="pt", padding=True, truncation=True, max_length=256)
            with torch.inference_mode():
                out = net.generate(**enc, forced_bos_token_id=ko_id, num_beams=2, max_new_tokens=300)
            for (k, _), ko in zip(chunk, tok.batch_decode(out, skip_special_tokens=True)):
                cache[k] = ko.strip()
            done += len(chunk)
            if (i // a.batch) % 20 == 0:
                print(f"  {done}/{len(items)} ({time.time() - start:.0f}s)", file=sys.stderr)
        print(f"  번역 완료 {done}개", file=sys.stderr)

    # 설명 단위로 조립
    have = 0
    for m in models:
        d = m.get("desc") or ""
        if not needs_translation(d):
            m["descKo"] = d if d else ""
            continue
        k = key(d)
        if k not in cache:
            parts = [cache.get("s:" + key(s.strip())) for s in SENT_SPLIT.split(d) if s.strip()]
            if parts and all(parts):
                cache[k] = " ".join(parts)
        m["descKo"] = cache.get(k, "")
        have += bool(m["descKo"])

    # 지금 목록에 없는 번역은 정리
    live = set()
    for m in models:
        d = m.get("desc") or ""
        if d:
            live.add(key(d))
            live.update("s:" + key(s.strip()) for s in SENT_SPLIT.split(d) if s.strip())
    cache = {k: v for k, v in cache.items() if k in live}

    models_path.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"완료: 한국어 설명 {have}개", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
