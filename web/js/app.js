import * as api from "./api.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const AGE_KEY = "bbb.ageMonths";
const MAX_AGE = 60;
const MAX_SIDE = 1280;
const VIS = {
  high: { label: "明顯", hint: "顏色或明暗對比足夠，容易引起注意。" },
  mid: { label: "普通", hint: "看得到，但不算特別突出。" },
  low: { label: "不太明顯", hint: "在這個年齡的眼中較不突出，可搭配鮮豔或高對比的物品。" },
};
const FINDING_ICON = { positive: "✓", notice: "!", info: "i" };
const CHROMA_TAG = { low: "低彩度", mid: "中彩度", high: "高彩度" };

const state = {
  config: null,
  age: 6,
  image: null, // canvas holding the (downscaled) photo
  boxes: [],
  selection: null,
  size: 0.2,
  mock: false,
  result: null,
  babyAge: 6,
};

/* ───────────────────────── helpers ───────────────────────── */

function formatAge(m) {
  if (m === 0) return "未滿 1 個月";
  if (m < 12) return `${m} 個月`;
  const y = Math.floor(m / 12), r = m % 12;
  return r ? `${y} 歲 ${r} 個月` : `${y} 歲`;
}

const stageFor = (age) =>
  state.config.stages.find((s) => age >= s.min && age <= s.max) || state.config.stages.at(-1);

let toastTimer;
function toast(msg, ms = 3200) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}

const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k === "style") n.style.cssText = v;
    else n.setAttribute(k, v);
  }
  n.append(...children.filter((c) => c != null && c !== false));
  return n;
}

/* ───────────────────────── navigation ───────────────────────── */

function show(screen, push = true) {
  if ((screen === "select" || screen === "result") && !state.image) screen = "home";
  if (screen === "result" && !state.result) screen = "select";
  $$(".screen").forEach((s) => (s.hidden = s.dataset.screen !== screen));
  window.scrollTo(0, 0);
  if (push && history.state?.screen !== screen) history.pushState({ screen }, "");
}

window.addEventListener("popstate", (e) => {
  const screen = e.state?.screen || "home";
  if (screen === "loading") history.back();
  else show(screen, false);
});

/* ───────────────────────── age ───────────────────────── */

function setAge(m, save = true) {
  state.age = Math.max(0, Math.min(MAX_AGE, m));
  const st = stageFor(state.age);
  $("#ageRange").value = state.age;
  $("#ageValue").textContent = formatAge(state.age);
  $("#ageChip").textContent = formatAge(state.age);
  $("#stageName").textContent = st.label;
  $("#stageSummary").textContent = `${st.title}：${st.summary}`;
  if (save) storage.set(AGE_KEY, String(state.age));
}

/* ───────────────────────── image input ───────────────────────── */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("無法讀取這張照片"));
    img.src = src;
  });
}

async function useImage(src, revoke = false) {
  try {
    const img = await loadImage(src);
    const s = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    state.image = c;
    state.selection = null;
    state.result = null;
    state.boxes = [];
    show("select");
    drawSelect();
    runDetect();
  } catch (e) {
    toast(e.message);
  } finally {
    if (revoke) URL.revokeObjectURL(src);
  }
}

function onFile(e) {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  if (!f.type.startsWith("image/")) return toast("請選擇照片檔");
  useImage(URL.createObjectURL(f), true);
}

/* ───────────────────────── select screen ───────────────────────── */

