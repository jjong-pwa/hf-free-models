// 무료 AI 프로젝트 탐색기: data/repos.json 을 읽어 검색·필터·관리
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const PAGE = 40, KEY = "freeAiProjects";

const CATS = [["", "전체"], ["agent", "에이전트·자동화"], ["code", "코딩 도우미"], ["mcp", "MCP 도구"], ["rag", "문서·검색·기억"],
  ["image", "이미지·영상"], ["voice", "음성·음악"], ["run", "모델 실행"], ["chat", "채팅 앱"], ["train", "학습·개발"], ["etc", "기타"], ["learn", "공부 자료"]];
const CAT = Object.fromEntries(CATS);
const TABS = [["all", "전체"], ["new", "새로 나온 것"], ["try", "써볼 것"], ["use", "사용 중"], ["hide", "제외"]];
const ST = { try: "써볼 것", use: "사용 중", hide: "제외" };
const LIC = { free: "자유롭게 사용", share: "무료 (고친 소스 공개 의무)", nc: "비상업적 용도만", check: "자체 조건, 확인 필요" };
// 명령 종류: [키, 판별식, 필요한 것]
const HOW = [
  ["script", /\|\s*(sudo )?(ba|z)?sh|\|\s*iex/i, "인터넷에서 받은 스크립트를 바로 실행합니다. 주소를 열어 내용을 먼저 확인하세요."],
  ["claude", /^(\/plugin|claude )/i, "Claude Code 안에서 실행합니다."],
  ["docker", /^(sudo )?docker/i, "Docker Desktop이 필요합니다."],
  ["node", /^(npx|npm|pnpm|bunx|bun|yarn) ?/i, "Node.js가 필요합니다."],
  ["python", /^(sudo )?(pip|python|uv|pipx)/i, "Python이 필요합니다. uv로 시작하면 uv도 설치하세요."],
  ["brew", /^brew/i, "Mac 또는 Linux의 Homebrew가 필요합니다."],
  ["ollama", /^ollama/i, "Ollama가 필요합니다."],
  ["rust", /^cargo/i, "Rust가 필요합니다."], ["go", /^go /i, "Go가 필요합니다."],
  ["win", /^winget/i, "Windows의 winget으로 설치합니다."],
  ["git", /^git/i, "Git이 필요합니다. 소스를 내려받은 뒤 저장소 설명을 따라 실행하세요."],
];
const how = (c) => HOW.find((h) => h[1].test(c)) || ["etc", null, ""];
const num = (n) => n >= 1e4 ? (n / 1e4).toFixed(n >= 1e5 ? 0 : 1) + "만" : n.toLocaleString("ko-KR");
const days = (d) => Math.max(0, Math.floor((Date.now() - new Date(d + "T00:00:00+09:00")) / 864e5));
const ago = (d) => { const n = days(d); return n < 1 ? "오늘" : n < 31 ? `${n}일 전` : n < 365 ? `${Math.floor(n / 30)}개월 전` : `${Math.floor(n / 365)}년 전`; };
// 아직 설명을 만들지 못한 새 프로젝트에 보여 줄 분야별 예시
const EX = {
  agent: "반복되는 일을 AI에게 맡겨 자동으로 처리할 때 씁니다.", code: "코드를 짜거나 고칠 때 AI의 도움을 받을 수 있습니다.",
  mcp: "Claude 같은 AI가 다른 프로그램이나 자료를 직접 다루게 할 때 씁니다.", rag: "내 문서에서 필요한 내용을 찾아 답을 얻을 때 씁니다.",
  image: "그림이나 영상을 만들고 편집할 때 씁니다.", voice: "글을 음성으로 읽거나 말소리를 글자로 바꿀 때 씁니다.",
  run: "AI 모델을 내 컴퓨터나 서버에서 직접 돌릴 때 씁니다.", chat: "AI와 대화하는 화면을 직접 갖추고 싶을 때 씁니다.",
  train: "AI 모델을 내 데이터에 맞게 학습시키거나 평가할 때 씁니다.", learn: "AI를 공부할 자료를 찾을 때 봅니다.",
};
const example = (r) => r.ex ? ["이럴 때", r.ex] : EX[r.cat] ? ["이 분야는 보통", EX[r.cat]] : null;
const text = (r) => r.descKo || r.desc || "설명이 없는 프로젝트입니다.";

// ---- 내 관리 목록: { 저장소: {s: 상태, memo, at, r: 저장 당시 정보} }
let mine = {};
try { mine = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)); } catch {} };
function setState(r, s, memo) {
  const old = mine[r.id] || {};
  const m = { s: s ?? old.s ?? "", memo: memo ?? old.memo ?? "", at: new Date().toISOString(), r };
  if (m.s || m.memo) mine[r.id] = m; else delete mine[r.id];
  save();
}

