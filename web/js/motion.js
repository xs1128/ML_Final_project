// Motion layer. Everything it touches is already drawn in its final state, so when anime.js
// cannot load (offline) or the user prefers reduced motion, nothing runs and the page stays still.

const ANIME_URL = "https://cdn.jsdelivr.net/npm/animejs@5.0.1/dist/bundles/anime.esm.min.js";
export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let lib = null;
let loading = null;

/** Load anime.js once; resolves to the module or null. */
export function loadAnime() {
  if (reducedMotion.matches) return Promise.resolve(null);
  loading ??= import(ANIME_URL).then((m) => (lib = m), () => null);
  return loading;
}

/**
 * Grow the data marks of a freshly shown result (colour share bars, palette, stage dots).
 * Runs only when anime.js is already loaded, so nothing flashes from full to empty.
 */
export function revealResult(root) {
  if (!lib || reducedMotion.matches) return;
  const { animate, stagger } = lib;
  const bars = root.querySelectorAll(".color-list .bar > i, .palette-bar > i");
  if (bars.length) animate(bars, { scaleX: [0, 1], duration: 900, delay: stagger(60, { start: 120 }), ease: "outExpo" });
  const strip = root.querySelectorAll(".color-strip > i");
  if (strip.length) animate(strip, { scaleX: [0, 1], duration: 900, delay: stagger(70, { start: 160 }), ease: "outExpo" });
  const ages = root.querySelectorAll(".stage-strip li i");
  if (ages.length) animate(ages, { scaleX: [0, 1], duration: 620, delay: stagger(45, { start: 260 }), ease: "outQuart" });
  const dots = root.querySelectorAll(".cat-row li.on .cat-dot");
  if (dots.length) animate(dots, { scale: [.9, 1], opacity: [0, 1], duration: 300, delay: stagger(30, { start: 220 }), ease: "outExpo" });
  const level = root.querySelector(".result-hero .vis-level span");
  if (level) animate(level, { opacity: [0, 1], translateY: [18, 0], duration: 800, delay: 900, ease: "outExpo" });
  const tiles = root.querySelectorAll(".suggest-band .suggest-list li");
  if (tiles.length) animate(tiles, { opacity: [0, 1], translateY: [24, 0], duration: 700, delay: stagger(60, { start: 300 }), ease: "outExpo" });
  const dot = root.querySelector(".verdict .vis-dot");
  if (dot) animate(dot, { scale: [.9, 1], opacity: [0, 1], duration: 300, delay: 80, ease: "outExpo" });
}

const folds = new WeakMap();

function fold(box, summary) {
  const live = folds.get(box);
  if (live) {
    live.open = !live.open;
    box.dataset.fold = live.open ? "open" : "close";
    live.runs.forEach((run) => run.reverse());
    return;
  }
  const next = { open: !box.open };
  const start = box.offsetHeight;
  box.open = true;
  box.dataset.fold = next.open ? "open" : "close";
  const { top } = box.getBoundingClientRect(), css = getComputedStyle(box);
  // a very long box only moves on the part that fits the screen
  const full = Math.min(box.offsetHeight, screen.height - top);
  const shut = next.open ? start
    : summary.getBoundingClientRect().bottom - top + parseFloat(css.paddingBottom) + parseFloat(css.borderBottomWidth);
  const order = (a, b) => (next.open ? [a, b] : [b, a]);
  const timing = { duration: next.open ? 320 : 240, easing: "cubic-bezier(.32, .72, 0, 1)", fill: "both" };
  next.runs = [
    box.animate({ height: order(`${shut}px`, `${full}px`) }, timing),
    ...[...box.children].slice(1).map((part) => part.animate({ opacity: order(0, 1), translate: order("0 -8px", "0 0") }, timing)),
  ];
  folds.set(box, next);
  next.runs[0].onfinish = () => {
    box.open = next.open;
    delete box.dataset.fold;
    folds.delete(box);
    next.runs.forEach((run) => run.cancel());
  };
}

/** Open and close every <details> smoothly on tap; the keyboard stays instant. */
export function initFolds() {
  document.addEventListener("click", (e) => {
    const summary = e.target.closest("summary");
    if (!summary || !e.detail || reducedMotion.matches) return;
    e.preventDefault();
    fold(summary.parentElement, summary);
  });
}
