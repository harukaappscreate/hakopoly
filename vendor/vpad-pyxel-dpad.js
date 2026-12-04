/* Pyxel 3.0.5 compatible virtual gamepad (Cross D-Pad + ABXY + BACK/START).
   - Zero dependencies, single-file IIFE.
   - Strict CSP safe: no inline style attributes, no <style> tags, no eval (CSSOM only).
   - Outputs W3C Gamepad API (navigator.getGamepads) by default so Pyxel 3.0.5 Web
     (with gamepad="disabled" on <pyxel-run>/<pyxel-play>) and HTML5 games work unmodified.
   - Supports 8-way diagonal D-Pad input, multi-touch, 100ms minimum tap hold, and
     optional KeyboardEvent output via window.VPAD_PYXEL_CONFIG. */
(function () {
  'use strict';

  var rawCfg = (typeof window !== 'undefined' && window.VPAD_PYXEL_CONFIG) || {};
  var DEFAULT_KEYMAP = {
    up: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    a: 'KeyZ',
    b: 'KeyX',
    x: 'KeyC',
    y: 'KeyV',
    start: 'Enter',
    back: 'ShiftRight'
  };
  var userKeymap = rawCfg.keymap || {};
  var cfg = {
    gamepad: rawCfg.gamepad !== false,
    keyboard: !!rawCfg.keyboard,
    alwaysShow: !!rawCfg.alwaysShow,
    minHoldMs: typeof rawCfg.minHoldMs === 'number' ? rawCfg.minHoldMs : 100,
    zIndex: typeof rawCfg.zIndex === 'number' ? rawCfg.zIndex : 1000,
    keymap: {
      up: userKeymap.up || DEFAULT_KEYMAP.up,
      down: userKeymap.down || DEFAULT_KEYMAP.down,
      left: userKeymap.left || DEFAULT_KEYMAP.left,
      right: userKeymap.right || DEFAULT_KEYMAP.right,
      a: userKeymap.a || DEFAULT_KEYMAP.a,
      b: userKeymap.b || DEFAULT_KEYMAP.b,
      x: userKeymap.x || DEFAULT_KEYMAP.x,
      y: userKeymap.y || DEFAULT_KEYMAP.y,
      start: userKeymap.start || DEFAULT_KEYMAP.start,
      back: userKeymap.back || DEFAULT_KEYMAP.back
    }
  };

  // Standard Gamepad button indices (W3C Gamepad API / Pyxel 3.0.5 mapping)
  var BTN = {
    a: 0,
    b: 1,
    x: 2,
    y: 3,
    back: 8,
    start: 9,
    up: 12,
    down: 13,
    left: 14,
    right: 15
  };

  // 8-sector table matching Pyxel 3.0.5 wasm/pyxel.js (Math.atan2(dy, dx))
  var SECTORS = [
    ['right'],
    ['right', 'down'],
    ['down'],
    ['down', 'left'],
    ['left'],
    ['left', 'up'],
    ['up'],
    ['up', 'right']
  ];

  var pressed = {};
  var keyDown = {};
  var releasers = [];
  var root = null;
  var shown = true;
  var vpad = null;

  function makePad() {
    var buttons = [];
    for (var i = 0; i < 17; i++) {
      buttons.push({ pressed: false, touched: false, value: 0 });
    }
    return {
      id: 'Web Game Virtual Pad (STANDARD GAMEPAD)',
      index: 0,
      connected: true,
      timestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: buttons
    };
  }

  function installGamepad() {
    if (!cfg.gamepad || typeof navigator === 'undefined') return;
    vpad = makePad();
    var origGetGamepads = typeof navigator.getGamepads === 'function'
      ? navigator.getGamepads.bind(navigator)
      : null;

    var wrapped = function () {
      var raw = origGetGamepads ? origGetGamepads() : [];
      var list = [];
      for (var i = 0; i < raw.length; i++) list.push(raw[i] || null);
      while (list.length < 4) list.push(null);

      var slot = 0;
      if (list[0] && list[0].connected && list[0] !== vpad) {
        slot = -1;
        for (var j = 1; j < list.length; j++) {
          if (!list[j] || !list[j].connected) {
            slot = j;
            break;
          }
        }
        if (slot === -1) {
          slot = list.length;
          list.push(null);
        }
      }
      vpad.index = slot;
      list[slot] = vpad;
      return list;
    };

    try {
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        writable: true,
        value: wrapped
      });
    } catch (e) {
      try { navigator.getGamepads = wrapped; } catch (e2) {}
    }

    try {
      var ev = new Event('gamepadconnected');
      Object.defineProperty(ev, 'gamepad', { value: vpad, enumerable: true });
      window.dispatchEvent(ev);
    } catch (e) {}
  }

  function codeToKey(code) {
    if (code === 'Space') return ' ';
    if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
    if (code === 'ControlLeft' || code === 'ControlRight') return 'Control';
    if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
    if (code.indexOf('Key') === 0 && code.length === 4) return code.slice(3).toLowerCase();
    if (code.indexOf('Digit') === 0 && code.length === 6) return code.slice(5);
    return code;
  }

  function sendKey(type, code) {
    if (!code) return;
    window.dispatchEvent(new KeyboardEvent(type, {
      code: code,
      key: codeToKey(code),
      bubbles: true,
      cancelable: true
    }));
  }

  function setLogicalInput(name, on) {
    var next = !!on;
    if (!!pressed[name] === next) return;
    pressed[name] = next;

    if (vpad && BTN[name] !== undefined) {
      var btn = vpad.buttons[BTN[name]];
      btn.pressed = next;
      btn.touched = next;
      btn.value = next ? 1 : 0;
      vpad.timestamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }

    if (cfg.keyboard) {
      var code = cfg.keymap[name];
      if (code && !!keyDown[code] !== next) {
        keyDown[code] = next;
        sendKey(next ? 'keydown' : 'keyup', code);
      }
    }
  }

  function releaseAll(immediate) {
    for (var i = 0; i < releasers.length; i++) {
      releasers[i](immediate);
    }
  }

  function box(parent, l, t, r, b, w, h) {
    var d = document.createElement('div');
    var s = d.style;
    s.position = 'absolute';
    s.pointerEvents = 'none';
    if (l !== null) s.left = Math.round(l) + 'px';
    if (r !== null) s.right = Math.round(r) + 'px';
    if (t !== null) s.top = Math.round(t) + 'px';
    if (b !== null) s.bottom = Math.round(b) + 'px';
    s.width = Math.round(w) + 'px';
    s.height = Math.round(h) + 'px';
    parent.appendChild(d);
    return d;
  }

  function makeButton(parent, label, inputName, x, y, w, h, tone, opts) {
    opts = opts || {};
    tone = tone || [255, 255, 255];
    var rgb = tone.join(',');
    var el = document.createElement('div');
    el.textContent = label;
    var s = el.style;
    s.position = 'absolute';
    s.left = Math.round(x) + 'px';
    s.top = Math.round(y) + 'px';
    s.width = Math.round(w) + 'px';
    s.height = Math.round(h) + 'px';
    s.boxSizing = 'border-box';
    s.borderRadius = opts.round ? '50%' : Math.round(Math.min(w, h) * 0.35) + 'px';
    s.color = 'rgba(255,255,255,0.95)';
    s.font = 'bold ' + (opts.font || Math.round(Math.min(w, h) * 0.38)) + 'px/1 system-ui, sans-serif';
    s.letterSpacing = '0.5px';
    s.textShadow = '0 1px 3px rgba(0,0,0,0.8)';
    s.display = 'flex';
    s.alignItems = 'center';
    s.justifyContent = 'center';
    s.userSelect = 'none';
    s.webkitUserSelect = 'none';
    s.webkitTouchCallout = 'none';
    s.touchAction = 'none';
    s.pointerEvents = 'auto';
    s.cursor = 'pointer';
    s.transition = 'transform 60ms, background 60ms';

    var idle = 'radial-gradient(circle at 35% 30%, rgba(' + rgb + ',0.34), rgba(' + rgb + ',0.14) 70%)';
    var active = 'radial-gradient(circle at 35% 30%, rgba(' + rgb + ',0.85), rgba(' + rgb + ',0.5) 75%)';

    function paint(p) {
      s.background = p ? active : idle;
      s.transform = p ? 'scale(0.92)' : 'scale(1)';
      s.border = '2px solid rgba(' + rgb + ',' + (p ? '0.95' : '0.55') + ')';
      s.boxShadow = p
        ? '0 0 14px rgba(' + rgb + ',0.7)'
        : '0 2px 6px rgba(0,0,0,0.45), inset 0 0 8px rgba(255,255,255,0.12)';
    }
    paint(false);

    var down = false;
    var t0 = 0;
    var pending = null;

    function finish() {
      pending = null;
      setLogicalInput(inputName, false);
    }

    function press(ev) {
      ev.preventDefault();
      if (el.setPointerCapture && ev.pointerId !== undefined) {
        try { el.setPointerCapture(ev.pointerId); } catch (e) {}
      }
      if (down) return;
      if (pending !== null) {
        clearTimeout(pending);
        finish();
      }
      down = true;
      t0 = Date.now();
      paint(true);
      setLogicalInput(inputName, true);
    }

    function release(evOrImmediate) {
      var immediate = evOrImmediate === true;
      if (evOrImmediate && typeof evOrImmediate === 'object' && evOrImmediate.preventDefault) {
        evOrImmediate.preventDefault();
      }
      if (!down) {
        if (immediate && pending !== null) {
          clearTimeout(pending);
          finish();
        }
        return;
      }
      down = false;
      paint(false);
      if (immediate || cfg.minHoldMs <= 0) {
        if (pending !== null) clearTimeout(pending);
        finish();
        return;
      }
      var wait = cfg.minHoldMs - (Date.now() - t0);
      if (wait > 0) {
        pending = setTimeout(finish, wait);
      } else {
        finish();
      }
    }

    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    releasers.push(release);
    parent.appendChild(el);
    return el;
  }

  function makeDpad(parent, size) {
    var R = size / 2;
    var DEAD = 0.18 * R;
    var armW = Math.round(size * 0.34);
    var armLen = Math.round(size * 0.86);
    var armOff = Math.round((size - armLen) / 2);
    var crossOff = Math.round((size - armW) / 2);

    var base = document.createElement('div');
    var bs = base.style;
    bs.position = 'absolute';
    bs.left = '0px';
    bs.top = '0px';
    bs.width = Math.round(size) + 'px';
    bs.height = Math.round(size) + 'px';
    bs.boxSizing = 'border-box';
    bs.borderRadius = '50%';
    bs.pointerEvents = 'auto';
    bs.touchAction = 'none';
    bs.userSelect = 'none';
    bs.webkitUserSelect = 'none';
    bs.webkitTouchCallout = 'none';
    bs.background = 'radial-gradient(circle at 50% 45%, rgba(255,255,255,0.10), rgba(0,0,0,0.38) 78%)';
    bs.border = '2px solid rgba(255,255,255,0.35)';
    bs.boxShadow = '0 2px 10px rgba(0,0,0,0.5), inset 0 0 14px rgba(255,255,255,0.10)';

    function makeArm(x, y, w, h) {
      var a = document.createElement('div');
      var as = a.style;
      as.position = 'absolute';
      as.left = x + 'px';
      as.top = y + 'px';
      as.width = w + 'px';
      as.height = h + 'px';
      as.boxSizing = 'border-box';
      as.borderRadius = Math.round(armW * 0.25) + 'px';
      as.background = 'rgba(255,255,255,0.12)';
      as.border = '1px solid rgba(255,255,255,0.35)';
      as.pointerEvents = 'none';
      base.appendChild(a);
      return a;
    }

    // Cross arms + center hub
    makeArm(crossOff, armOff, armW, armLen);
    makeArm(armOff, crossOff, armLen, armW);

    var hub = document.createElement('div');
    var hs = hub.style;
    var hubSize = Math.round(armW * 0.48);
    hs.position = 'absolute';
    hs.left = Math.round(R - hubSize / 2) + 'px';
    hs.top = Math.round(R - hubSize / 2) + 'px';
    hs.width = hubSize + 'px';
    hs.height = hubSize + 'px';
    hs.borderRadius = '50%';
    hs.background = 'rgba(0,0,0,0.28)';
    hs.border = '1px solid rgba(255,255,255,0.22)';
    hs.pointerEvents = 'none';
    base.appendChild(hub);

    var dirs = {};
    var specs = [
      ['up', '▲', crossOff, armOff, armW, Math.round(armLen * 0.34)],
      ['down', '▼', crossOff, armOff + armLen - Math.round(armLen * 0.34), armW, Math.round(armLen * 0.34)],
      ['left', '◀', armOff, crossOff, Math.round(armLen * 0.34), armW],
      ['right', '▶', armOff + armLen - Math.round(armLen * 0.34), crossOff, Math.round(armLen * 0.34), armW]
    ];
    for (var i = 0; i < specs.length; i++) {
      var sp = specs[i];
      var ind = document.createElement('div');
      ind.textContent = sp[1];
      var is = ind.style;
      is.position = 'absolute';
      is.left = sp[2] + 'px';
      is.top = sp[3] + 'px';
      is.width = sp[4] + 'px';
      is.height = sp[5] + 'px';
      is.borderRadius = Math.round(armW * 0.22) + 'px';
      is.display = 'flex';
      is.alignItems = 'center';
      is.justifyContent = 'center';
      is.font = 'bold ' + Math.max(11, Math.round(armW * 0.42)) + 'px/1 system-ui, sans-serif';
      is.pointerEvents = 'none';
      is.transition = 'background 50ms, color 50ms';
      base.appendChild(ind);
      dirs[sp[0]] = ind;
    }

    function paintDirs(active) {
      var names = ['up', 'down', 'left', 'right'];
      for (var j = 0; j < names.length; j++) {
        var name = names[j];
        var on = !!active[name];
        var st = dirs[name].style;
        st.color = on ? 'rgba(255,255,255,0.98)' : 'rgba(255,255,255,0.5)';
        st.background = on ? 'rgba(130,200,255,0.68)' : 'transparent';
        st.boxShadow = on ? '0 0 10px rgba(130,200,255,0.7)' : 'none';
      }
    }
    paintDirs({});

    var pid = null;
    var activeDirs = {};
    var t0 = 0;
    var pending = null;

    function applyDirs(next) {
      var names = ['up', 'down', 'left', 'right'];
      activeDirs = next;
      for (var k = 0; k < names.length; k++) {
        setLogicalInput(names[k], !!next[names[k]]);
      }
      paintDirs(next);
    }

    function updateFromPointer(ev) {
      var r = base.getBoundingClientRect();
      var dx = ev.clientX - (r.left + R);
      var dy = ev.clientY - (r.top + R);
      var next = {};
      if (dx * dx + dy * dy > DEAD * DEAD) {
        var angle = Math.atan2(dy, dx);
        var sector = Math.floor((angle * 8) / (2 * Math.PI) + 8 + 0.5) % 8;
        var list = SECTORS[sector];
        for (var k = 0; k < list.length; k++) next[list[k]] = true;
      }
      applyDirs(next);
    }

    function start(ev) {
      ev.preventDefault();
      if (pid !== null) return;
      if (pending !== null) {
        clearTimeout(pending);
        pending = null;
        applyDirs({});
      }
      pid = ev.pointerId === undefined ? 0 : ev.pointerId;
      if (base.setPointerCapture && ev.pointerId !== undefined) {
        try { base.setPointerCapture(ev.pointerId); } catch (e) {}
      }
      t0 = Date.now();
      updateFromPointer(ev);
    }

    function onMove(ev) {
      if (pid === null || (ev.pointerId !== undefined && ev.pointerId !== pid)) return;
      ev.preventDefault();
      updateFromPointer(ev);
    }

    function end(evOrImmediate) {
      var immediate = evOrImmediate === true;
      if (!immediate && evOrImmediate && typeof evOrImmediate === 'object') {
        if (evOrImmediate.pointerId !== undefined && pid !== null && evOrImmediate.pointerId !== pid) return;
        if (evOrImmediate.preventDefault) evOrImmediate.preventDefault();
      }
      if (pid === null) {
        if (immediate && pending !== null) {
          clearTimeout(pending);
          pending = null;
          applyDirs({});
        }
        return;
      }
      pid = null;
      var hadDir = activeDirs.up || activeDirs.down || activeDirs.left || activeDirs.right;
      var wait = cfg.minHoldMs - (Date.now() - t0);
      if (!immediate && hadDir && wait > 0) {
        paintDirs({});
        pending = setTimeout(function () {
          pending = null;
          applyDirs({});
        }, wait);
      } else {
        if (pending !== null) {
          clearTimeout(pending);
          pending = null;
        }
        applyDirs({});
      }
    }

    base.addEventListener('pointerdown', start);
    base.addEventListener('pointermove', onMove);
    base.addEventListener('pointerup', end);
    base.addEventListener('pointercancel', end);
    base.addEventListener('lostpointercapture', end);
    base.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    releasers.push(end);
    parent.appendChild(base);
    return base;
  }

  function layout() {
    releaseAll(true);
    releasers = [];
    while (root.firstChild) root.removeChild(root.firstChild);

    var W = window.innerWidth;
    var H = window.innerHeight;
    var u = Math.max(38, Math.min(70, 0.16 * Math.min(W, H), (W - 28) / 6.6));
    var RED = [255, 70, 50];
    var GREEN = [70, 220, 110];
    var BLUE = [80, 160, 255];
    var AMBER = [255, 190, 50];
    var WHITE = [255, 255, 255];

    // Left: 8-way Cross D-Pad
    var L = box(root, 10, null, null, 12, 3 * u, 3 * u);
    var dpadBox = box(L, 0.25 * u, 0.25 * u, null, null, 2.5 * u, 2.5 * u);
    makeDpad(dpadBox, Math.round(2.5 * u));

    // Right: Pyxel 3.0.5 diamond layout (Top=Y, Left=X, Bottom=A, Right=B)
    var R = box(root, null, null, 10, 12, 3 * u, 3 * u);
    var btnD = 1.06 * u;
    var btnFont = Math.round(0.42 * u);
    makeButton(R, 'Y', 'y', 0.97 * u, 0.09 * u, btnD, btnD, AMBER, { round: true, font: btnFont });
    makeButton(R, 'X', 'x', 0.09 * u, 0.97 * u, btnD, btnD, BLUE, { round: true, font: btnFont });
    makeButton(R, 'B', 'b', 1.85 * u, 0.97 * u, btnD, btnD, RED, { round: true, font: btnFont });
    makeButton(R, 'A', 'a', 0.97 * u, 1.85 * u, btnD, btnD, GREEN, { round: true, font: btnFont });

    // Center: BACK & START pills (placed above clusters on narrow portrait viewports)
    var bw = Math.max(54, Math.round(1.25 * u));
    var bh = Math.max(28, Math.round(0.52 * u));
    var gap = Math.max(8, Math.round(0.18 * u));
    var rowW = 2 * bw + gap;
    var between = W - 6 * u - 40;
    var menuY = rowW <= between ? 26 : Math.round(3 * u + 22);
    var M = box(root, (W - rowW) / 2, null, null, menuY, rowW, bh);
    var menuFont = Math.max(10, Math.round(bh * 0.36));
    makeButton(M, 'BACK', 'back', 0, 0, bw, bh, WHITE, { font: menuFont });
    makeButton(M, 'START', 'start', bw + gap, 0, bw, bh, WHITE, { font: menuFont });
  }

  function build() {
    installGamepad();

    root = document.createElement('div');
    var rs = root.style;
    rs.position = 'fixed';
    rs.left = '0';
    rs.right = '0';
    rs.bottom = '0';
    rs.height = '0';
    rs.zIndex = String(cfg.zIndex);
    rs.pointerEvents = 'none';
    document.body.appendChild(root);
    layout();

    var tg = document.createElement('div');
    var ts = tg.style;
    tg.textContent = 'PAD';
    ts.position = 'fixed';
    ts.left = '50%';
    ts.bottom = '2px';
    ts.transform = 'translateX(-50%)';
    ts.zIndex = String(cfg.zIndex + 1);
    ts.padding = '2px 10px';
    ts.font = '10px system-ui, sans-serif';
    ts.color = 'rgba(255,255,255,0.85)';
    ts.background = 'rgba(0,0,0,0.45)';
    ts.border = '1px solid rgba(255,255,255,0.25)';
    ts.borderRadius = '8px';
    ts.userSelect = 'none';
    ts.webkitUserSelect = 'none';
    ts.cursor = 'pointer';
    ts.touchAction = 'manipulation';
    ts.opacity = '0.7';

    function setShown(v) {
      shown = v;
      root.style.display = v ? 'block' : 'none';
      if (!v) releaseAll(true);
    }

    tg.addEventListener('click', function () { setShown(!shown); });
    document.body.appendChild(tg);

    var coarse = false;
    try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (e) {}
    setShown(cfg.alwaysShow || coarse || 'ontouchstart' in window);

    window.addEventListener('resize', layout);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) releaseAll(true);
    });
    window.addEventListener('blur', function () { releaseAll(true); });
    window.addEventListener('pagehide', function () { releaseAll(true); });
  }

  if (document.body) build();
  else document.addEventListener('DOMContentLoaded', build);
})();