let all = [], meta = {}, by = {}, tab = "all", cat = "", view = [], shown = 0;
const isNew = (r) => days(r.created) <= 14 || (r.firstSeen !== meta.baseline && days(r.firstSeen) <= 1);
const inTab = (r, t) => { const s = mine[r.id]?.s || ""; return t === "all" ? s !== "hide" : t === "new" ? s !== "hide" && isNew(r) : s === t; };

// 목록에서 빠진 프로젝트도 내가 저장했다면 계속 보여 줌
function merge() {
  by = Object.fromEntries(all.map((r) => [r.id, r]));
  for (const [id, m] of Object.entries(mine)) if (!by[id] && m.r) by[id] = m.r;
}

function passes(r, skipCat) {
  const own = tab !== "all" && tab !== "new"; // 내 목록에서는 라이선스 필터로 숨기지 않음
  const lic = $("#lic").value, h = $("#how").value;
  if (!inTab(r, tab)) return false;
  if (!own && lic === "ok" && !["free", "share"].includes(r.licClass)) return false;
  if (!own && lic === "free" && r.licClass !== "free") return false;
  if (h === "web" ? !(r.links.space || r.links.colab) : h && !r.cmds.some((c) => how(c)[0] === h)) return false;
  if ($("#local").checked && !r.local) return false;
  if (!skipCat && cat && r.cat !== cat) return false;
  const terms = $("#q").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // 전체 보기에서는 바로 쓸 수 있는 도구만. 공부 자료는 분야를 고르거나 검색하면 나옴
  if (!skipCat && !cat && !own && !terms.length && r.cat === "learn") return false;
  if (terms.length) {
    const hay = [r.id, r.desc, r.descKo, r.ex, CAT[r.cat], r.lang, mine[r.id]?.memo, ...r.topics].join(" ").toLowerCase();
    if (!terms.every((t) => hay.includes(t))) return false;
  }
  return true;
}

function render() {
  const rows = Object.values(by);
  $("#tabs").innerHTML = TABS.map(([k, n]) => `<button data-tab="${k}" aria-pressed="${k === tab}">${n}<small>${rows.filter((r) => inTab(r, k)).length.toLocaleString()}</small></button>`).join("");
  const c = {};
  for (const r of rows) if (passes(r, true)) c[r.cat] = (c[r.cat] || 0) + 1;
  $("#cats").innerHTML = CATS.map(([k, n]) => `<button data-cat="${k}" aria-pressed="${k === cat}">${n}${k ? `<small>${c[k] || 0}</small>` : ""}</button>`).join("");
  const s = $("#sort").value;
  view = rows.filter((r) => passes(r)).sort((a, b) => (typeof a[s] === "number" ? b[s] - a[s] : b[s].localeCompare(a[s])) || b.stars - a.stars);
  $("#count").textContent = `${rows.filter((r) => inTab(r, tab)).length.toLocaleString()}개 중 ${view.length.toLocaleString()}개`;
  shown = 0; $("#list").innerHTML = "";
  if (!view.length) $("#list").innerHTML = `<li class="empty">${tab === "try" || tab === "use" ? "아직 담은 프로젝트가 없습니다. 전체 목록에서 ‘써볼 것에 담기’를 눌러 보세요." : "조건에 맞는 프로젝트가 없습니다. 필터를 줄여 보세요."}</li>`;
  more();
}

function row(r) {
  const m = mine[r.id], [owner, name] = r.id.split("/");
  const h = [...new Set(r.cmds.map((c) => how(c)[0]))].map((k) => ({ script: "설치 스크립트", claude: "Claude Code", docker: "Docker", node: "Node.js", python: "Python", brew: "Homebrew" }[k])).filter(Boolean).slice(0, 2);
  const tags = [`<b>${esc(CAT[r.cat])}</b>`, r.links.space || r.links.colab ? "브라우저에서 바로" : "", ...h, r.local ? "로컬 모델 가능" : "",
    r.key && !r.local ? `<span class="w">API 키 필요할 수 있음</span>` : "", ["check", "nc"].includes(r.licClass) ? `<span class="w">${LIC[r.licClass]}</span>` : ""].filter(Boolean);
  return `<li class="r" data-id="${esc(r.id)}"><div class="m"><button class="open">${esc(name)}<span>${esc(owner)}</span></button>
    <p class="d">${esc(text(r))}</p>${r.ex ? `<p class="x"><b>이럴 때</b> ${esc(r.ex)}</p>` : ""}<p class="t">${tags.join(" · ")}${m?.memo ? ` · 메모: ${esc(m.memo.slice(0, 60))}` : ""}</p></div>
    <div class="n"><b>★ ${num(r.stars)}</b>${r.gain >= 1 ? `하루 +${num(Math.round(r.gain))}` : ""}</div>
    <button class="btn line pick ${m?.s ? "on" : ""}">${m?.s ? ST[m.s] : "써볼 것에 담기"}</button></li>`;
}
function more() {
  $("#list").insertAdjacentHTML("beforeend", view.slice(shown, shown + PAGE).map(row).join(""));
  shown += PAGE; $("#more").hidden = shown >= view.length;
}
function refresh(id) { // 스크롤을 지키면서 한 줄만 갱신
  const li = [...document.querySelectorAll("li.r")].find((x) => x.dataset.id === id);
  if (li && by[id]) li.outerHTML = row(by[id]);
  document.querySelectorAll("#tabs button").forEach((b) => { b.querySelector("small").textContent = Object.values(by).filter((r) => inTab(r, b.dataset.tab)).length.toLocaleString(); });
}

