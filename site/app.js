// 무료 AI 모델 탐색기 — 정적 사이트 (data/models.json을 읽어 검색·필터)
const HF = "https://huggingface.co";
const PAGE = 60;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const TASK_KO = {
  "text-generation": "텍스트 생성", "image-text-to-text": "이미지+텍스트→텍스트", "text-to-image": "텍스트→이미지",
  "automatic-speech-recognition": "음성 인식", "text-to-speech": "음성 합성", "feature-extraction": "임베딩",
  "sentence-similarity": "문장 유사도", "text-classification": "텍스트 분류", "token-classification": "토큰 분류",
  "translation": "번역", "summarization": "요약", "image-classification": "이미지 분류", "object-detection": "객체 탐지",
  "image-to-image": "이미지→이미지", "image-to-video": "이미지→영상", "text-to-video": "텍스트→영상",
  "image-segmentation": "이미지 분할", "zero-shot-classification": "제로샷 분류", "fill-mask": "빈칸 채우기",
  "question-answering": "질의응답", "text-to-audio": "텍스트→오디오", "audio-classification": "오디오 분류",
  "depth-estimation": "깊이 추정", "image-to-text": "이미지→텍스트", "any-to-any": "멀티모달",
  "zero-shot-image-classification": "제로샷 이미지 분류", "reinforcement-learning": "강화학습",
  "video-text-to-text": "영상+텍스트→텍스트", "text-ranking": "재순위(리랭커)", "image-feature-extraction": "이미지 임베딩",
};
const LIC_KO = { commercial: "상업적 이용 가능", conditional: "무료·조건부", noncommercial: "비상업적만", unknown: "라이선스 표기 없음" };

const LLM_TASKS = new Set(["text-generation", "image-text-to-text", "any-to-any", "video-text-to-text"]);
let ALL = [], META = {}, view = [], shown = 0;
const favs = new Set(JSON.parse(localStorage.getItem("favs") || "[]"));
const saveFavs = () => localStorage.setItem("favs", JSON.stringify([...favs]));

const fmtNum = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n);
const fmtParams = (p) => !p ? "" : p >= 1e9 ? (p / 1e9).toFixed(p >= 1e10 ? 0 : 1) + "B" : (p / 1e6).toFixed(0) + "M";
const fmtBytes = (b) => !b ? "" : b >= 1e9 ? (b / 1e9).toFixed(2) + " GB" : b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : (b / 1e3).toFixed(0) + " KB";
const daysAgo = (d) => d ? (Date.now() - new Date(d + "T00:00:00Z").getTime()) / 864e5 : 1e9;

