// Room assessment: the server cuts every object out of a room photo (YOLO-World + MobileSAM),
// analyses each one, and summarises the room. This module draws the segmentation overlay,
// lets the user tap objects (details) or empty spots (add a missed object), and renders the report.

import * as api from "./api.js";
import { createBabyView } from "./babyview.js";
import { createOverlay, reducedMotion, revealResult } from "./motion.js";
import {
  $, $$, el, cssPx, VIS, LEVEL_COLORS, MARK, CHROMA_TAG, formatAge, stageFor, toast, findingItem, renderStageStrip,
  renderColorList, renderSuggestionList, setLoadingSteps, runLoadingSteps, loadImage, loadLabels, findOutline, toCanvas, wait,
} from "./ui.js";

const MAX_SIDE = 1600;
const CATEGORIES = ["紅", "黃", "綠", "藍", "紫"];
const CAT_HEX = { 紅: "#D7263D", 黃: "#F4C20D", 綠: "#2BA84A", 藍: "#1B6CA8", 紫: "#7A3CAA" };
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function initRoom({ state, show, showLoading, getConfig, setMock }) {
  const room = { image: null, work: null, points: [], result: null, labels: null, selected: null, mode: "level" };
  const baby = createBabyView($("#roomBaby"), getConfig);
  let roomRun = 0;
  let taps = room.points;
  const box = $("#objSheet");
  const oneColumn = matchMedia("(max-width: 959px)");
  let restY = null; // where the page was before it made room for the sheet

  /* ───────── run analysis ───────── */

  async function start(src, revoke = false) {
    const run = ++roomRun;
    taps = room.points;
    $("#roomStatus").hidden = true;
    let image;
    try {
      image = toCanvas(await loadImage(src), MAX_SIDE);
    } catch (e) {
      return toast(e.message);
    } finally {
      if (revoke) URL.revokeObjectURL(src);
    }
    if (run !== roomRun) return;
    setLoadingSteps(["偵測家具與玩具", "切出每件物品", "分析每件物品的顏色", "整理房間報告"]);
    const stale = showLoading(image);
    const stop = runLoadingSteps();
    try {
      const [res] = await Promise.all([analyze(image, []), wait(1200)]);
      if (stale()) return stop(false);
      stop();
      room.selected = null;
      apply(res, image, []);
      history.replaceState({ ...history.state, screen: "room" }, "");
      show("room", false);
      revealResult($('[data-screen="room"]'));
    } catch (e) {
      stop(false);
      if (stale()) return;
      history.back();
      toast(e.message || "分析失敗，請再試一次");
    }
  }

  /** Re-run with the current taps (stays on the room screen). */
  async function rerun(points, message) {
    const run = ++roomRun;
    const image = room.image;
    taps = points;
    const status = $("#roomStatus");
    status.textContent = message;
    status.hidden = false;
    try {
      const res = await analyze(image, points);
      if (run === roomRun) apply(res, image, points);
    } catch (e) {
      if (run !== roomRun) return;
      taps = room.points;
      toast(e.message);
    } finally {
      if (run === roomRun) status.hidden = true;
    }
  }

  async function analyze(image, points) {
    const res = await api.room(image, state.age, points, getConfig());
    if (res.labels) return res; // demo mode hands over the label map directly
    ({ data: res.labels } = await loadLabels(res.label_map));
    return res;
  }

  function apply(res, image, points) {
    Object.assign(room, { image, points, result: res, labels: res.labels });
    state.roomResult = res;
    setMock(!!res.mock);
    const W = res.width, H = res.height;
    room.work = el("canvas", { width: W, height: H });
    room.work.getContext("2d").drawImage(room.image, 0, 0, W, H);
    if (room.selected && !res.objects.some((o) => o.id === room.selected)) {
      room.selected = null;
      sheet.shut();
    }
    render();
  }

  /* ───────── overlay ───────── */

  const outlines = new WeakMap(); // label map -> its outline, so a tap does not search every pixel again

  function drawOverlay() {
    const res = room.result, W = res.width, H = res.height, L = room.labels;
    const cv = $("#roomCanvas");
    cv.width = W;
    cv.height = H;
    if (!cv.clientWidth) return;
    const ctx = cv.getContext("2d");
    ctx.drawImage(room.work, 0, 0);
    const img = ctx.getImageData(0, 0, W, H), d = img.data;
    const stage = stageFor(getConfig(), state.age);
    const tint = { 0: null };
    for (const o of res.objects) tint[o.id] = hexToRgb(LEVEL_COLORS[o.visibility[stage.id]]);
    // Objects keep their true colours (this is a colour app); the visibility level is shown as a
    // coloured outline, and the background is dimmed so the objects stand out.
    const sel = room.selected, levelMode = room.mode === "level";
    const R = Math.max(2, Math.round(Math.max(W, H) / 400)); // outline thickness
    const WHITE = [255, 255, 255];
    if (!outlines.has(L)) outlines.set(L, findOutline(L, W, H, R));
    const outline = outlines.get(L);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x, id = L[i], p = i * 4;
        if (id) {
          if (outline[i]) { // object boundary
            const c = levelMode ? tint[id] : WHITE;
            d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2];
            continue;
          }
        }
        const dim = sel ? id !== sel : levelMode && !id;
        if (dim) {
          const k = sel ? 0.35 : 0.55;
          d[p] *= k; d[p + 1] *= k; d[p + 2] *= k;
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    const r = Math.max(Math.max(W, H) / 48, 11 * cssPx(cv));
    ctx.font = `700 ${r * 1.1}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const o of res.objects) {
      const x = o.centroid[0] * W, y = o.centroid[1] * H;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = LEVEL_COLORS[o.visibility[stage.id]];
      ctx.fill();
      ctx.lineWidth = r / 5;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.fillText(String(o.id), x, y + r * 0.05);
    }
    for (const [px, py] of room.points) {
      ctx.beginPath();
      ctx.arc(px * W, py * H, r / 3, 0, Math.PI * 2);
      ctx.fillStyle = MARK;
      ctx.fill();
    }
  }

  function spotAt(e) {
    const rect = $("#roomCanvas").getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    const W = room.result.width, H = room.result.height;
    const inside = x >= 0 && x < 1 && y >= 0 && y < 1;
    return { x, y, id: inside ? room.labels[Math.floor(y * H) * W + Math.floor(x * W)] : 0 };
  }

  function onTap(e) {
    if (!room.result) return;
    const { x, y, id } = spotAt(e);
    if (id) {
      select(id === room.selected && !oneColumn.matches ? null : id, true);
    } else {
      rerun([...taps, [x, y]], "切出你點選的物件…");
    }
  }

  function select(id, fromCanvas = false) {
    room.selected = id;
    drawOverlay();
    $$("#roomObjects details").forEach((d) => {
      const mine = Number(d.dataset.id) === id;
      d.classList.toggle("selected", mine);
      if (mine && fromCanvas && !oneColumn.matches) {
        d.open = true;
        d.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
    if (id && fromCanvas && oneColumn.matches) openSheet(room.result.objects.find((o) => o.id === id));
  }

  /* ───────── object sheet (one-column screens) ───────── */

  const glideTo = (top) => window.scrollTo({ top, behavior: reducedMotion.matches ? "instant" : "smooth" });

  function settle() {
    select(null);
    if (restY !== null) glideTo(restY);
    restY = null;
  }

  const sheet = createOverlay(box, { translate: "0 100%" }, {
    ms: 320,
    onLeave: settle,
    onOutside(e) {
      const { id } = spotAt(e);
      if (id && id !== room.selected) select(id, true);
      else sheet.close();
    },
  });

  function openSheet(o) {
    const cfg = getConfig(), stage = stageFor(cfg, state.age);
    box.className = `obj-sheet lvl-${o.visibility[stage.id]}`;
    $(".obj-top", box).replaceChildren(...sheetHead(o, stage));
    $(".obj-body", box).replaceWith(sheetBody(o, stage, cfg));
    if (box.open) return;
    sheet.open();
    const photo = $("#roomCanvas").getBoundingClientRect();
    const hidden = photo.bottom + 12 - (window.innerHeight - box.offsetHeight);
    const covered = Math.min(hidden, photo.top + o.bbox[1] * photo.height - 72); // the object stays below the top buttons
    if (covered <= 0) return;
    restY = window.scrollY;
    glideTo(restY + covered);
  }

  function initSheet() {
    let drag = null;
    const grip = $(".obj-top", box);
    grip.addEventListener("pointerdown", (e) => {
      if (drag) return;
      drag = { y: e.clientY, at: e.timeStamp, by: 0 };
      grip.setPointerCapture(e.pointerId);
      box.style.transition = "none";
    });
    grip.addEventListener("pointermove", (e) => {
      if (!drag) return;
      drag.by = Math.max(0, e.clientY - drag.y);
      box.style.translate = `0 ${drag.by}px`;
    });
    const drop = (e) => {
      if (!drag) return;
      const flick = drag.by > 24 && drag.by / (e.timeStamp - drag.at) > .4;
      box.style.transition = "";
      if (drag.by > 100 || flick) sheet.close();
      else box.style.translate = "";
      drag = null;
    };
    grip.addEventListener("pointerup", drop);
    grip.addEventListener("pointercancel", drop);
  }

  /* ───────── report ───────── */

  function roomFindings(res, stage, cfg) {
    const objs = res.objects, r = res.room, out = [];
    if (!objs.length) {
      return [{ level: "info", text: "沒有偵測到物件。點一下照片上的家具或玩具，就能把它加入分析。" }];
    }
    const ruleFor = (...conds) => cfg.rules.find((x) => x.stage === stage.id && conds.includes(x.condition));

    if (r.low_chroma_share_objects >= 0.5) {
      const rule = ruleFor("low_chroma");
      out.push({
        level: "notice", title: "大部分物品是低彩度",
        text: `房間裡約 ${Math.round(r.low_chroma_share_objects * 100)}% 的物品面積屬於低彩度。${rule ? rule.text : ""}`,
        source: rule ? rule.source : "本工具量測",
      });
    }

    const present = CATEGORIES.filter((c) => (r.infant_categories[c] || 0) >= 0.02);
    if (state.age >= 3) {
      if (present.length < 3) {
        out.push({
          level: "notice", title: "寶寶能分類的色類偏少",
          text: `目前房間裡有${present.length ? `「${present.join("、")}」` : "的色類很少"}。嬰兒約 4–6 個月起會把顏色歸為紅、黃、綠、藍、紫五類，可補充其他色類的物品。`,
          source: "Skelton et al., 2022",
        });
      } else {
        out.push({ level: "positive", title: "色類豐富", text: `房間裡有 ${present.join("、")} 等 ${present.length} 個寶寶能分類的色類。`, source: "Skelton et al., 2022" });
      }
    } else if (r.vivid_share_objects < 0.2) {
      out.push({
        level: "notice", title: "鮮豔的大面積色彩較少",
        text: "新生兒對大面積、高彩度的顏色較容易產生反應；相較於藍色，對紅色的反應較明顯。",
        source: "Skelton et al., 2022",
      });
    } else {
      out.push({ level: "positive", title: "有大面積的鮮豔色彩", text: "新生兒對大面積、高彩度的顏色較容易產生反應。", source: "Skelton et al., 2022" });
    }

    const blend = objs.filter((o) => o.visibility[stage.id] !== "high"
      && (o.conditions.includes("low_bg_contrast") || o.conditions.includes("close_low_chroma")));
    if (blend.length) {
      const rule = ruleFor("low_bg_contrast", "close_low_chroma");
      out.push({
        level: "notice", title: `${blend.length} 件物品和周圍顏色相近`,
        text: `${blend.map((o) => `#${o.id} ${o.label}`).join("、")} 與周圍的色差與明暗對比都小，較不容易從環境中被區分出來。${rule ? rule.text : ""}`,
        source: rule ? rule.source : "本工具量測",
      });
    }
    return out;
  }

  function renderPalette(palette) {
    const bar = $("#roomPalette"), legend = $("#roomPaletteLegend");
    bar.innerHTML = "";
    legend.innerHTML = "";
    for (const p of palette) {
      bar.append(el("i", { style: `flex:${p.ratio * 100};background:${p.hex}`, title: `${p.name} ${Math.round(p.ratio * 100)}%` }));
      legend.append(el("li", {},
        el("span", { class: "dot", style: `background:${p.hex}` }),
        `${p.name} ${Math.round(p.ratio * 100)}%`,
        el("span", { class: `chroma-tag ${p.chroma_level}` }, CHROMA_TAG[p.chroma_level])));
    }
  }

  function renderCategories(shares) {
    const row = $("#roomCats");
    row.innerHTML = "";
    for (const c of CATEGORIES) {
      const v = shares[c] || 0, on = v >= 0.02;
      row.append(el("li", { class: on ? "on" : "off", "aria-label": `${c}：${on ? `佔 ${Math.round(v * 100)}%` : "沒有"}` },
        el("span", { class: "cat-dot", style: on ? `background:${CAT_HEX[c]}` : `border-color:${CAT_HEX[c]}` }),
        el("b", {}, c), el("small", {}, on ? `${Math.round(v * 100)}%` : "無")));
    }
  }

  function objectThumb(o, N = 96) {
    const res = room.result, W = res.width, H = res.height;
    const [bx, by, bw, bh] = o.bbox;
    const size = Math.min(Math.max(bw * W, bh * H) * 1.15, Math.max(W, H));
    const cx = (bx + bw / 2) * W, cy = (by + bh / 2) * H;
    const sx = Math.max(0, Math.min(W - size, cx - size / 2)), sy = Math.max(0, Math.min(H - size, cy - size / 2));
    const cv = el("canvas", { width: N, height: N, class: "obj-thumb", "aria-hidden": "true" });
    const ctx = cv.getContext("2d");
    ctx.drawImage(room.work, sx, sy, size, size, 0, 0, N, N);
    const img = ctx.getImageData(0, 0, N, N), d = img.data;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const px = Math.floor(sx + (x / N) * size), py = Math.floor(sy + (y / N) * size);
        if (px >= W || py >= H || room.labels[py * W + px] !== o.id) {
          const p = (y * N + x) * 4;
          d[p] = d[p] * 0.3 + 255 * 0.7; d[p + 1] = d[p + 1] * 0.3 + 255 * 0.7; d[p + 2] = d[p + 2] * 0.3 + 255 * 0.7;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  function objectHead(o, stage) {
    return [
      el("span", { class: "obj-num" }, String(o.id)),
      objectThumb(o),
      el("div", { class: "obj-head" },
        el("b", {}, o.label),
        el("span", { class: "obj-level" }, el("i", { class: "vis-dot", "aria-hidden": "true" }), VIS[o.visibility[stage.id]].label),
        el("span", { class: "obj-swatches", "aria-hidden": "true" },
          ...o.colors.slice(0, 4).map((c) => el("i", { style: `background:${c.hex}` }))),
        o.source === "tap" && el("small", { class: "muted" }, "點選加入")),
    ];
  }

  function sheetHead(o, stage) {
    return [
      objectThumb(o, 264),
      el("div", {},
        el("small", {}, `${formatAge(state.age)}寶寶看「${o.label}」`),
        el("strong", { class: "vis-level" }, el("i", { class: "vis-dot", "aria-hidden": "true" }), VIS[o.visibility[stage.id]].label)),
    ];
  }

  function sheetBody(o, stage, cfg) {
    return el("div", { class: "obj-body" },
      el("p", {}, VIS[o.visibility[stage.id]].hint),
      el("ul", { class: "sheet-colors" }, ...o.colors.filter((c) => c.ratio >= .05).map((c) =>
        el("li", { style: `--c:${c.hex};--f:${c.ratio * 100}` }, el("b", {}, c.name), el("small", {}, `${Math.round(c.ratio * 100)}%`)))),
      el("details", { class: "disclosure" }, el("summary", {}, "詳細數據"), ...objectBody(o, stage, cfg).childNodes));
  }

  function objectBody(o, stage, cfg) {
    const rules = cfg.rules.filter((r) => r.stage === stage.id && o.conditions.includes(r.condition));
    const colors = el("ul", { class: "color-list" });
    renderColorList(colors, o.colors, state.age);
    const f = o.features;
    return el("div", { class: "obj-body" },
      colors,
      rules.length ? el("ul", { class: "findings" }, ...rules.map(findingItem)) : null,
      el("p", { class: "muted small" },
        `主要彩度 ${f.chroma_main.toFixed(1)}・與周圍色差 ΔE00 ${f.object_bg_delta_e.toFixed(1)}・亮度對比 ${f.contrast_ratio.toFixed(2)}:1・佔畫面 ${Math.round(f.area_ratio * 100)}%`));
  }

  function renderObjects(objs, stage, cfg) {
    const ul = $("#roomObjects");
    ul.innerHTML = "";
    $("#roomObjTitle").textContent = `物件（${objs.length}）`;
    for (const o of objs) {
      const det = el("details", { class: `obj lvl-${o.visibility[stage.id]}`, "data-id": String(o.id) },
        el("summary", {}, ...objectHead(o, stage)), objectBody(o, stage, cfg));
      det.addEventListener("toggle", () => {
        if (det.open) select(o.id);
        else if (room.selected === o.id) select(null);
      });
      ul.append(det);
    }
  }

  function render() {
    room.age = state.age;
    const res = room.result, cfg = getConfig(), stage = stageFor(cfg, state.age), r = res.room;
    const lvl = r.visibility[stage.id];
    $("#roomSummary").className = `panel verdict lvl-${lvl}`;
    $("#roomAge").textContent = `對 ${formatAge(state.age)}（${stage.label}）的孩子，這個房間`;
    $("#roomLevel span").textContent = `整體${VIS[lvl].label}`;
    const counts = $("#roomCounts");
    counts.innerHTML = "";
    for (const k of ["high", "mid", "low"]) {
      counts.append(el("span", { class: `count lvl-${k}` }, el("i", { "aria-hidden": "true" }), `${VIS[k].label} ${r.level_counts[k]} 件`));
    }
    const fl = $("#roomFindings");
    fl.innerHTML = "";
    roomFindings(res, stage, cfg).forEach((f) => fl.append(findingItem(f)));

    $("#roomHint").textContent = (res.mock ? "示範模式：物品是依顏色切出的色塊，不是辨識出來的物件。" : "") + (res.objects.length
      ? `找到 ${res.objects.length} 件物品。沒找到的，點照片加入。`
      : "沒有自動找到物品，點一下照片上的家具或玩具即可加入。");
    $("#roomClearPoints").hidden = !room.points.length;

    renderPalette(r.palette);
    renderCategories(r.infant_categories);
    $("#roomCatsCard").hidden = state.age < 3;
    renderStageStrip($("#roomStrip"), cfg.stages, r.visibility, stage.id);
    renderObjects(res.objects, stage, cfg);
    renderSuggestionList($("#roomSuggest"), res.suggestions);
    $("#roomSuggestCard").hidden = !res.suggestions.length;
    drawOverlay();
    baby.render(room.work, state.age);
    resetAdvice();
  }

  /* ───────── AI advice (VLM container) ───────── */

  let adviceInfo = null; // /api/advice/health result, or null when the service is not running

  async function refreshAdviceInfo() {
    adviceInfo = await api.adviceHealth();
    const card = $("#roomAdviceCard");
    card.hidden = !adviceInfo;
    if (!adviceInfo) return;
    $("#adviceMode").textContent = adviceInfo.mode === "agy" ? "Gemini" : "本地模型";
    $("#adviceNotice").textContent = adviceInfo.external
      ? "按下後，這張照片和分析結果會傳送到 Google Gemini 產生建議。AI 建議僅供參考，可能有錯誤。"
      : "由伺服器上的視覺語言模型產生，照片不會傳到外部。AI 建議僅供參考，可能有錯誤。";
    if (adviceInfo.error && !adviceInfo.loading) {
      setAdviceStatus(`AI 建議目前無法使用：${adviceInfo.error}`);
      $("#adviceBtn").disabled = true;
    } else if (!adviceInfo.ready) {
      setAdviceStatus("模型載入中，第一次可能需要幾分鐘…");
    }
  }

  function setAdviceStatus(text) {
    const s = $("#adviceStatus");
    s.textContent = text || "";
    s.hidden = !text;
  }

  /** Compact, measured facts for the model (colour judgments come from our CIELAB analysis). */
  function adviceContext() {
    const res = room.result, cfg = getConfig(), st = stageFor(cfg, state.age), r = res.room;
    const present = CATEGORIES.filter((c) => (r.infant_categories[c] || 0) >= 0.02);
    return {
      age: formatAge(state.age),
      stage: { label: st.label, title: st.title, summary: st.summary, example: st.example },
      room: {
        level: VIS[r.visibility[st.id]].label,
        low_chroma_share: r.low_chroma_share_objects,
        categories_present: present,
        categories_missing: CATEGORIES.filter((c) => !present.includes(c)),
        palette: r.palette.map((p) => `${p.name} ${Math.round(p.ratio * 100)}%（${CHROMA_TAG[p.chroma_level]}）`),
      },
      objects: res.objects.map((o) => ({
        id: o.id,
        label: o.label,
        level: VIS[o.visibility[st.id]].label,
        colors: o.colors.slice(0, 4).map((c) => `${c.name}（${CHROMA_TAG[c.chroma_level]}）`),
        notes: o.conditions.map((c) => cfg.conditions[c]).filter(Boolean),
      })),
      rules: cfg.rules.filter((x) => x.stage === st.id).map(({ title, text, source }) => ({ title, text, source })),
    };
  }

  function resetAdvice() {
    $("#adviceResult").hidden = true;
    $("#adviceBtn").hidden = false;
    $("#adviceBtn").disabled = !!(adviceInfo?.error && !adviceInfo?.loading);
    $("#adviceBtn").textContent = "產生建議";
    if (adviceInfo && !adviceInfo.error) setAdviceStatus("");
  }

  async function runAdvice() {
    const btn = $("#adviceBtn");
    btn.disabled = true;
    const started = Date.now();
    const tick = setInterval(() => {
      setAdviceStatus(`AI 正在看你的房間…（${Math.round((Date.now() - started) / 1000)} 秒）`);
    }, 1000);
    setAdviceStatus("AI 正在看你的房間…");
    try {
      const a = await api.advice(room.work, adviceContext());
      renderAdvice(a);
      setAdviceStatus("");
      btn.textContent = "重新產生";
    } catch (e) {
      setAdviceStatus(e.message);
      refreshAdviceInfo();
    } finally {
      clearInterval(tick);
      btn.disabled = false;
    }
  }

  function objectChips(ids) {
    const objs = room.result.objects;
    return ids.map((id) => objs.find((o) => o.id === id)).filter(Boolean).map((o) => {
      const b = el("button", { class: "obj-chip", type: "button" }, `#${o.id} ${o.label}`);
      b.addEventListener("click", () => {
        select(o.id, true);
        if (!oneColumn.matches) $("#roomCanvas").scrollIntoView({ behavior: "smooth", block: "center" });
      });
      return b;
    });
  }

  function renderAdvice(a) {
    $("#adviceSummary").textContent = a.summary;
    const sl = $("#adviceSuggestions");
    sl.innerHTML = "";
    for (const s of a.suggestions) {
      sl.append(el("li", {}, el("b", {}, s.title), el("p", {}, s.detail),
        s.objects?.length ? el("div", { class: "obj-chips" }, ...objectChips(s.objects)) : null));
    }
    const al = $("#adviceActivities");
    al.innerHTML = "";
    for (const act of a.activities) al.append(el("li", {}, el("b", {}, act.title), el("p", {}, act.detail)));
    $("#adviceActivitiesWrap").hidden = !a.activities.length;
    $("#adviceMeta").textContent = `${a.mode === "agy" ? "Gemini（Antigravity CLI）" : a.model}・${a.elapsed_s} 秒`
      + (a.format_ok ? "" : "・模型沒有照格式回答，以上為原始內容");
    $("#adviceResult").hidden = false;
  }

  /* ───────── wiring ───────── */

  initSheet();
  refreshAdviceInfo();
  $("#adviceBtn").addEventListener("click", runAdvice);

  const onFile = (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!f.type.startsWith("image/")) return toast("請選擇照片檔");
    start(URL.createObjectURL(f), true);
  };
  $("#roomCamera").addEventListener("change", onFile);
  $("#roomAlbum").addEventListener("change", onFile);
  $$("[data-room-sample]").forEach((b) => b.addEventListener("click", () => start(b.dataset.roomSample)));
  $("#roomCanvas").addEventListener("click", onTap);
  new ResizeObserver(() => room.result && drawOverlay()).observe($("#roomCanvas"));
  $("#roomRescan").addEventListener("click", () => $("#roomCamera").click());
  $("#roomClearPoints").addEventListener("click", () => rerun([], "重新分析…"));
  $$("#roomMode button").forEach((b) => b.addEventListener("click", () => {
    room.mode = b.dataset.mode;
    $$("#roomMode button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    drawOverlay();
  }));

  let ageTimer;

  return {
    start,
    ageChanged() {
      clearTimeout(ageTimer);
      ageTimer = setTimeout(render, 150);
    },
    save() {
      restY = room.selected = null;
      sheet.shut();
      return { ...room };
    },
    load(saved) {
      if (saved.result === room.result && room.age === state.age) return;
      Object.assign(room, saved);
      state.roomResult = room.result;
      render();
    },
  };
}