async function copy(btn, value) {
  const old = btn.textContent;
  try { await navigator.clipboard.writeText(value); btn.textContent = "복사됨"; } catch { btn.textContent = "복사 실패"; }
  setTimeout(() => { btn.textContent = old; }, 1500);
}

const safe = (u) => /^https?:\/\//.test(u || "");
function detail(r) {
  const m = mine[r.id] || {}, gh = `https://github.com/${r.id}`;
  const cmds = r.cmds.length ? r.cmds : [`git clone ${gh}.git`];
  let last = "";
  const web = [safe(r.links.space) && [r.links.space, "온라인 데모 열기"], safe(r.links.colab) && [r.links.colab, "Colab에서 실행"],
    [`https://codespaces.new/${r.id}`, "Codespaces에서 열기"]].filter(Boolean);
  $("#body").innerHTML = `<h2 id="dTitle">${esc(r.id.split("/")[1])}</h2><p class="sub">${esc(r.id)}</p>
    <p>${esc(text(r))}</p>${example(r) ? `<p class="x"><b>${example(r)[0]}</b> ${esc(example(r)[1])}</p>` : ""}
    ${r.descKo && r.desc && r.descKo !== r.desc ? `<details class="en"><summary>원문 보기</summary><p>${esc(r.desc)}</p></details>` : ""}
    <div class="acts"><a class="btn" href="${gh}" target="_blank" rel="noopener">깃허브에서 보기</a>
      ${safe(r.home) ? `<a class="btn line" href="${esc(r.home)}" target="_blank" rel="noopener">홈페이지</a>` : ""}</div>
    <h3>내 컴퓨터에서 바로 쓰기</h3>
    ${r.cmds.length ? "" : `<p class="need">설명에서 설치 명령을 찾지 못해 내려받기 명령만 보여 드립니다.</p>`}
    ${cmds.map((c) => { const h = how(c), note = h[2] === last ? "" : (last = h[2]);
      return `<div class="cmd"><pre>${esc(c)}</pre><button class="btn line" data-copy="${esc(c)}">복사</button></div>${note ? `<p class="need ${h[0] === "script" ? "warn" : ""}">${note}</p>` : ""}`; }).join("")}
    ${r.cmds.length > 1 ? `<p class="need">설명에 나온 순서대로 뽑은 명령입니다. 서로 다른 설치 방법이 섞여 있을 수 있으니 보통 하나만 고르면 됩니다.</p>` : ""}
    <h3>설치 없이 써보기</h3>
    <div class="acts">${web.map(([u, n]) => `<a class="btn line" href="${esc(u)}" target="_blank" rel="noopener">${n}</a>`).join("")}</div>
    <p class="need">Codespaces는 깃허브 계정의 무료 사용 시간 안에서 돌아갑니다.</p>
    <h3>내 관리</h3>
    <div class="acts">${Object.entries(ST).map(([k, n]) => `<button class="btn line ${m.s === k ? "on" : ""}" data-st="${k}" aria-pressed="${m.s === k}">${n}</button>`).join("")}</div>
    <textarea id="memo" rows="2" style="margin-top:10px" aria-label="메모" placeholder="써본 느낌이나 설정을 메모해 두세요. 자동으로 저장됩니다.">${esc(m.memo)}</textarea>
    <h3>무료로 쓸 수 있나요?</h3>
    <dl><dt>라이선스</dt><dd>${esc(LIC[r.licClass])} (${esc(r.lic === "NOASSERTION" ? "직접 작성한 라이선스" : r.lic)})</dd>
    <dt>AI 모델 비용</dt><dd>${r.local ? "내 컴퓨터의 AI 모델로 돌릴 수 있다고 설명에 나옵니다." : r.key ? "OpenAI 같은 유료 API 키를 쓰라는 안내가 설명에 있습니다. 사용량만큼 비용이 들 수 있습니다." : "설명에서 API 키 안내를 찾지 못했습니다."}</dd>
    <dt>별</dt><dd>${r.stars.toLocaleString()}개${r.gain >= 1 ? `, 하루 약 ${Math.round(r.gain).toLocaleString()}개 증가 (${r.real ? "최근 기록 기준" : "공개 후 평균"})` : ""}</dd>
    <dt>공개일</dt><dd>${esc(r.created)} (${ago(r.created)})${days(r.created) < 30 ? ` <span class="warn">아직 검증 기간이 짧은 새 프로젝트입니다.</span>` : ""}</dd>
    <dt>업데이트</dt><dd>${ago(r.pushed)}</dd><dt>언어</dt><dd>${esc(r.lang || "표시 없음")}</dd></dl>`;
  $("#dlg").dataset.id = r.id;
  if (!$("#dlg").open) $("#dlg").showModal();
  $("#dlg").scrollTop = 0;
}

