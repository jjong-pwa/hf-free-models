"""라이선스·분야 분류와 README에서 설치 명령을 뽑는 규칙."""
from __future__ import annotations

import re

FREE = {"MIT", "MIT-0", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "BSD-3-Clause-Clear", "BSD-4-Clause", "0BSD",
        "ISC", "Unlicense", "CC0-1.0", "WTFPL", "Zlib", "BSL-1.0", "PostgreSQL", "NCSA", "MulanPSL-2.0", "CC-BY-4.0",
        "Artistic-2.0", "ECL-2.0", "UPL-1.0", "AFL-3.0", "BlueOak-1.0.0"}
SHARE = {"GPL-2.0", "GPL-3.0", "AGPL-3.0", "LGPL-2.1", "LGPL-3.0", "MPL-2.0", "EPL-1.0", "EPL-2.0", "EUPL-1.1",
         "EUPL-1.2", "OSL-3.0", "CC-BY-SA-4.0", "CECILL-2.1", "MS-RL"}


def license_class(spdx: str) -> str:
    """free: 자유롭게 / share: 무료지만 고친 소스 공개 의무 / check: 자체 조건이라 확인 필요"""
    return "free" if spdx in FREE else "share" if spdx in SHARE else "check"


# 위에서부터 먼저 맞는 분야로 정합니다.
RULES = [
    ("learn", r"\bawesome\b|tutorial|\bcourses?\b|roadmap|cookbook|curated|interview.(question|prep)|\bbooks?\b|handbook|cheat-?sheet|"
              r"\blessons\b|(learn|build|engineering)\b[^.]*from scratch|paper(s| list)|learning resources|for beginners|collection of|prompts?\b.*(collection|library)|system-prompts"),
    ("voice", r"text-to-speech|speech-to-text|\btts\b|\bstt\b|\basr\b|speech|voice|whisper|transcri|\bmusic\b|\baudio\b"),
    ("image", r"stable-diffusion|image-generation|text-to-image|text-to-video|video-generation|image generat|video generat|"
              r"diffusion|comfyui|\bvideos?\b|image edit|upscal|deepfake|face.?swap|\b3d\b"),
    ("code", r"claude-code|claude code|coding|code-assistant|\bcodex\b|copilot|cursor|opencode|code review|\bvibe|developer agent|code generat|\bide\b"),
    ("mcp", r"\bmcp\b|mcp-server|model.context.protocol"),
    ("rag", r"\brag\b|retrieval|vector.?(database|search|store)|embedding|knowledge.?(base|graph)|\bmemory\b|semantic.search|\bocr\b|"
            r"document (pars|understand)|pdf|scrap|crawl"),
    ("run", r"inference|llama\.?cpp|\bollama\b|\bvllm\b|local-llm|local llm|\bgguf\b|quantiz|run .*(llms?|models?) locally|serving|on-device|\bgateway\b|\bproxy\b"),
    ("agent", r"agent|autonomous|multi-agent|workflow|automation|orchestrat|assistant"),
    ("chat", r"chat-?bot|chat-?ui|\bchat\b|web-?ui|companion"),
    ("train", r"fine-?tun|training|\btrain\b|rlhf|reinforcement|\blora\b|deep-learning|machine-learning|neural|computer-vision|"
              r"pytorch|tensorflow|detection|segmentation|evaluat|benchmark"),
]
RULES = [(k, re.compile(p, re.I)) for k, p in RULES]


def category(full: str, desc: str, topics: list[str]) -> str:
    name = full.split("/")[1].replace("_", "-")
    main = f"{name} {name.replace('-', ' ')} {desc}"
    for text in (main, " ".join(topics)):  # 이름·설명이 주제 태그보다 정확함
        for k, rx in RULES:
            if rx.search(text):
                return k
    return "etc"


CMD = re.compile(
    r"^(?:sudo )?(?:pip3? install|python3? -m pip install|pipx (?:install|run)|uv (?:tool|pip) install|uv add|uvx |npx |"
    r"npm (?:i|install) |pnpm (?:dlx|add) |bunx |bun (?:add|install) -g|yarn (?:add|dlx) |brew install|docker run|"
    r"docker[ -]compose .*\bup\b|ollama run|cargo install|go install|winget install|claude mcp add|"
    r"/plugin (?:install|marketplace)|claude plugin|curl [^|]*\| ?(?:sudo )?(?:ba|z)?sh|irm [^|]*\| ?iex|git clone )", re.I)
FENCE = re.compile(r"^[ \t]*(```|~~~)[^\n]*\n(.*?)^[ \t]*\1[ \t]*$", re.S | re.M)
KEYS = re.compile(r"(OPENAI|ANTHROPIC|GEMINI|GOOGLE|OPENROUTER|DEEPSEEK|REPLICATE|ELEVENLABS|FAL|MISTRAL|COHERE|AZURE_OPENAI)_(API_)?(KEY|TOKEN)|"
                  r"(openai|anthropic|gemini|claude|openrouter) api.?key", re.I)
LOCAL = re.compile(r"\bollama\b|lm ?studio|llama\.?cpp|\bvllm\b|\bgguf\b|local (models?|llms?)|(runs?|running) (fully |entirely |100% |completely )?(locally|offline|on-device)", re.I)
COLAB = re.compile(r"https://colab\.research\.google\.com/[^\s)\"'<>\]]+")
SPACE = re.compile(r"https://huggingface\.co/spaces/[\w.-]+/[\w.-]+")


# 별을 부풀린 악성·우회 도구가 섞이기 쉬운 주제는 수집하지 않음
BLOCK = re.compile(r"jail-?break|破甲|破限|反检测|\bcrack(ed)?\b|keygen|\bcheats?\b|aimbot|wallhack|stealer|account.?generator", re.I)
CLONE = re.compile(r"git clone (?:-\S+(?: [\w./-]+)? )*(?:https://github\.com/|git@github\.com:)[\w.-]+/[\w.-]+/?(?:\s|$)", re.I)


def license_from_text(text: str) -> str:
    """깃허브가 종류를 알아내지 못한 LICENSE 본문 분류. 애매하면 check."""
    t = re.sub(r"\s+", " ", text)
    if re.search(r"non-?commercial", t, re.I):
        return "nc"
    extra = re.search(r"commons clause|additional (conditions?|terms|restrictions?)|competing|may not|enterprise|proprietary", t, re.I)
    if "Permission is hereby granted, free of charge" in t and len(t) < 1800 and not extra:
        return "free"
    return "check"


def commands(md: str) -> list[str]:
    out: list[str] = []
    for m in FENCE.finditer(md.replace("\r\n", "\n")):
        for line in re.sub(r"\\\n\s*", "", m.group(2)).split("\n"):
            s = re.sub(r"^\s*(?:\$|>|%|PS>)\s+", "", line).strip()
            s = re.sub(r"\s+#\s.*$", "", s)
            if s.lower().startswith("git clone") and not CLONE.match(s):
                continue  # 저장소가 아닌 실행 파일 주소 등
            if CMD.match(s) and 8 < len(s) <= 400 and s not in out:
                out.append(s)
        if len(out) >= 6:
            break
    return out[:6]


def readme_facts(md: str) -> dict:
    links = {}
    if m := COLAB.search(md):
        links["colab"] = m.group(0)
    if m := SPACE.search(md):
        links["space"] = m.group(0)
    return {"cmds": commands(md), "links": links, "key": bool(KEYS.search(md)), "local": bool(LOCAL.search(md))}
