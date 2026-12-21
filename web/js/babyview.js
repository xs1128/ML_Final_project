// Reusable "baby view vs adult view" comparison widget (drag slider + age chips).
// Markup: <div class="babyview"> .compare (canvas.cmp-adult, canvas.cmp-baby, .compare-handle,
//          .compare-label.left, input[type=range]) + .chips + .baby-caption </div>

import * as api from "./api.js";
import { babyViewMock } from "./mock.js";
import { reducedMotion } from "./motion.js";
import { $, $$, MAX_AGE, el, formatAge, toast } from "./ui.js";

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export function createBabyFrames(photo, rows, out, degrees) {
  const table = rows.filter((row) => row.month <= MAX_AGE);
  const frames = [];
  const frame = (i) => (frames[i] ??= babyViewMock(photo, table[i].month, table, el("canvas"), degrees));
  const ctx = out.getContext("2d");
  out.width = photo.width;
  out.height = photo.height;

  function draw(month) {
    const i = Math.max(1, table.findIndex((row) => row.month >= month));
    const from = table[i - 1].month, mix = (month - from) / (table[i].month - from);
    ctx.globalAlpha = 1;
    ctx.drawImage(frame(i - 1), 0, 0);
    if (!mix) return;
    ctx.globalAlpha = mix;
    ctx.drawImage(frame(i), 0, 0);
  }

  async function prepare() {
    for (let i = 0; i < table.length; i++) {
      frame(i);
      await pause(30);
    }
  }

  return { draw, prepare };
}

const label = (m) => (m === 0 ? "新生兒" : formatAge(m));

export function createBabyView(root, getConfig) {
  const adult = $(".cmp-adult", root), baby = $(".cmp-baby", root);
  const chips = $(".chips", root), caption = $(".baby-caption", root);
  const handle = $(".compare-handle", root), range = $("input[type=range]", root);
  let image = null, month = 0, frames = null, sweeping = 0;

  function split(v) {
    range.value = v;
    baby.style.clipPath = `inset(0 ${100 - v}% 0 0)`;
    handle.style.left = `${v}%`;
  }

  range.addEventListener("input", () => {
    sweeping = 0;
    split(range.value);
  });

  function sweep() {
    if (reducedMotion.matches) return split(50);
    const start = (sweeping = performance.now() + 400);
    const ease = (t) => 1 - (1 - t) ** 3;
    const step = (now) => {
      if (sweeping !== start) return;
      const t = Math.min(1, Math.max(0, now - start) / 2000);
      split(t < .6 ? 100 * ease(t / .6) : 100 - 50 * ease((t - .6) / .4));
      if (t < 1) requestAnimationFrame(step);
    };
    split(0);
    requestAnimationFrame(step);
  }

  function drawAdult() {
    adult.width = image.width;
    adult.height = image.height;
    adult.getContext("2d").drawImage(image, 0, 0);
  }

  async function draw() {
    $(".compare-label.left", root).textContent = label(Math.round(month));
    if (frames) return frames.draw(month);
    drawAdult();
    caption.textContent = "依研究資料推估的示意，非醫學檢測。";
    try {
      await api.babyView(image, month, getConfig(), baby);
    } catch (e) {
      toast(e.message);
    }
  }

  function renderCrop(imageCanvas, age, photoDegrees) {
    month = age;
    if (image !== imageCanvas) {
      image = imageCanvas;
      drawAdult();
      const next = (frames = createBabyFrames(image, getConfig().babyview, baby, photoDegrees));
      pause(2600).then(() => next === frames && next.prepare());
    }
    draw();
  }

  /** (Re)render for a photo; chips offer newborn/1/3/6/12 months plus the child's age. */
  function render(imageCanvas, age) {
    image = imageCanvas;
    month = age;
    chips.innerHTML = "";
    for (const m of [...new Set([0, 1, 3, 6, 12, age])].sort((a, b) => a - b)) {
      const btn = el("button", { role: "radio", "aria-checked": String(m === month) }, label(m));
      btn.addEventListener("click", () => {
        month = m;
        $$("button", chips).forEach((x) => x.setAttribute("aria-checked", String(x === btn)));
        draw();
      });
      chips.append(btn);
    }
    draw();
  }

  return { render, renderCrop, sweep };
}