async function load() {
  try {
    const r = await fetch("data/models.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    ALL = j.models; META = j.meta;
    const t = new Date(META.updated);
    $("#meta").innerHTML = `마지막 수집: ${esc(t.toLocaleString("ko-KR"))}<br>모델 ${ALL.length.toLocaleString()}개 · 오늘 새로 발견 ${META.newToday}개`;
  } catch (e) {
    $("#meta").textContent = "데이터가 없습니다. 먼저 수집기를 실행하세요 (python collector/collect.py).";
    return;
  }
  fillSelect("#task", countBy("task"), (k) => TASK_KO[k] ? `${TASK_KO[k]} (${k})` : k);
  fillSelect("#lib", countBy("lib"), (k) => k);
  readHash();
  apply();
}

function countBy(key) {
  const c = {};
  for (const m of ALL) if (m[key]) c[m[key]] = (c[m[key]] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
}
function fillSelect(sel, entries, label) {
  const el = $(sel);
  for (const [k, n] of entries) {
    const o = document.createElement("option");
    o.value = k; o.textContent = `${label(k)} · ${n}`;
    el.appendChild(o);
  }
}

const F = () => ({
  q: $("#q").value.trim().toLowerCase(), task: $("#task").value, lic: $("#lic").value, lib: $("#lib").value,
  size: $("#size").value, vram: $("#vram").value, sort: $("#sort").value, ungated: $("#ungated").checked, newOnly: $("#newOnly").checked,
  gguf: $("#ggufOnly").checked, vllm: $("#vllmOnly").checked, fav: $("#favOnly").checked,
});

function apply() {
  const f = F();
  const terms = f.q.split(/\s+/).filter(Boolean);
  const [lo, hi] = f.size ? f.size.split("-").map((x) => (x === "" ? Infinity : Number(x) * 1e9)) : [0, Infinity];
  view = ALL.filter((m) => {
    if (f.task === "@llm" ? !LLM_TASKS.has(m.task) : f.task && m.task !== f.task) return false;
    if (f.lic && m.licClass !== f.lic) return false;
    if (f.lib && m.lib !== f.lib) return false;
    if (f.ungated && m.gated) return false;
    if (f.gguf && !m.gguf) return false;
    if (f.vllm && !vllmInfo(m)) return false;
    if (f.fav && !favs.has(m.id)) return false;
    if (f.newOnly && !(daysAgo(m.created) <= 7 || daysAgo(m.firstSeen) <= 1)) return false;
    if (f.vram) { const h = hwInfo(m); if (!h || h.min > Number(f.vram)) return false; }
    if (f.size && !(m.params && m.params > lo && m.params <= hi)) return false;
    if (terms.length) {
      const hay = (m.id + " " + (m.desc || "") + " " + (m.descKo || "") + " " + m.task + " " + (TASK_KO[m.task] || "") + " " + m.lib + " " + m.license + " " + m.base + " " + m.tags.join(" ") + " " + m.langs.join(" ")).toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  const key = f.sort;
  view.sort((a, b) => (key === "created" || key === "firstSeen") ? (b[key] || "").localeCompare(a[key] || "") || b.trend - a.trend : b[key] - a[key]);
  shown = 0;
  $("#list").innerHTML = "";
  $("#count").textContent = `${view.length.toLocaleString()}개 모델`;
  more();
  writeHash();
}

function more() {
  const frag = document.createDocumentFragment();
  for (const m of view.slice(shown, shown + PAGE)) frag.appendChild(card(m));
  $("#list").appendChild(frag);
  shown += PAGE;
  $("#more").style.display = shown < view.length ? "" : "none";
}

function badges(m) {
  const b = [];
  if (daysAgo(m.created) <= 7) b.push(`<span class="b new">NEW</span>`);
  if (m.task) b.push(`<span class="b">${esc(TASK_KO[m.task] || m.task)}</span>`);
  if (m.params) b.push(`<span class="b">${fmtParams(m.params)}</span>`);
  b.push(`<span class="b ${m.licClass}" title="${esc(m.license)}">${esc(LIC_KO[m.licClass])}</span>`);
  const h = hwInfo(m);
  if (h) b.push(`<span class="b hwb" title="최소 GPU 메모리 추정${h.min === h.quant && isLLM(m) ? " (4비트 양자화 기준)" : ""}">💻 GPU ${h.min}GB+</span>`);
  if (m.gated) b.push(`<span class="b gated">승인 필요</span>`);
  if (m.gguf) b.push(`<span class="b">GGUF·Ollama</span>`);
  if (vllmInfo(m)) b.push(`<span class="b vllm">vLLM</span>`);
  return b.join("");
}


// ---- 권장 하드웨어 추정 -------------------------------------------------
// 가중치 용량 × 1.2 (+1GB 실행 여유)로 GPU 메모리를 추정합니다. 짧은 문맥 기준이며
// 긴 문맥·큰 배치·이미지 해상도에 따라 더 필요할 수 있습니다.
const GPU_TIERS = [
  [4, "GPU 4GB급 (GTX 1650 등) · CPU로도 실행 가능"],
  [8, "RTX 4060 / RTX 5060 (8GB)"],
  [12, "RTX 3060 12GB / RTX 5070 (12GB)"],
  [16, "RTX 4060 Ti 16GB / RTX 5070 Ti · 5080 (16GB)"],
  [24, "RTX 3090 / RTX 4090 (24GB)"],
  [32, "RTX 5090 (32GB)"],
  [48, "RTX 6000 Ada (48GB) 또는 24GB GPU 2장"],
  [80, "A100 / H100 (80GB)"],
  [96, "RTX PRO 6000 (96GB)"],
];
const ceilNice = (gb) => gb <= 1 ? 1 : gb <= 10 ? Math.ceil(gb) : Math.ceil(gb / 2) * 2;
const gpuFor = (gb) => {
  for (const [cap, name] of GPU_TIERS) if (gb <= cap) return name;
  const n = Math.ceil(gb / 80);
  return `H100 80GB × ${n}장 이상 (데이터센터급)`;
};
const isLLM = (m) => LLM_TASKS.has(m.task) || m.gguf;

function hwInfo(m) {
  if (!m.params) return null;
  const orig = (m.wbytes || m.params * 2) / 1e9;          // 원본(BF16 등) 가중치 GB
  const q4 = (m.params * 0.57) / 1e9;                       // 4비트 양자화(Q4_K_M급)
  const need = (w) => ceilNice(w * 1.2 + 1);
  const full = need(orig), quant = need(q4);
  const min = m.gguf || (isLLM(m) && m.params > 3e9) ? quant : full; // 카드에 표시할 최소 GPU 메모리
  return {
    orig, q4, full, quant, min,
    ram: Math.max(16, ceilNice(Math.max(orig, 8) * 1.2)),  // 모델을 불러오는 데 필요한 시스템 RAM
    cpuRam: ceilNice(q4 * 1.2 + 2),                          // GPU 없이 CPU로 돌릴 때(GGUF 4비트)
    est: m.pSrc === "name",
  };
}

function hwBlock(m) {
  const h = hwInfo(m);
  if (!h) return `<p class="note">파라미터 정보가 없어 사양을 추정할 수 없습니다. 모델 카드의 권장 사양을 확인하세요.</p>`;
  const rows = [
    ["원본 그대로 (GPU)", `GPU 메모리 ${h.full}GB 이상`, gpuFor(h.full)],
    ["4비트 양자화 (GPU)", `GPU 메모리 ${h.quant}GB 이상`, gpuFor(h.quant)],
    ["GPU 없이 CPU만", `시스템 RAM ${h.cpuRam}GB 이상`, m.params > 15e9 ? "매우 느림 (MoE는 비교적 빠름)" : "느리지만 가능"],
  ];
  if (!isLLM(m)) rows.splice(1, 2); // 양자화·CPU 실행은 주로 LLM에 해당
  return `
    <table class="hw">
      <tr><th>실행 방식</th><th>필요 메모리</th><th>추천 GPU 예시</th></tr>
      ${rows.map((r) => `<tr><td>${r[0]}</td><td><b>${r[1]}</b></td><td>${esc(r[2])}</td></tr>`).join("")}
    </table>
    <p class="note">
      원본 가중치 약 ${h.orig.toFixed(1)}GB${isLLM(m) ? ` · 4비트 약 ${h.q4.toFixed(1)}GB` : ""} · 권장 시스템 RAM ${h.ram}GB 이상 ·
      Mac(Apple Silicon)은 통합 메모리 ${Math.max(h.min + 8, 16)}GB 이상.
      ${m.active ? `활성 파라미터가 ${fmtParams(m.active)}인 MoE 모델이라 메모리는 전체 크기만큼 필요하지만 속도는 빠른 편입니다.` : ""}
      ${h.est ? "파라미터 수를 모델 이름에서 추정했습니다." : ""}
      짧은 대화 기준 추정치이며, 긴 문맥이나 고해상도 생성은 더 많이 필요합니다.
    </p>`;
}


// ---- 쉬운 용도 설명 -------------------------------------------------------
// 작업 종류: [아이콘, 한 줄 소개, 이런 데 써요 목록]
const USE = {
  "text-generation": ["💬", "질문에 답하고 글을 써 주는 대화형 AI", ["챗봇·AI 비서 만들기", "글쓰기·요약·번역", "아이디어 정리·질문 답변"]],
  "image-text-to-text": ["🖼️💬", "사진·문서 이미지를 보고 설명하고 대화하는 AI", ["사진 내용 설명·질문 답변", "문서·영수증·표 이미지 읽기", "일반 챗봇으로도 사용"]],
  "any-to-any": ["🔀", "글·이미지·음성을 함께 다루는 만능형 AI", ["이미지·음성까지 이해하는 비서", "멀티미디어 질문 답변"]],
  "video-text-to-text": ["🎬💬", "영상을 보고 내용을 설명하는 AI", ["영상 요약·내용 질문"]],
  "audio-text-to-text": ["🎧💬", "소리를 듣고 이해해서 답하는 AI", ["음성·소리 내용 질문 답변"]],
  "text-to-image": ["🎨", "글로 설명하면 그림을 그려 주는 AI", ["일러스트·썸네일·디자인 시안 만들기", "상품·배경 이미지 생성"]],
  "image-to-image": ["🖌️", "기존 이미지를 고치거나 다른 스타일로 바꾸는 AI", ["사진 편집·보정", "스타일 바꾸기·부분 수정"]],
  "image-text-to-image": ["🖌️", "이미지와 지시문으로 그림을 고치는 AI", ["말로 지시하는 사진 편집"]],
  "text-to-video": ["🎬", "글로 설명하면 짧은 영상을 만들어 주는 AI", ["짧은 영상·광고 시안 만들기"]],
  "image-to-video": ["🎬", "사진 한 장을 움직이는 영상으로 만드는 AI", ["사진을 영상으로 만들기", "SNS용 짧은 클립"]],
  "image-text-to-video": ["🎬", "사진과 설명으로 영상을 만드는 AI", ["사진 기반 영상 만들기"]],
  "video-to-video": ["🎞️", "영상을 다른 스타일로 바꾸거나 편집하는 AI", ["영상 스타일 변환·보정"]],
  "automatic-speech-recognition": ["🎙️", "말소리를 글자로 받아 적는 AI", ["회의·강의 받아쓰기", "영상 자막 만들기"]],
  "text-to-speech": ["🔊", "글을 자연스러운 목소리로 읽어 주는 AI", ["내레이션·오디오북", "음성 안내 만들기"]],
  "text-to-audio": ["🎵", "글로 설명하면 음악이나 효과음을 만드는 AI", ["배경음악·효과음 만들기"]],
  "audio-to-audio": ["🎚️", "소리를 다듬거나 바꾸는 AI", ["잡음 제거·음성 변환"]],
  "audio-classification": ["👂", "어떤 소리인지 알아맞히는 AI", ["소리 종류 분류"]],
  "voice-activity-detection": ["👂", "녹음에서 사람 말소리 구간을 찾는 AI", ["음성 녹음 전처리"]],
  "feature-extraction": ["🔎", "문장의 의미를 숫자로 바꿔 비슷한 글을 찾게 해 주는 AI", ["문서 검색·사내 자료 검색(RAG)", "비슷한 글 추천"]],
  "sentence-similarity": ["🔎", "두 문장이 얼마나 비슷한지 판단하는 AI", ["의미 기반 검색", "중복 질문 찾기"]],
  "text-ranking": ["🏅", "검색 결과를 더 정확한 순서로 다시 정렬하는 AI", ["검색 품질 높이기(RAG)"]],
  "visual-document-retrieval": ["🔎", "문서 이미지에서 원하는 내용을 찾는 AI", ["PDF·스캔 문서 검색"]],
  "text-classification": ["🏷️", "글을 종류별로 자동 분류하는 AI", ["감정 분석(긍정/부정)", "스팸·유해 글 걸러내기"]],
  "token-classification": ["🏷️", "글에서 이름·장소 같은 단어를 찾아내는 AI", ["개인정보·고유명사 추출"]],
  "zero-shot-classification": ["🏷️", "미리 학습 없이 원하는 기준으로 글을 분류하는 AI", ["자유로운 주제 분류"]],
  "fill-mask": ["🧩", "문장의 빈칸을 채우는 언어 이해용 기본 모델", ["다른 AI를 만들 때 바탕으로 사용"]],
  "question-answering": ["❓", "주어진 글에서 질문의 답을 찾는 AI", ["문서 기반 질문 답변"]],
  "summarization": ["📝", "긴 글을 짧게 요약하는 AI", ["기사·보고서 요약"]],
  "translation": ["🌐", "다른 언어로 번역하는 AI", ["문서·문장 번역"]],
  "image-classification": ["🏷️", "사진이 무엇인지 알아맞히는 AI", ["사진 자동 분류"]],
  "zero-shot-image-classification": ["🏷️", "원하는 이름표로 사진을 분류하는 AI", ["자유로운 사진 분류·검색"]],
  "object-detection": ["📦", "사진·영상 속 물체 위치를 찾아내는 AI", ["CCTV·불량 검사", "사람·차량 인식"]],
  "zero-shot-object-detection": ["📦", "말로 지정한 물체를 사진에서 찾는 AI", ["원하는 물체 찾기"]],
  "image-segmentation": ["✂️", "사진에서 물체 영역을 정확히 오려내는 AI", ["배경 제거·누끼 따기"]],
  "mask-generation": ["✂️", "사진에서 물체 영역을 잘라내는 AI", ["배경 제거·영역 선택"]],
  "depth-estimation": ["📐", "사진의 거리(깊이)를 추정하는 AI", ["3D 효과·AR"]],
  "keypoint-detection": ["🧍", "사람 자세·관절 위치를 찾는 AI", ["자세 분석·운동 코칭"]],
  "image-to-text": ["📝", "사진 내용을 글로 설명하거나 글자를 읽는 AI", ["사진 설명·OCR(글자 인식)"]],
  "image-feature-extraction": ["🔎", "사진의 특징을 숫자로 바꿔 비슷한 이미지를 찾는 AI", ["비슷한 이미지 검색"]],
  "image-to-3d": ["🧊", "사진 한 장으로 3D 모델을 만드는 AI", ["3D 에셋·게임 소품 만들기"]],
  "text-to-3d": ["🧊", "글로 설명하면 3D 모델을 만드는 AI", ["3D 에셋 만들기"]],
  "robotics": ["🤖", "로봇이 보고 판단해서 움직이게 하는 AI", ["로봇 제어 연구"]],
  "reinforcement-learning": ["🎮", "시행착오로 행동을 배우는 AI", ["게임·제어 연구"]],
  "time-series-forecasting": ["📈", "시간에 따른 수치를 예측하는 AI", ["매출·수요·센서값 예측"]],
  "tabular-classification": ["📊", "표 데이터를 분류하는 AI", ["엑셀형 데이터 분석"]],
  "tabular-regression": ["📊", "표 데이터로 수치를 예측하는 AI", ["엑셀형 데이터 예측"]],
};

function guessTask(m) {
  if (m.task) return m.task;
  const t = new Set(m.tags);
  if (t.has("text-to-image") || t.has("stable-diffusion") || t.has("comfyui") || t.has("diffusers")) return "text-to-image";
  if (t.has("image-text-to-text") || t.has("vision-language")) return "image-text-to-text";
  if (t.has("conversational") || t.has("text-generation") || m.gguf || t.has("llama.cpp")) return "text-generation";
  if (t.has("tts")) return "text-to-speech";
  if (t.has("sentence-transformers")) return "feature-extraction";
  if (t.has("yolo") || t.has("ultralytics")) return "object-detection";
  return "";
}

// 태그·이름으로 알아낸 특징 (쉬운 말)
function traits(m) {
  const t = new Set(m.tags.map((x) => x.toLowerCase()));
  const name = m.id.toLowerCase();
  const tokens = new Set(name.split(/[-_/.\s]+/));
  const has = (...k) => k.some((x) => t.has(x) || tokens.has(x) || (x.length >= 5 && name.includes(x)));
  const out = [];
  if (has("coder", "code", "coding")) out.push("코딩에 특화");
  if (has("reasoning", "thinking", "r1")) out.push("단계적으로 생각하는 추론 강화");
  if (has("tool-calling", "tool-use", "function-calling", "agentic", "agent")) out.push("도구 사용·에이전트 작업 가능");
  if (has("math")) out.push("수학 문제에 강함");
  if (has("ocr")) out.push("이미지 속 글자 읽기(OCR)");
  if (has("roleplay")) out.push("캐릭터 롤플레이용");
  if (has("medical", "medicine", "clinical")) out.push("의료 분야용");
  if (has("chemistry", "molecular-generation", "biology")) out.push("화학·생명과학 연구용");
  if (has("cybersecurity", "security")) out.push("보안 분야용");
  if (has("finance", "financial")) out.push("금융 분야용");
  if (has("long-context")) out.push("아주 긴 문서도 한 번에 처리");
  if (m.langs.includes("ko") || has("korean")) out.push("한국어 지원");
  else if (has("multilingual")) out.push("여러 언어 지원");
  if (has("uncensored", "abliterated", "heretic")) out.push("안전 필터를 없앤 버전(주의)");
  if (has("on-device", "edge", "mobile") || (m.params && m.params < 2e9)) out.push("가벼워서 노트북·휴대폰에서도 실행");
  if (m.gguf) out.push("Ollama·LM Studio로 PC에서 바로 실행");
  if (vllmInfo(m)) out.push("vLLM으로 API 서버 실행 가능");
  else if (has("mlx", "apple-silicon")) out.push("Mac(Apple Silicon)용");
  if (has("lora", "peft")) out.push("단독 사용 X · 기본 모델에 덧붙이는 추가 파일(LoRA)");
  if (has("quantized", "4-bit", "8-bit", "fp8", "awq", "gptq", "nvfp4", "mxfp4", "int8") && !m.gguf) out.push("용량을 줄인 경량 버전");
  if (/(^|[-_/])base($|[-_])/.test(name)) out.push("추가 학습용 기본 모델(대화용으로 바로 쓰기엔 부적합)");
  if (m.active) out.push("MoE 구조라 크기에 비해 빠름");
  return out;
}

function easyLine(m) {
  const u = USE[guessTask(m)];
  const head = u ? `${u[0]} ${u[1]}` : "🧪 특수 목적·연구용 모델";
  const tr = traits(m).slice(0, 3);
  return tr.length ? `${head} · ${tr.join(" · ")}` : head;
}

function easyBlock(m) {
  const u = USE[guessTask(m)];
  const tr = traits(m);
  return `
    <div class="easy">
      <p class="easy-head">${esc(u ? `${u[0]} ${u[1]}` : "🧪 특수 목적·연구용 모델이에요. 모델 카드를 확인하세요.")}</p>
      ${u ? `<p class="easy-sub">이런 데 써요</p><ul>${u[2].map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${tr.length ? `<p class="easy-sub">특징</p><ul>${tr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    </div>`;
}


// ---- vLLM 지원 여부 ---------------------------------------------------------
const VLLM_GEN = new Set(["text-generation", "image-text-to-text", "any-to-any", "video-text-to-text", "audio-text-to-text"]);
const VLLM_POOL = new Set(["feature-extraction", "sentence-similarity", "text-ranking", "text-classification"]);
function vllmInfo(m) {
  const t = new Set(m.tags);
  const official = t.has("vllm") || m.lib === "vllm";
  const task = guessTask(m);
  if (m.gguf || t.has("lora") || t.has("peft") || m.lib === "peft" || m.lib === "mlx") return official ? { official, pool: false, task } : null;
  const libOk = m.lib === "transformers" || m.lib === "vllm" || (m.lib === "sentence-transformers" && VLLM_POOL.has(task));
  if (!official && !(libOk && (VLLM_GEN.has(task) || VLLM_POOL.has(task)))) return null;
  return { official, pool: VLLM_POOL.has(task), task, remote: t.has("custom_code") };
}

function vllmBlock(m) {
  const v = vllmInfo(m);
  if (!v) return "";
  const h = hwInfo(m);
  const tp = h && h.full > 80 ? Math.min(8, 2 ** Math.ceil(Math.log2(Math.ceil(h.full / 80)))) : 0;
  const flags = [
    v.pool ? "--runner pooling" : "",
    v.remote ? "--trust-remote-code" : "",
    "--max-model-len 8192",
    tp ? `--tensor-parallel-size ${tp}` : "",
  ].filter(Boolean).join(" ");
  const serve = `vllm serve ${m.id} ${flags}`.trim();
  const docker = `docker run --gpus all --ipc=host -p 8000:8000 -v ~/.cache/huggingface:/root/.cache/huggingface vllm/vllm-openai:latest --model ${m.id} ${flags}`.trim();
  const call = v.pool
    ? `curl http://localhost:8000/v1/embeddings -H "Content-Type: application/json" -d '{"model":"${m.id}","input":"안녕하세요"}'`
    : `curl http://localhost:8000/v1/chat/completions -H "Content-Type: application/json" -d '{"model":"${m.id}","messages":[{"role":"user","content":"안녕하세요"}]}'`;
  return `
    <h3>vLLM으로 서버 실행 ${v.official ? `<span class="b commercial">공식 지원 표기</span>` : `<span class="b">지원 추정</span>`}</h3>
    <p class="note">1) 설치</p>${cmdRow("pip install -U vllm")}
    <p class="note">2) 서버 기동 (OpenAI 호환 API, 포트 8000)</p>${cmdRow(serve)}
    <p class="note">또는 Docker로 기동</p>${cmdRow(docker)}
    <p class="note">3) 호출 테스트</p>${cmdRow(call)}
    <p class="note">vLLM은 NVIDIA GPU가 있는 Linux(Windows는 WSL2)에서 실행됩니다.
      ${tp ? `이 모델은 GPU ${tp}장으로 나눠 실행하도록 넣었어요. GPU 수에 맞게 --tensor-parallel-size 값을 바꾸세요.` : ""}
      ${h && h.full > 24 && !tp ? `GPU 메모리가 부족하면 같은 모델의 AWQ·GPTQ·FP8 양자화 버전을 검색해 쓰세요.` : ""}
      ${m.gated ? "승인이 필요한 모델이라 먼저 모델 페이지에서 동의하고 <code>hf auth login</code> 하세요." : ""}
      --max-model-len 값을 늘리면 더 긴 문맥을 쓸 수 있지만 메모리가 더 필요해요.
      ${v.official ? "" : "작업 종류·라이브러리로 판단한 추정이라 일부 모델은 지원되지 않을 수 있어요."}</p>`;
}

// 수집한 정보로 만드는 한 줄 한국어 소개
function koSummary(m) {
  const who = m.author ? `${m.author}의 ` : "";
  const size = m.params ? `${fmtParams(m.params)} 규모 ` : "";
  const task = TASK_KO[m.task] || m.task || "AI";
  const base = m.base ? `${m.base} 기반, ` : "";
  const lic = { commercial: "상업적 이용 가능", conditional: "무료(조건부)", noncommercial: "비상업적 용도만 가능", unknown: "라이선스 확인 필요" }[m.licClass];
  const extra = [m.gguf ? "GGUF로 PC 로컬 실행 가능" : "", m.gated ? "다운로드 전 이용 동의 필요" : ""].filter(Boolean).join(", ");
  return `${who}${size}${task} 모델. ${base}${lic}${extra ? ", " + extra : ""}.`;
}

function card(m) {
  const d = document.createElement("div");
  d.className = "card";
  const [author, name] = m.id.includes("/") ? m.id.split(/\/(.+)/) : ["", m.id];
  d.innerHTML = `
    <div style="display:flex;gap:6px;align-items:start">
      <div style="min-width:0"><div class="author">${esc(author)}</div><div class="name">${esc(name)}</div></div>
      <button class="star ${favs.has(m.id) ? "on" : ""}" title="즐겨찾기">★</button>
    </div>
    <div class="badges">${badges(m)}</div>
    <p class="desc">${esc(easyLine(m))}</p>
    <div class="stats"><span>⬇ ${fmtNum(m.dl)}</span><span>♥ ${fmtNum(m.likes)}</span><span>등록 ${esc(m.created)}</span></div>`;
  d.querySelector(".star").onclick = (e) => {
    e.stopPropagation();
    favs.has(m.id) ? favs.delete(m.id) : favs.add(m.id);
    saveFavs();
    e.target.classList.toggle("on");
  };
  d.onclick = () => openDetail(m);
  return d;
}

function cmdRow(text) {
  return `<div class="cmd"><code>${esc(text)}</code><button class="btn sec" data-copy="${esc(text)}">복사</button></div>`;
}

async function openDetail(m) {
  const body = $("#detailBody");
  body.innerHTML = `
    <h2>${esc(m.id)}</h2>
    <div class="badges">${badges(m)}</div>
    ${easyBlock(m)}
    <p class="note">${esc(koSummary(m))}</p>
    ${m.desc ? `<details class="orig"><summary>모델 카드 원래 설명 보기${m.descKo ? " (자동 번역)" : ""}</summary>
      ${m.descKo ? `<p>${esc(m.descKo)}</p>` : ""}<p class="note">${esc(m.desc)}</p></details>` : ""}
    <div class="actions">
      <a class="btn" href="${HF}/${esc(m.id)}/tree/main" target="_blank" rel="noopener">파일 페이지에서 다운로드</a>
      <a class="btn sec" href="${HF}/${esc(m.id)}" target="_blank" rel="noopener">모델 카드 보기</a>
    </div>
    <dl class="kv">
      <dt>작업</dt><dd>${esc(TASK_KO[m.task] ? `${TASK_KO[m.task]} (${m.task})` : m.task || "-")}</dd>
      <dt>라이선스</dt><dd>${esc(m.license || "표기 없음")} — ${esc(LIC_KO[m.licClass])}</dd>
      <dt>라이브러리</dt><dd>${esc(m.lib || "-")}</dd>
      <dt>파라미터</dt><dd>${esc(fmtParams(m.params) || "-")}</dd>
      <dt>기반 모델</dt><dd>${m.base ? `<a href="${HF}/${esc(m.base)}" target="_blank" rel="noopener">${esc(m.base)}</a>` : "-"}</dd>
      <dt>다운로드 / 좋아요</dt><dd>${m.dl.toLocaleString()} / ${m.likes.toLocaleString()}</dd>
      <dt>등록 / 수정</dt><dd>${esc(m.created)} / ${esc(m.modified)}</dd>
      <dt>언어</dt><dd>${esc(m.langs.join(", ") || "-")}</dd>
      <dt>태그</dt><dd>${esc(m.tags.join(", ") || "-")}</dd>
    </dl>
    <h3>권장 하드웨어 사양 (추정)</h3>
    ${hwBlock(m)}
    <h3>명령어로 다운로드</h3>
    ${cmdRow(`hf download ${m.id} --local-dir ./${m.id.split("/").pop()}`)}
    ${m.gguf ? `<p class="note">Ollama로 바로 실행</p>${cmdRow(`ollama run hf.co/${m.id}`)}` : ""}
    <p class="note">hf 명령은 <code>pip install -U huggingface_hub</code> 로 설치합니다.${m.gated ? " 이 모델은 모델 페이지에서 이용 동의 후 <code>hf auth login</code> 이 필요합니다." : ""}</p>
    ${vllmBlock(m)}
    <h3>파일 목록</h3>
    <div id="files" class="note">파일 목록 불러오는 중…</div>`;
  $("#detail").showModal();
  try {
    const r = await fetch(`${HF}/api/models/${m.id}/tree/main?recursive=true`);
    if (!r.ok) throw new Error(r.status);
    const files = (await r.json()).filter((f) => f.type === "file").sort((a, b) => (b.lfs?.size || b.size || 0) - (a.lfs?.size || a.size || 0));
    const total = files.reduce((s, f) => s + (f.lfs?.size || f.size || 0), 0);
    $("#files").outerHTML = `<p class="note">파일 ${files.length}개 · 전체 ${fmtBytes(total)}</p><table class="files">${files.slice(0, 200).map((f) =>
      `<tr><td><a href="${HF}/${esc(m.id)}/resolve/main/${esc(f.path.split("/").map(encodeURIComponent).join("/"))}?download=true">${esc(f.path)}</a></td><td class="sz">${fmtBytes(f.lfs?.size || f.size)}</td></tr>`).join("")}</table>`;
  } catch {
    $("#files").innerHTML = `파일 목록을 불러오지 못했습니다. <a href="${HF}/${esc(m.id)}/tree/main" target="_blank" rel="noopener">허깅페이스 파일 페이지</a>에서 받으세요.`;
  }
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-copy]");
  if (!t) return;
  navigator.clipboard.writeText(t.dataset.copy).then(() => { t.textContent = "복사됨"; setTimeout(() => (t.textContent = "복사"), 1200); });
});
$("#close").onclick = () => $("#detail").close();
$("#detail").addEventListener("click", (e) => { if (e.target.id === "detail") $("#detail").close(); });
$("#more").onclick = more;

let timer;
$("#q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(apply, 150); });
for (const id of ["task", "lic", "lib", "size", "vram", "sort", "ungated", "newOnly", "ggufOnly", "vllmOnly", "favOnly"]) $("#" + id).addEventListener("change", apply);

const PRESETS = {
  new: { sort: "firstSeen", newOnly: true },
  llm: { task: "@llm", sort: "trend" },
  image: { task: "text-to-image", sort: "trend" },
  speech: { task: "automatic-speech-recognition", sort: "dl" },
  embed: { task: "feature-extraction", sort: "dl" },
  vllm: { task: "@llm", vllm: true, sort: "trend" },
  ollama: { gguf: true, sort: "trend" },
  reset: {},
};
$("#quick").addEventListener("click", (e) => {
  const p = e.target.dataset.preset;
  if (!p) return;
  setState({ q: "", task: "", lic: "", lib: "", size: "", vram: "", sort: "trend", ungated: true, newOnly: false, gguf: false, vllm: false, fav: false, ...PRESETS[p] });
  apply();
});

function setState(s) {
  const set = (id, v) => { const el = $("#" + id); if (el.type === "checkbox") el.checked = !!v; else if ([...(el.options || [])].some((o) => o.value === v) || el.tagName === "INPUT") el.value = v; };
  set("q", s.q || ""); set("task", s.task || ""); set("lic", s.lic || ""); set("lib", s.lib || ""); set("size", s.size || ""); set("vram", s.vram || "");
  set("sort", s.sort || "trend"); set("ungated", s.ungated); set("newOnly", s.newOnly); set("ggufOnly", s.gguf); set("vllmOnly", s.vllm); set("favOnly", s.fav);
}
function writeHash() {
  const f = F(), p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v && !(k === "sort" && v === "trend") && !(k === "ungated")) p.set(k, v === true ? "1" : v);
  if (!f.ungated) p.set("gatedOk", "1");
  history.replaceState(null, "", p.toString() ? "#" + p : location.pathname);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (![...p.keys()].length) return;
  setState({ q: p.get("q"), task: p.get("task"), lic: p.get("lic"), lib: p.get("lib"), size: p.get("size"), vram: p.get("vram"), sort: p.get("sort"),
    ungated: !p.get("gatedOk"), newOnly: !!p.get("newOnly"), gguf: !!p.get("gguf"), vllm: !!p.get("vllm"), fav: !!p.get("fav") });
}

load();