async function runDetect() {
  const status = $("#detectStatus");
  status.hidden = false;
  status.textContent = "尋找物件中…";
  try {
    const res = await api.detect(state.image);
    setMock(res.mock);
    state.boxes = res.boxes || [];
    if (state.boxes.length) {
      const b = state.boxes[0];
      state.selection = { type: "box", x: b.x, y: b.y, w: b.w, h: b.h, label: b.label };
      $("#selectHint").textContent = `找到 ${state.boxes.length} 個物件，點選要分析的那一個；沒框到的話直接點物件。`;
    } else {
      $("#selectHint").textContent = state.mock
        ? "點一下要分析的物件，圓圈範圍內的顏色會被分析。"
        : "沒有自動找到物件，請直接點一下要分析的物件。";
    }
  } catch (e) {
    toast(e.message);
  } finally {
    status.hidden = true;
    $("#sizeControl").hidden = !state.mock;
    $("#analyzeBtn").disabled = !state.selection;
    drawSelect();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}

function drawSelect() {
  const cv = $("#selectCanvas"), img = state.image;
  if (!img) return;
  cv.width = img.width;
  cv.height = img.height;
  const ctx = cv.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const W = cv.width, H = cv.height, u = Math.max(W, H) / 400;
  const sel = state.selection;

  // dim everything outside the selection
  if (sel && (sel.type === "box" || state.mock)) {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,.35)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    if (sel.type === "box") ctx.rect(sel.x * W, sel.y * H, sel.w * W, sel.h * H);
    else ctx.arc(sel.x * W, sel.y * H, sel.r * Math.min(W, H), 0, Math.PI * 2);
    ctx.fill("evenodd");
    ctx.restore();
  }

  ctx.lineWidth = 2 * u;
  ctx.font = `${7 * u}px system-ui, sans-serif`;
  for (const b of state.boxes) {
    const active = sel?.type === "box" && sel.x === b.x && sel.y === b.y;
    ctx.strokeStyle = active ? "#FF6F45" : "rgba(255,255,255,.9)";
    roundRect(ctx, b.x * W, b.y * H, b.w * W, b.h * H, 4 * u);
    ctx.stroke();
    if (b.label) {
      const tw = ctx.measureText(b.label).width + 8 * u;
      ctx.fillStyle = active ? "#FF6F45" : "rgba(0,0,0,.6)";
      ctx.fillRect(b.x * W, b.y * H - 11 * u, tw, 11 * u);
      ctx.fillStyle = "#fff";
      ctx.fillText(b.label, b.x * W + 4 * u, b.y * H - 3 * u);
    }
  }

  if (sel?.type === "point") {
    const x = sel.x * W, y = sel.y * H;
    if (state.mock) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2.5 * u;
      ctx.setLineDash([6 * u, 4 * u]);
      ctx.beginPath();
      ctx.arc(x, y, sel.r * Math.min(W, H), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = "#FF6F45";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.arc(x, y, 6 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function onSelectTap(e) {
  const rect = $("#selectCanvas").getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  const hit = state.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  state.selection = hit
    ? { type: "box", x: hit.x, y: hit.y, w: hit.w, h: hit.h, label: hit.label }
    : { type: "point", x, y, r: state.size };
  $("#analyzeBtn").disabled = false;
  drawSelect();
}

function setSize(btn) {
  state.size = parseFloat(btn.dataset.size);
  $$("#sizeControl button").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
  if (state.selection?.type === "point") state.selection.r = state.size;
  drawSelect();
}

/* ───────────────────────── analysis ───────────────────────── */

async function runAnalyze() {
  show("loading");
  const steps = $$("#loadingSteps li");
  steps.forEach((li) => li.classList.remove("active", "done"));
  let i = 0;
  steps[0].classList.add("active");
  const ticker = setInterval(() => {
    if (i < steps.length - 1) {
      steps[i].classList.replace("active", "done");
      steps[++i].classList.add("active");
    }
  }, 450);

  try {
    const [res] = await Promise.all([
      api.analyze(state.image, state.selection, state.age, state.config),
      wait(1500),
    ]);
    setMock(res.mock);
    state.result = res;
    state.babyAge = state.age;
    clearInterval(ticker);
    steps.forEach((li) => li.classList.replace("active", "done"));
    await wait(200);
    renderResult();
    history.replaceState({ screen: "result" }, "");
    show("result", false);
  } catch (e) {
    clearInterval(ticker);
    history.back();
    toast(e.message || "分析失敗，請再試一次");
  }
}

/* ───────────────────────── result screen ───────────────────────── */

/** Reminder cards for a stage: rules from stages.json whose condition was detected. */
function findingsFor(stage, conditions) {
  return state.config.rules.filter((r) => r.stage === stage.id && conditions.includes(r.condition));
}

function renderResult() {
  const r = state.result;
  const st = stageFor(state.age);
  const level = r.visibility[st.id] || "mid";

  $("#resultHero").className = `card result-hero lvl-${level}`;
  $("#visAge").textContent = `對 ${formatAge(state.age)}（${st.label}）的孩子`;
  $("#visLevel span").textContent = VIS[level].label;
  $("#visHint").textContent = VIS[level].hint;
  renderFindings(st, r.conditions);

  drawThumb();
  renderStageStrip(st, r.visibility);
  renderColors(r.colors);
  renderSuggestions(r, level);
  renderMilestone(st);
  renderFeatures(r);
  renderBabyChips();
  renderBabyView();
}

function renderFindings(stage, conditions) {
  const ul = $("#findings");
  ul.innerHTML = "";
  const list = findingsFor(stage, conditions);
  for (const f of list) {
    ul.append(el("li", { class: `finding ${f.level}` },
      el("span", { class: "icon", "aria-hidden": "true" }, FINDING_ICON[f.level] || "i"),
      el("div", {}, el("b", {}, f.title), el("p", {}, f.text), el("small", {}, `出處：${f.source}`))));
  }
  if (!list.length) {
    const hasRules = state.config.rules.some((x) => x.stage === stage.id);
    const text = hasRules
      ? "這個物品沒有觸發此階段的提醒。"
      : "研究資料目前沒有提供這個年齡階段的色彩提醒。";
    ul.append(el("li", { class: "finding" },
      el("span", { class: "icon", "aria-hidden": "true" }, "i"), el("div", {}, el("p", {}, text))));
  }
}

function renderStageStrip(current, visibility) {
  const ol = $("#stageStrip");
  ol.innerHTML = "";
  for (const s of state.config.stages) {
    const lvl = visibility[s.id] || "mid";
    ol.append(el("li", {
      class: `lvl-${lvl}${s.id === current.id ? " current" : ""}`,
      title: `${s.label}：${VIS[lvl].label}`,
      "aria-label": `${s.label}：${VIS[lvl].label}${s.id === current.id ? "（目前年齡）" : ""}`,
    }, el("i", { "aria-hidden": "true" }), s.label));
  }
}

function drawThumb() {
  const cv = $("#resultThumb"), img = state.image, sel = state.result.mask || state.selection;
  const W = img.width, H = img.height, m = Math.min(W, H);
  let cx, cy, size;
  if (sel.type === "box") {
    cx = (sel.x + sel.w / 2) * W; cy = (sel.y + sel.h / 2) * H;
    size = Math.max(sel.w * W, sel.h * H) * 1.25;
  } else if (sel.type === "point") {
    cx = sel.x * W; cy = sel.y * H; size = (sel.r || 0.25) * m * 2.6;
  } else {
    cx = W / 2; cy = H / 2; size = m;
  }
  size = Math.min(size, m);
  const sx = Math.max(0, Math.min(W - size, cx - size / 2));
  const sy = Math.max(0, Math.min(H - size, cy - size / 2));
  cv.width = cv.height = 240;
  const ctx = cv.getContext("2d");
  ctx.drawImage(img, sx, sy, size, size, 0, 0, 240, 240);
  const k = 240 / size;
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 5]);
  if (sel.type === "box") {
    ctx.strokeRect((sel.x * W - sx) * k, (sel.y * H - sy) * k, sel.w * W * k, sel.h * H * k);
  } else if (sel.type === "point" && state.result.mock) {
    ctx.beginPath();
    ctx.arc((cx - sx) * k, (cy - sy) * k, sel.r * m * k, 0, Math.PI * 2);
    ctx.stroke();
  } else if (sel.type === "png") {
    loadImage(sel.data).then((mask) => {
      ctx.globalAlpha = 0.35;
      ctx.drawImage(mask, sx * mask.width / W, sy * mask.height / H, size * mask.width / W, size * mask.height / H, 0, 0, 240, 240);
      ctx.globalAlpha = 1;
    });
  }
}

function renderColors(colors) {
  const ul = $("#colorList");
  ul.innerHTML = "";
  const showInfant = state.age >= 3; // research: colour categorisation emerges around 3–4 months
  for (const c of colors) {
    const pct = Math.round(c.ratio * 100);
    ul.append(el("li", {},
      el("span", { class: "swatch", style: `background:${c.hex}` }),
      el("div", { class: "color-meta" },
        el("b", {}, c.name,
          el("span", { class: `chroma-tag ${c.chroma_level}` }, CHROMA_TAG[c.chroma_level]),
          showInfant && c.infant_category && el("span", { class: "infant-tag", title: "4–6 個月起，嬰兒會把顏色歸為藍、紅、黃、綠、紫五類" }, `寶寶色類：${c.infant_category}`)),
        el("div", { class: "bar" }, el("i", { style: `width:${pct}%;background:${c.hex}` }))),
      el("span", { class: "color-pct" }, `${pct}%`)));
  }
}

function renderSuggestions(r, level) {
  const good = level === "high";
  $("#suggestTitle").textContent = good ? "也可以搭配" : "建議搭配這些顏色";
  $("#suggestText").textContent = good
    ? "這件物品已經很明顯，再搭配下面的顏色可以讓環境更豐富。"
    : "把這些顏色的物品放在旁邊，可以補足色彩與明暗對比。";
  const ul = $("#suggestList");
  ul.innerHTML = "";
  for (const s of r.suggestions) {
    ul.append(el("li", {},
      el("span", { class: `swatch${s.pattern ? " pattern" : ""}`, style: s.pattern ? "" : `background:${s.hex}` }),
      s.name));
  }
}

function fillList(ul, items) {
  ul.innerHTML = "";
  items.forEach((t) => ul.append(el("li", {}, t)));
}

function renderMilestone(st) {
  $("#milestoneTitle").textContent = st.title;
  $("#milestoneStage").textContent = st.label;
  fillList($("#milestoneColor"), st.color_vision);
  fillList($("#milestoneWorld"), st.world);
  $("#milestoneWorldWrap").hidden = !st.world.length;
  $("#milestoneTip").hidden = !st.example;
  $("#milestoneTip").textContent = st.example ? `生活舉例：${st.example}` : "";
}

function renderFeatures(r) {
  const f = r.features;
  const T = state.config.thresholds;
  const de = r.mock ? "ΔE00（示範模式：未做分割）" : "ΔE00（CIEDE2000）";
  const rows = [
    ["主要彩度", `物件中最鮮豔的 20% 達到的 CIELAB chroma；< ${T.low_chroma} 對嬰幼兒視為低彩度（大人約 < ${T.adult_neutral} 才看成無彩色）`, f.chroma_main.toFixed(1)],
    ["平均彩度", "選取範圍內所有像素", f.chroma_mean.toFixed(1)],
    ["高彩度像素比例", "彩度 > 30 的面積", `${Math.round(f.high_chroma_ratio * 100)}%`],
    ["主要顏色數", "佔面積 5% 以上的顏色", f.n_colors],
    ["與背景的色差", de, f.object_bg_delta_e.toFixed(1)],
    ["與背景的亮度對比", "WCAG contrast ratio", `${f.contrast_ratio.toFixed(2)} : 1`],
  ];
  const conds = r.conditions.map((c) => state.config.conditions[c]).join("、") || "無";
  $("#featureTable").innerHTML = "";
  for (const [k, d, v] of rows) {
    $("#featureTable").append(el("tr", {}, el("th", {}, k, el("small", {}, d)), el("td", {}, String(v))));
  }
  $("#featureTable").append(el("tr", {}, el("th", {}, "偵測到的條件", el("small", {}, "對應研究資料的提醒規則")), el("td", {}, conds)));
  $("#featureNote").textContent = r.mock
    ? "示範模式：數值由瀏覽器估算（未做物件分割與白平衡校正），僅供介面展示。"
    : "數值由伺服器在白平衡校正後、只用物件遮罩內的像素計算。";
}

function babyChipLabel(m) {
  return m === 0 ? "新生兒" : formatAge(m);
}

function renderBabyChips() {
  const opts = [...new Set([0, 1, 3, 6, 12, state.age])].sort((a, b) => a - b);
  const wrap = $("#babyAgeChips");
  wrap.innerHTML = "";
  for (const m of opts) {
    const btn = el("button", { role: "radio", "aria-checked": String(m === state.babyAge) }, babyChipLabel(m));
    btn.addEventListener("click", () => {
      state.babyAge = m;
      $$("button", wrap).forEach((x) => x.setAttribute("aria-checked", String(x === btn)));
      renderBabyView();
    });
    wrap.append(btn);
  }
}

async function renderBabyView() {
  const adult = $("#cmpAdult"), baby = $("#cmpBaby");
  adult.width = state.image.width;
  adult.height = state.image.height;
  adult.getContext("2d").drawImage(state.image, 0, 0);
  $("#cmpBabyLabel").textContent = babyChipLabel(state.babyAge);
  const near = state.babyAge <= 1 ? "新生兒看得最清楚的距離約為眼前 20～30 公分。" : "";
  $("#babyCaption").textContent =
    `${near}依研究資料的視力、紅綠／藍黃辨色發展與彩度敏感度示意，部分參數為推估，非醫學檢測。`;
  try {
    await api.babyView(state.image, state.babyAge, state.config, baby);
  } catch (e) {
    toast(e.message);
  }
}

function onCompare(e) {
  const v = e.target.value;
  $("#cmpBaby").style.clipPath = `inset(0 ${100 - v}% 0 0)`;
  $(".compare-handle").style.left = `${v}%`;
}

/* ───────────────────────── mode badge ───────────────────────── */

function setMock(mock) {
  state.mock = mock;
  $("#modeBadge").hidden = !mock;
}

/* ───────────────────────── init ───────────────────────── */

async function init() {
  try {
    state.config = await (await fetch("data/stages.json", { cache: "no-cache" })).json();
  } catch {
    toast("無法載入設定檔 data/stages.json");
    return;
  }
  const saved = parseInt(storage.get(AGE_KEY), 10);
  setAge(Number.isFinite(saved) ? saved : 6, false);
  history.replaceState({ screen: "home" }, "");

  $("#ageRange").addEventListener("input", (e) => setAge(parseInt(e.target.value, 10)));
  $("#ageMinus").addEventListener("click", () => setAge(state.age - 1));
  $("#agePlus").addEventListener("click", () => setAge(state.age + 1));
  $("#fileCamera").addEventListener("change", onFile);
  $("#fileAlbum").addEventListener("change", onFile);
  $$("[data-sample]").forEach((b) => b.addEventListener("click", () => useImage(b.dataset.sample)));
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => show(b.dataset.go)));
  $("#selectCanvas").addEventListener("click", onSelectTap);
  $$("#sizeControl button").forEach((b) => b.addEventListener("click", () => setSize(b)));
  $("#analyzeBtn").addEventListener("click", runAnalyze);
  $("#rescanBtn").addEventListener("click", () => $("#fileCamera").click());
  $("#compareRange").addEventListener("input", onCompare);
  $("#modeBadge").addEventListener("click", () =>
    toast("示範模式：後端分析功能尚未完成，目前結果由瀏覽器估算，僅供介面展示。", 5000));

  const h = await api.health();
  if (!h) setMock(true);
}

init();
