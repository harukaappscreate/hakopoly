import { DEFAULT_HEX_PALETTE, nearestColor, setPalette } from "./palette.js";
import { SCREEN_H, SCREEN_W, Renderer } from "./renderer.js";
import { meshBox, meshPlane, meshSphere, parseGlb } from "./glb.js";
import { HakoPolyAudio } from "./audio.js";
import { InputManager } from "./input.js";
import { loadSave, writeSave } from "./save.js";

function run({ id = "game", init, update, draw }) {
  const canvas = document.getElementById("tp-screen");
  const muteBtn = document.getElementById("tp-mute");
  canvas.width = SCREEN_W;
  canvas.height = SCREEN_H;

  const ctx2d = canvas.getContext("2d", { alpha: false });
  const imageData = ctx2d.createImageData(SCREEN_W, SCREEN_H);
  const renderer = new Renderer();
  const audio = new HakoPolyAudio();
  const input = new InputManager(canvas);

  input._onFirstGesture = () => audio.unlock();

  if (muteBtn) {
    muteBtn.addEventListener("click", () => {
      audio.setMuted(!audio.muted);
      muteBtn.textContent = audio.muted ? "音:OFF" : "音:ON";
      muteBtn.blur();
    });
  }

  let autotest = false;
  try {
    autotest = new URLSearchParams(globalThis.location?.search || "").get("autotest") === "1";
  } catch {}

  const tp = {
    w: SCREEN_W,
    h: SCREEN_H,
    frame: 0,
    dt: 1 / 60,
    autotest,
    ptr: input.pointer,
    _audio: audio,
    _renderer: renderer,

    cam: (eye, target, up, fov) => renderer.setCamera(eye, target, up, fov),
    light: (dx, dy, dz, amb) => renderer.setLight(dx, dy, dz, amb),
    fog: (c, near, far) => renderer.setFog(c, near, far),
    palette: (hexList) => setPalette(hexList || DEFAULT_HEX_PALETTE),
    rgb: (r, g, b) => nearestColor(r, g, b),

    loadGlb: (data) => parseGlb(data),
    box: (sx, sy, sz, c) => meshBox(sx, sy, sz, c),
    sphere: (r, s, k, c) => meshSphere(r, s, k, c),
    plane: (w, d, a, b, divs) => meshPlane(w, d, a, b, divs),

    mesh: (m, opts) => renderer.drawMesh(m, opts),
    line3: (a, b, c) => renderer.line3d(a, b, c),
    dot3: (p, r, c) => renderer.dot3d(p, r, c),

    cls: (c) => renderer.cls(c),
    clearZ: () => renderer.clearZ(),
    pset: (x, y, c) => renderer.pset(x, y, c),
    rect: (x, y, w, h, c) => renderer.rect(x, y, w, h, c),
    rectb: (x, y, w, h, c) => renderer.rectb(x, y, w, h, c),
    line: (x0, y0, x1, y1, c) => renderer.line(x0, y0, x1, y1, c),
    circ: (x, y, r, c) => renderer.circ(x, y, r, c),
    text: (x, y, s, c, sc, p8) => renderer.text(x, y, s, c, sc, p8),
    textW: (s, sc, p8) => renderer.measureText(s, sc, p8),

    btn: (name) => input.btn(name),
    btnp: (name) => input.btnp(name),
    btnr: (name) => input.btnr(name),
    onGlbDrop: (cb) => { input._onGlbDrop = cb; },

    bgm: (ch) => audio.playBgm(ch),
    prepareBgm: (ch) => { audio.prepareBgm(ch); },
    stopBgm: () => audio.stopBgm(),
    sfx: (mml, boost) => audio.playSfx(mml, boost),
    mute: (m) => audio.setMuted(m),

    load: (fallback) => loadSave(id, fallback),
    save: (data) => writeSave(id, data),
  };

  globalThis.__HAKOPOLY_INSTANCE__ = tp;
  const metrics = (globalThis.__HAKOPOLY_METRICS__ = { frames: 0, lastMs: 0, samples: [] });

  if (typeof init === "function") init(tp);

  let lastTs = performance.now();
  function tick(now) {
    requestAnimationFrame(tick);
    const frameStart = performance.now();
    tp.dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    input.stepFrame();
    if (typeof update === "function") update(tp);
    if (typeof draw === "function") draw(tp);
    renderer.present(ctx2d, imageData);
    input.endFrame();

    const stressMs = Number(globalThis.__HAKOPOLY_STRESS_MS__) || 0;
    if (stressMs > 0) {
      const endStress = performance.now() + stressMs;
      while (performance.now() < endStress) {
        // Simulated heavy main-thread render stall
      }
    }

    const workMs = Math.round((performance.now() - frameStart) * 100) / 100;
    metrics.frames += 1;
    metrics.lastMs = workMs;
    if (metrics.samples.length < 4096) metrics.samples.push(workMs);
    tp.frame += 1;
  }

  requestAnimationFrame(tick);
}

export const HakoPoly = { run, parseGlb, meshBox, meshSphere, meshPlane, SCREEN_W, SCREEN_H };
export default HakoPoly;
