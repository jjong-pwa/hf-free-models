#!/usr/bin/env python3
"""프로젝트마다 쉬운 한국어 설명(descKo)과 사용 예시(ex)를 만들어 repos.json 에 넣습니다.

무료로 돌리기 위해 llama.cpp 서버(llama-server)에 띄운 공개 모델을 씁니다.
한 번 만든 설명은 explain.json 에 저장하고, 원문 설명이 바뀐 것과 새 프로젝트만 다시 만듭니다.

    llama-server -hf unsloth/gemma-4-E4B-it-GGUF:Q4_K_M --port 8080 --parallel 4 &
    python collector_github/explain.py --max-minutes 60
    python collector_github/explain.py --apply-only     # 저장된 설명만 넣기
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import hashlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "collector")]
from collect import fetch_readme, read, write  # noqa: E402
from describe import extract_summary  # noqa: E402

DATA = HERE.parent / "site" / "github" / "data"
HANGUL = re.compile(r"[가-힣]")
FOREIGN = re.compile(r"[\u0400-\u04ff\u0600-\u06ff\u0900-\u0dff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff]")  # 섞이면 안 되는 문자
SYSTEM = """당신은 개발을 잘 모르는 한국인에게 깃허브 프로젝트를 소개하는 편집자입니다. 주어진 정보만 보고 JSON으로 답하세요.
- ko: 이 프로젝트가 무엇을 해 주는지 쉬운 한국어 존댓말(~합니다) 1~2문장, 120자 안팎. 직역하지 말고 자연스럽게 풀어 쓰세요. 광고 문구, 링크, 이모지는 빼세요.
- ex: 이 프로젝트로 할 수 있는 구체적인 일 하나를 상황이 그려지게 한 문장, 80자 안팎. "예를 들어"로 시작하지 말고 "~할 때 씁니다." 또는 "~할 수 있습니다."로 끝내세요.
- 제품·회사·모델 이름은 원래 표기(Claude Code, Ollama 등)를 그대로 두세요. 그 밖의 말은 모두 한국어로 쓰고 한자·일본어는 쓰지 마세요.
- 정보에 없는 기능, 숫자, 지원 환경은 지어내지 마세요. 정보가 부족하면 아는 만큼만 짧게 쓰세요.

예시 입력: 이름: whisper / 설명: Robust Speech Recognition via Large-Scale Weak Supervision
예시 출력: {"ko": "사람이 말하는 소리를 글자로 바꿔 주는 음성 인식 도구입니다. 여러 언어를 알아듣고 영어로 번역할 수도 있습니다.", "ex": "회의 녹음 파일을 넣어 회의록 초안을 만들 때 씁니다."}"""
SCHEMA = {"type": "object", "properties": {"ko": {"type": "string"}, "ex": {"type": "string"}}, "required": ["ko", "ex"]}


def key(r: dict) -> str:
    return hashlib.sha1(r["desc"].encode()).hexdigest()[:10]


def good(o) -> bool:
    """한국어로 제대로 나온 결과만 받음"""
    if not isinstance(o, dict):
        return False
    ko, ex = o.get("ko"), o.get("ex")
    if not (isinstance(ko, str) and isinstance(ex, str)) or not (15 <= len(ko) <= 330 and 8 <= len(ex) <= 220) or ko == ex:
        return False
    for t in (ko, ex):
        letters = len(re.findall(r"[^\W\d_]", t))
        if FOREIGN.search(t) or "http" in t or len(HANGUL.findall(t)) < letters * 0.45 or not re.search(r"다[.!]?$", t.strip()):
            return False
    return True


def ask(url: str, r: dict, readme: str) -> dict | None:
    info = f"이름: {r['id'].split('/')[1]}\n설명: {r['desc'] or '없음'}\n주제: {', '.join(r['topics']) or '없음'}\n소개글: {readme or '없음'}"
    for temp in (0.2, 0.7):
        body = {"messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": info}],
                "temperature": temp, "max_tokens": 320, "chat_template_kwargs": {"enable_thinking": False},
                "response_format": {"type": "json_schema", "json_schema": {"name": "intro", "strict": True, "schema": SCHEMA}}}
        req = urllib.request.Request(url + "/v1/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=400) as res:
                o = json.loads(json.load(res)["choices"][0]["message"]["content"])
        except (ValueError, KeyError, IndexError, TypeError):
            continue
        if good(o):
            return {"ko": re.sub(r"^이 프로젝트는\s+", "", o["ko"].strip()), "ex": o["ex"].strip()}
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=DATA)
    ap.add_argument("--url", default="http://127.0.0.1:8080")
    ap.add_argument("--max-minutes", type=float, default=60, help="이 시간이 지나면 멈추고 남은 건 다음 날 이어서")
    ap.add_argument("--parallel", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--shard", default="0/1", help="나눠 돌릴 때 순번/전체")
    ap.add_argument("--out", type=Path, help="새로 만든 것만 이 파일에 저장 (나눠 돌릴 때)")
    ap.add_argument("--merge", type=Path, nargs="*", default=[], help="나눠 만든 파일 합치기")
    ap.add_argument("--apply-only", action="store_true")
    a = ap.parse_args()

    doc = read(a.data / "repos.json", None)
    repos = doc["repos"]
    cache = read(a.data / "explain.json", {})
    for p in a.merge:
        cache.update(read(p, {}))

    fresh = {}
    if not a.apply_only:
        i, n = map(int, a.shard.split("/"))
        todo = [r for r in repos if cache.get(r["id"], {}).get("h") != key(r)][i::n]
        todo = todo[: a.limit or None]
        print(f"- 설명 만들기: {len(todo)}개", file=sys.stderr, flush=True)
        end, failed = time.time() + a.max_minutes * 60, 0

        def work(r):
            if time.time() > end:
                return r, None, True
            md = fetch_readme(r["id"], "HEAD") or ""
            try:
                return r, ask(a.url, r, extract_summary(md)), False
            except OSError as e:
                print("  !", r["id"], e, file=sys.stderr, flush=True)
                return r, None, False

        t0 = time.time()
        with cf.ThreadPoolExecutor(a.parallel) as ex:
            for r, o, skipped in ex.map(work, todo):
                if o:
                    fresh[r["id"]] = {"h": key(r), **o}
                    if len(fresh) % 50 == 0:
                        print(f"  {len(fresh)}/{len(todo)} ({time.time() - t0:.0f}초)", file=sys.stderr, flush=True)
                elif not skipped:
                    failed += 1
        print(f"  새 설명 {len(fresh)}개, 실패 {failed}개, {time.time() - t0:.0f}초", file=sys.stderr, flush=True)
        if a.out:
            write(a.out, fresh)
            return 0
        cache.update(fresh)

    live = {r["id"] for r in repos}
    cache = {k: v for k, v in cache.items() if k in live}
    for r in repos:  # 원문이 바뀌었어도 새 설명이 나올 때까지는 이전 설명을 보여 줌
        c = cache.get(r["id"])
        r["descKo"], r["ex"] = (c["ko"], c["ex"]) if c else ("", "")
    write(a.data / "repos.json", doc)
    write(a.data / "explain.json", cache)
    print(f"완료: 한국어 설명 {len(cache)}/{len(repos)}개", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
