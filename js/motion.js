// Purposeful motion: data arriving, not decoration. Presentation only. Everything is disabled under prefers-reduced-motion.
// No parallax, no scroll-jacking, no looping decoration, nothing over 600ms. Transform and opacity only, so no layout shift.
const RM = window.matchMedia("(prefers-reduced-motion: reduce)");
const done = new Set(); // panel keys already animated: each reveal happens once only
const callbacks = new WeakMap();
let io = null;

function whenVisible(el, fn) {
  if (!io) {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          io.unobserve(e.target);
          const f = callbacks.get(e.target);
          callbacks.delete(e.target);
          if (f) f();
        }
      },
      { threshold: 0, rootMargin: "0px 0px -6% 0px" }
    );
  }
  callbacks.set(el, fn);
  io.observe(el);
}

function countUp(el) {
  const target = Number(el.textContent);
  if (!Number.isInteger(target) || target <= 0) return;
  el.style.minWidth = `${el.offsetWidth}px`; // keep the layout still while the digits change
  const t0 = performance.now();
  const tick = (now) => {
    const p = Math.min((now - t0) / 600, 1);
    el.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3))));
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = String(target); // always end on the real value
  };
  el.textContent = "0";
  requestAnimationFrame(tick);
  setTimeout(() => (el.textContent = String(target)), 700); // a throttled background tab still ends on the real value
}

// interactions that are not animation (they stay available with reduced motion)
function interactions(root) {
  // evidence map: hovering a dot highlights its row and column
  for (const svg of root.querySelectorAll(".emap-svg")) {
    if (svg.dataset.bound) continue;
    svg.dataset.bound = "1";
    const mark = (r, c, on) => {
      for (const d of svg.querySelectorAll(".dot")) {
        const hit = d.dataset.r === r || d.dataset.c === c;
        d.classList.toggle("hl", on && hit);
        d.classList.toggle("dim", on && !hit);
      }
      for (const t of svg.querySelectorAll("[data-r], [data-c]")) {
        if (t.tagName.toLowerCase() === "text") t.classList.toggle("hl-text", on && (t.dataset.r === r || t.dataset.c === c));
      }
    };
    svg.addEventListener("mouseover", (e) => e.target.classList?.contains("dot") && mark(e.target.dataset.r, e.target.dataset.c, true));
    svg.addEventListener("mouseout", (e) => e.target.classList?.contains("dot") && mark(null, null, false));
  }
  // receipt strip: drag to scroll with the mouse
  for (const strip of root.querySelectorAll(".rstrip")) {
    if (strip.dataset.bound) continue;
    strip.dataset.bound = "1";
    let down = false, startX = 0, startLeft = 0;
    strip.addEventListener("mousedown", (e) => {
      down = true;
      startX = e.pageX;
      startLeft = strip.scrollLeft;
      strip.classList.add("dragging");
    });
    window.addEventListener("mouseup", () => {
      down = false;
      strip.classList.remove("dragging");
    });
    strip.addEventListener("mousemove", (e) => {
      if (down) strip.scrollLeft = startLeft - (e.pageX - startX);
    });
  }
}

// root: the panel just rendered; key: run id + panel, so each panel animates once only
export function animate(root, key) {
  if (!root) return;
  interactions(root);
  if (RM.matches || done.has(key)) return;
  done.add(key);

  // 1. sections fade in and rise 8px, once
  const targets = root.querySelectorAll(":scope > section:not(.lens-view), :scope > .process, :scope .cards-row > .card, :scope .devil-block, :scope .notfound, :scope .lens-tabs");
  targets.forEach((el, i) => {
    el.classList.add("rv");
    el.style.transitionDelay = `${Math.min(i % 4, 3) * 40}ms`;
    whenVisible(el, () => el.classList.add("in"));
  });
  // 2. stat numerals count up from 0 to the real value
  for (const n of root.querySelectorAll(".tile .num")) whenVisible(n, () => countUp(n));
  // 3. the verdict stamp stamps in once
  for (const s of root.querySelectorAll(".stamp")) {
    s.classList.add("pre");
    whenVisible(s, () => {
      s.classList.remove("pre");
      s.classList.add("go");
    });
  }
  // 4. confidence bars fill left to right, segments in sequence
  for (const segs of root.querySelectorAll(".segs")) {
    segs.classList.add("anim");
    segs.querySelectorAll(".seg.on").forEach((s, i) => s.style.setProperty("--i", String(i)));
    whenVisible(segs, () => segs.classList.add("go"));
  }
  for (const fill of root.querySelectorAll(".minibar i")) {
    const w = fill.style.width;
    fill.style.width = "0%";
    whenVisible(fill, () => {
      fill.style.transition = "width 400ms ease-out";
      requestAnimationFrame(() => (fill.style.width = w));
    });
  }
  // 5. evidence map dots appear row by row (20ms stagger)
  for (const svg of root.querySelectorAll(".emap-svg")) {
    const dots = svg.querySelectorAll(".dot");
    dots.forEach((d) => d.classList.add("pre"));
    whenVisible(svg, () =>
      dots.forEach((d) => {
        d.style.transitionDelay = `${Number(d.dataset.r) * 20}ms`;
        d.classList.remove("pre");
      })
    );
  }
}

export function initMotion() {
  document.addEventListener("desk:drawn", (e) => animate(e.detail.root, e.detail.key));
  if (RM.matches) return;
  // 9. a thin reading-progress bar while scrolling
  const bar = document.createElement("div");
  bar.id = "progress";
  document.body.append(bar);
  let ticking = false;
  const update = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(window.scrollY / max, 1) : 0})`;
    ticking = false;
  };
  window.addEventListener("scroll", () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  update();
}
