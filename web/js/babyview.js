// Reusable "baby view vs adult view" comparison widget (drag slider + age chips).
// Markup: <div class="babyview"> .compare (canvas.cmp-adult, canvas.cmp-baby, .compare-handle,
//          .compare-label.left, input[type=range]) + .chips + .baby-caption </div>

import * as api from "./api.js";
import { babyViewMock } from "./mock.js";
import { reducedMotion } from "./motion.js";
import { $, $$, el, formatAge, toast } from "./ui.js";

const label = (m) => (m === 0 ? "新生兒" : formatAge(m));

export function createBabyView(root, getConfig) {
  const adult = $(".cmp-adult", root), baby = $(".cmp-baby", root);
  const chips = $(".chips", root), caption = $(".baby-caption", root);
  const handle = $(".compare-handle", root), range = $("input[type=range]", root);
  let image = null, month = 0, degrees = 0, sweeping = 0;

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

  async function draw() {
    adult.width = image.width;
    adult.height = image.height;
    adult.getContext("2d").drawImage(image, 0, 0);
    $(".compare-label.left", root).textContent = label(month);
    if (degrees) return babyViewMock(image, month, getConfig().babyview, baby, degrees);
    caption.textContent = "依研究資料推估的示意，非醫學檢測。";
    try {
      await api.babyView(image, month, getConfig(), baby);
    } catch (e) {
      toast(e.message);
    }
  }

  function renderCrop(imageCanvas, age, photoDegrees) {
    image = imageCanvas;
    month = age;
    degrees = photoDegrees;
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