$("#tabs").onclick = (e) => { const b = e.target.closest("button"); if (b) { tab = b.dataset.tab; render(); } };
$("#cats").onclick = (e) => { const b = e.target.closest("button"); if (b) { cat = b.dataset.cat; render(); } };
let timer; $("#q").oninput = () => { clearTimeout(timer); timer = setTimeout(render, 150); };
for (const s of ["#sort", "#how", "#lic", "#local"]) $(s).onchange = render;
$("#more").onclick = more;
$("#list").onclick = (e) => {
  const li = e.target.closest("li.r"); if (!li) return;
  const r = by[li.dataset.id];
  if (e.target.closest(".open")) detail(r);
  else if (e.target.closest(".pick")) { if (mine[r.id]?.s) detail(r); else { setState(r, "try"); refresh(r.id); } }
};
$("#body").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.copy) return copy(b, b.dataset.copy);
  const r = by[$("#dlg").dataset.id];
  if (b.dataset.st) {
    setState(r, mine[r.id]?.s === b.dataset.st ? "" : b.dataset.st);
    document.querySelectorAll("[data-st]").forEach((x) => { const on = mine[r.id]?.s === x.dataset.st; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    refresh(r.id);
  }
};
$("#body").oninput = (e) => { if (e.target.id === "memo") { const r = by[$("#dlg").dataset.id]; setState(r, null, e.target.value); refresh(r.id); } };
$("#close").onclick = () => $("#dlg").close();
$("#dlg").onclick = (e) => { if (e.target === $("#dlg")) $("#dlg").close(); };
$("#dlg").onclose = () => { if (tab !== "all" && tab !== "new") render(); };
$("#export").onclick = (e) => copy(e.target, JSON.stringify(mine));
$("#import").onclick = () => {
  try {
    const j = JSON.parse($("#backup").value);
    if (!j || Array.isArray(j) || typeof j !== "object") throw 0;
    let n = 0;
    for (const [id, m] of Object.entries(j)) {
      if (!/^[\w.-]+\/[\w.-]+$/.test(id) || !m || (m.s && !ST[m.s])) continue;
      const r = by[id] || m.r; // 목록에 없으면 저장 당시 정보 사용
      if (!r || r.id !== id || typeof r.stars !== "number" || typeof r.gain !== "number" || !/^\d{4}-\d\d-\d\d$/.test(r.created) || !/^\d{4}-\d\d-\d\d$/.test(r.pushed) || !Array.isArray(r.cmds) || !Array.isArray(r.topics) || !r.links) continue;
      mine[id] = { s: m.s || "", memo: String(m.memo || ""), at: String(m.at || ""), r }; n++;
    }
    save(); merge(); render(); $("#backup").value = "";
    $("#backupMsg").textContent = `${n}개를 불러왔습니다.`;
  } catch { $("#backupMsg").textContent = "읽을 수 없는 내용입니다. 복사한 내용을 전부 붙여 넣었는지 확인하세요."; }
};

(async () => {
  try {
    const res = await fetch("data/repos.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    ({ repos: all, meta } = await res.json());
  } catch { $("#meta").textContent = "데이터를 불러오지 못했습니다. 새로 고치거나 수집기를 먼저 실행하세요."; return; }
  const t = new Date(meta.updated).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  $("#meta").textContent = `${t} 수집, ${all.length.toLocaleString()}개${meta.newToday ? `, 오늘 새로 ${meta.newToday}개` : ""}`;
  merge(); render();
})();
}
