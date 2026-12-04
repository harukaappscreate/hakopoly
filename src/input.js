// Unified Keyboard, Web Game Virtual Pad (Gamepad API), Pointer, Physical Gamepad & GLB Drop input.

const KEY_TO_BTN = {
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  KeyZ: "a",
  Space: "a",
  KeyJ: "a",
  KeyX: "b",
  ShiftLeft: "b",
  ShiftRight: "b",
  KeyK: "b",
  KeyC: "x",
  KeyV: "y",
  KeyQ: "l",
  KeyE: "r",
  Enter: "start",
  KeyP: "start",
  KeyR: "reset",
};

export class InputManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.keyHeld = new Map();
    this.padHeld = new Map();
    this.prevHeld = new Set();
    this.curHeld = new Set();
    this.pointer = { x: 160, y: 90, down: false, pressed: false, dx: 0, dy: 0 };
    this._ptrDownNow = false;
    this._ptrPrevDown = false;
    this._onFirstGesture = null;
    this._onGlbDrop = null;

    this._bindKeyboard();
    this._bindPointer();
    this._bindDrop();
  }

  _notifyGesture() {
    if (typeof this._onFirstGesture === "function") {
      this._onFirstGesture();
    }
  }

  _bindKeyboard() {
    globalThis.addEventListener?.("keydown", (e) => {
      const name = KEY_TO_BTN[e.code];
      if (!name) return;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) {
        e.preventDefault();
      }
      this.keyHeld.set(name, (this.keyHeld.get(name) || 0) + 1);
      // Track unique physical codes instead of counts to avoid double-decrement quirks
      this.keyHeld.set(`code:${e.code}`, true);
      this._notifyGesture();
    });

    globalThis.addEventListener?.("keyup", (e) => {
      const name = KEY_TO_BTN[e.code];
      if (!name) return;
      this.keyHeld.delete(`code:${e.code}`);
    });

    globalThis.addEventListener?.("blur", () => {
      this.keyHeld.clear();
      this._ptrDownNow = false;
    });
  }

  _mapPointer(ev) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(0, Math.min(319, Math.floor(((ev.clientX - rect.left) / rect.width) * 320)));
    const ny = Math.max(0, Math.min(179, Math.floor(((ev.clientY - rect.top) / rect.height) * 180)));
    this.pointer.dx += nx - this.pointer.x;
    this.pointer.dy += ny - this.pointer.y;
    this.pointer.x = nx;
    this.pointer.y = ny;
  }

  _bindPointer() {
    this.canvas.addEventListener("pointerdown", (e) => {
      this._mapPointer(e);
      this._ptrDownNow = true;
      this._notifyGesture();
    });
    globalThis.addEventListener?.("pointermove", (e) => {
      if (this._ptrDownNow) this._mapPointer(e);
    });
    globalThis.addEventListener?.("pointerup", () => {
      this._ptrDownNow = false;
    });
    globalThis.addEventListener?.("pointercancel", () => {
      this._ptrDownNow = false;
    });
    // Unlock Web Audio when tapping web-game-vpad or anywhere else on the page
    globalThis.addEventListener?.("pointerdown", () => this._notifyGesture(), { passive: true });
    globalThis.addEventListener?.("touchstart", () => this._notifyGesture(), { passive: true });
  }

  _bindDrop() {
    const prevent = (e) => {
      e.preventDefault();
    };
    globalThis.addEventListener?.("dragover", prevent);
    globalThis.addEventListener?.("drop", async (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file || !/\.glb$/i.test(file.name)) return;
      if (typeof this._onGlbDrop === "function") {
        const buf = await file.arrayBuffer();
        this._onGlbDrop(buf, file.name);
      }
    });
  }

  _pollGamepads() {
    this.padHeld.clear();
    const pads = globalThis.navigator?.getGamepads?.();
    if (!pads) return;
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      if (gp.axes?.[0] < -0.45 || gp.buttons?.[14]?.pressed) this.padHeld.set("left", true);
      if (gp.axes?.[0] > 0.45 || gp.buttons?.[15]?.pressed) this.padHeld.set("right", true);
      if (gp.axes?.[1] < -0.45 || gp.buttons?.[12]?.pressed) this.padHeld.set("up", true);
      if (gp.axes?.[1] > 0.45 || gp.buttons?.[13]?.pressed) this.padHeld.set("down", true);
      if (gp.buttons?.[0]?.pressed) this.padHeld.set("a", true);
      if (gp.buttons?.[1]?.pressed) this.padHeld.set("b", true);
      if (gp.buttons?.[2]?.pressed) this.padHeld.set("x", true);
      if (gp.buttons?.[3]?.pressed) this.padHeld.set("y", true);
      if (gp.buttons?.[4]?.pressed) this.padHeld.set("l", true);
      if (gp.buttons?.[5]?.pressed) this.padHeld.set("r", true);
      if (gp.buttons?.[8]?.pressed) this.padHeld.set("reset", true);
      if (gp.buttons?.[9]?.pressed) this.padHeld.set("start", true);
    }
  }

  stepFrame() {
    this.prevHeld = this.curHeld;
    this.curHeld = new Set();
    this._pollGamepads();

    for (const [k, v] of this.keyHeld) {
      if (k.startsWith("code:") && v) {
        const name = KEY_TO_BTN[k.slice(5)];
        if (name) this.curHeld.add(name);
      }
    }
    for (const [k, v] of this.padHeld) if (v) this.curHeld.add(k);

    this.pointer.pressed = this._ptrDownNow && !this._ptrPrevDown;
    this.pointer.down = this._ptrDownNow;
    this._ptrPrevDown = this._ptrDownNow;
  }

  endFrame() {
    this.pointer.dx = 0;
    this.pointer.dy = 0;
  }

  btn(name) {
    return this.curHeld.has(name);
  }

  btnp(name) {
    return this.curHeld.has(name) && !this.prevHeld.has(name);
  }

  btnr(name) {
    return !this.curHeld.has(name) && this.prevHeld.has(name);
  }
}
