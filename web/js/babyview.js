// Reusable "baby view vs adult view" comparison widget (drag slider + age chips).
// Markup: <div class="babyview"> .compare (canvas.cmp-adult, canvas.cmp-baby, .compare-handle,
//          .compare-label.left, input[type=range]) + .chips + .baby-caption </div>

import * as api from "./api.js";
import { $, $$, el, formatAge, toast } from "./ui.js";

const label = (m) => (m === 0 ? "新生兒" : formatAge(m));

export function createBabyView(root, getConfig) {
  const adult = $(".cmp-adult", root), baby = $(".cmp-baby", root);
  const chips = $(".chips", root), caption = $(".baby-caption", root);
  const handle = $(".compare-handle", root), range = $("input[type=range]", root);
  let image = null, month = 0;

  range.addEventListener("input", () => {
    const v = range.value;
    baby.style.clipPath = `inset(0 ${100 - v}% 0 0)`;
    handle.style.left = `${v}%`;
  });

  async function draw() {
    adult.width = image.width;
    adult.height = image.height;
    adult.getContext("2d").drawImage(image, 0, 0);
    $(".compare-label.left", root).textContent = label(month);
    const near = month <= 1 ? "新生兒看得最清楚的距離約為眼前 20～30 公分。" : "";
    caption.textContent = `${near}依研究資料的視力、紅綠／藍黃辨色發展與彩度敏感度示意，部分參數為推估，非醫學檢測。`;
    try {
      await api.babyView(image, month, getConfig(), baby);
    } catch (e) {
      toast(e.message);
    }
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

  return { render };
}
