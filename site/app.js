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
  gguf: $("#ggufOnly").checked, fav: $("#favOnly").checked,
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
  if (m.gguf) b.push(`<span class="b">GGUF</span>`);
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
    <p class="desc">${esc(m.descKo || m.desc || koSummary(m))}</p>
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
    <p class="ko">${esc(koSummary(m))}</p>
    ${m.descKo ? `<p class="desc full">${esc(m.descKo)}</p>
    <details class="orig"><summary>원문 보기 (자동 번역이라 어색할 수 있어요)</summary><p>${esc(m.desc)}</p></details>`
      : m.desc ? `<p class="desc full">${esc(m.desc)}</p>
    <p class="note"><a href="https://translate.google.com/?sl=auto&tl=ko&op=translate&text=${encodeURIComponent(m.desc)}" target="_blank" rel="noopener">한국어로 번역해서 보기</a></p>`
      : `<p class="note">모델 카드에 설명이 없습니다.</p>`}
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
    ${m.gguf ? cmdRow(`ollama run hf.co/${m.id}`) : ""}
    <p class="note">hf 명령은 <code>pip install -U huggingface_hub</code> 로 설치합니다.${m.gated ? " 이 모델은 모델 페이지에서 이용 동의 후 <code>hf auth login</code> 이 필요합니다." : ""}</p>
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
for (const id of ["task", "lic", "lib", "size", "vram", "sort", "ungated", "newOnly", "ggufOnly", "favOnly"]) $("#" + id).addEventListener("change", apply);

const PRESETS = {
  new: { sort: "firstSeen", newOnly: true },
  llm: { task: "@llm", sort: "trend" },
  image: { task: "text-to-image", sort: "trend" },
  speech: { task: "automatic-speech-recognition", sort: "dl" },
  embed: { task: "feature-extraction", sort: "dl" },
  reset: {},
};
$("#quick").addEventListener("click", (e) => {
  const p = e.target.dataset.preset;
  if (!p) return;
  setState({ q: "", task: "", lic: "", lib: "", size: "", vram: "", sort: "trend", ungated: true, newOnly: false, gguf: false, fav: false, ...PRESETS[p] });
  apply();
});

function setState(s) {
  const set = (id, v) => { const el = $("#" + id); if (el.type === "checkbox") el.checked = !!v; else if ([...(el.options || [])].some((o) => o.value === v) || el.tagName === "INPUT") el.value = v; };
  set("q", s.q || ""); set("task", s.task || ""); set("lic", s.lic || ""); set("lib", s.lib || ""); set("size", s.size || ""); set("vram", s.vram || "");
  set("sort", s.sort || "trend"); set("ungated", s.ungated); set("newOnly", s.newOnly); set("ggufOnly", s.gguf); set("favOnly", s.fav);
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
    ungated: !p.get("gatedOk"), newOnly: !!p.get("newOnly"), gguf: !!p.get("gguf"), fav: !!p.get("fav") });
}

load();
