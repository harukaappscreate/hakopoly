// HAKO SHIFT — Original 3D GLB Crate Puzzle for HakoPoly (MIT, Copyright (c) 2026 haruka_apps)
(function () {
  const ASSETS = globalThis.__HAKOPOLY_ASSETS__ || {};

  // Original 4ch calm chiptune puzzle BGM (~10.67s @ T135)
  const BGM = [
    "T135 @0 Q82 V90 O5 L8 [C4E4G4E4 F4A4G4E4 D4F4E4C4 <B4>D4C2]2",
    "T135 @1 Q70 V68 O4 L8 [E4G4>C4<G4 A4>C4<B4G4 F4A4G4E4 D4G4E2]2",
    "T135 @2 Q85 V74 O3 L4 [C2 G2 F2 C2 D2 G2 <G2> C2]2",
    "T135 @3 Q55 V66 O4 L8 @ENV1{90,3,0} @ENV1 [C8R8 G8R8 C8R8 G8R8]4",
  ];

  const SFX_STEP = "T220 @0 Q70 V85 O5 L32 C";
  const SFX_PUSH = "T180 @1 Q80 V95 O4 L16 G >C";
  const SFX_LOCK = "T200 @2 Q90 V105 O5 L16 E G >E8";
  const SFX_CLEAR = "T170 @1 Q90 V105 O5 L16 C E G >C4< G >C2";

  // 5 original Sokoban-style 3D islands: #=wall, .=floor, @=player, $=box, *=goal, &=box+goal, +=player+goal
  const LEVELS = [
    [
      "#####",
      "#.*.#",
      "#.$@#",
      "#...#",
      "#####",
    ],
    [
      "######",
      "#..*.#",
      "#.$#.#",
      "#.$*.#",
      "#..@.#",
      "######",
    ],
    [
      "#######",
      "#..*..#",
      "#.$$#.#",
      "#..*..#",
      "###@###",
      "  ###  ",
    ],
    [
      "#######",
      "#..*.*#",
      "#.##$.#",
      "#..$..#",
      "#..@..#",
      "#######",
    ],
    [
      "########",
      "#..**..#",
      "#..$*..#",
      "#.#$$#.#",
      "#...@..#",
      "########",
    ],
  ];

  let botMesh, blockMesh, beaconMesh, floorTileA, floorTileB, wallMesh;
  let stageIdx = 0, clearedCount = 0;
  let gridW = 0, gridH = 0;
  let tiles = [], goals = new Set(), boxes = [], history = [];
  let px = 0, pz = 0, pDir = 0, steps = 0;
  let visX = 0, visZ = 0, winTimer = 0;
  let camAngle = 0.65, camPitch = 0.72, bgmStarted = false;
  let stageClearedAll = false;

  const key = (x, z) => `${x},${z}`;

  function loadStage(idx, tp) {
    stageIdx = ((idx % LEVELS.length) + LEVELS.length) % LEVELS.length;
    const rows = LEVELS[stageIdx];
    gridH = rows.length;
    gridW = Math.max(...rows.map((r) => r.length));
    tiles = [];
    goals = new Set();
    boxes = [];
    history = [];
    steps = 0;
    winTimer = 0;
    stageClearedAll = false;

    for (let z = 0; z < gridH; z++) {
      const row = [];
      for (let x = 0; x < gridW; x++) {
        const ch = rows[z][x] || " ";
        if (ch === "*") goals.add(key(x, z));
        if (ch === "&") { goals.add(key(x, z)); boxes.push({ x, z, vx: x, vz: z }); }
        if (ch === "$") boxes.push({ x, z, vx: x, vz: z });
        if (ch === "@") { px = x; pz = z; }
        if (ch === "+") { goals.add(key(x, z)); px = x; pz = z; }
        row.push(ch === " " ? 0 : ch === "#" ? 2 : 1);
      }
      tiles.push(row);
    }
    visX = px;
    visZ = pz;
    if (!bgmStarted && tp) {
      bgmStarted = true;
      tp.bgm(BGM);
    }
  }

  function hasBox(x, z) {
    return boxes.findIndex((b) => b.x === x && b.z === z);
  }

  function isCleared() {
    if (boxes.length === 0) return false;
    return boxes.every((b) => goals.has(key(b.x, b.z)));
  }

  function tryMove(dx, dz, tp) {
    if (winTimer > 0) return;
    pDir = Math.atan2(dx, dz);
    const nx = px + dx, nz = pz + dz;
    if (nz < 0 || nz >= gridH || nx < 0 || nx >= gridW || tiles[nz][nx] !== 1) return;
    const bIdx = hasBox(nx, nz);
    if (bIdx >= 0) {
      const bx = nx + dx, bz = nz + dz;
      if (bz < 0 || bz >= gridH || bx < 0 || bx >= gridW || tiles[bz][bx] !== 1 || hasBox(bx, bz) >= 0) {
        return;
      }
      history.push({ px, pz, boxes: boxes.map((b) => ({ x: b.x, z: b.z })) });
      boxes[bIdx].x = bx;
      boxes[bIdx].z = bz;
      px = nx; pz = nz;
      steps += 1;
      tp.sfx(goals.has(key(bx, bz)) ? SFX_LOCK : SFX_PUSH);
    } else {
      history.push({ px, pz, boxes: boxes.map((b) => ({ x: b.x, z: b.z })) });
      px = nx; pz = nz;
      steps += 1;
      tp.sfx(SFX_STEP);
    }

    if (isCleared()) {
      winTimer = 1.6;
      clearedCount = Math.max(clearedCount, stageIdx + 1);
      tp.save({ stage: (stageIdx + 1) % LEVELS.length, cleared: clearedCount });
      tp.sfx(SFX_CLEAR);
      if (stageIdx === LEVELS.length - 1) stageClearedAll = true;
    }
  }

  HakoPoly.run({
    id: "hako_shift",
    init(tp) {
      tp.light(0.5, 0.9, 0.4, 0.42);
      tp.fog(30, 32, 65);
      tp.prepareBgm(BGM); // make the song now, so it starts without a pause later
      botMesh = tp.loadGlb(ASSETS["bot.glb"]);
      blockMesh = tp.loadGlb(ASSETS["block.glb"]);
      beaconMesh = tp.loadGlb(ASSETS["beacon.glb"]);
      floorTileA = tp.box(0.96, 0.24, 0.96, 4);
      floorTileB = tp.box(0.96, 0.24, 0.96, 5);
      wallMesh = tp.box(0.94, 0.85, 0.94, [6, 6, 8, 3, 5, 5]);

      const saved = tp.load({ stage: 0, cleared: 0 });
      clearedCount = saved.cleared || 0;
      loadStage(saved.stage || 0, tp);

      tp.onGlbDrop((buf) => {
        try {
          botMesh = tp.loadGlb(buf);
        } catch {}
      });
    },

    update(tp) {
      const dt = tp.dt;

      // Camera orbit via L/R, Q/E, B/X button, or pointer drag
      if (tp.btn("l") || tp.btn("x")) camAngle -= 1.8 * dt;
      if (tp.btn("r") || tp.btn("b")) camAngle += 1.8 * dt;
      if (tp.ptr.down && (Math.abs(tp.ptr.dx) > 0 || Math.abs(tp.ptr.dy) > 0)) {
        camAngle -= tp.ptr.dx * 0.018;
        camPitch = Math.max(0.45, Math.min(1.15, camPitch + tp.ptr.dy * 0.01));
      }

      if (tp.autotest) {
        camAngle += 0.5 * dt;
        if (tp.frame % 36 === 0) {
          const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
          const d = dirs[((tp.frame / 36) | 0) % 4];
          tryMove(d[0], d[1], tp);
          if (history.length > 10) loadStage((stageIdx + 1) % LEVELS.length, tp);
        }
      } else {
        // Undo on A or stage reset on R
        if (tp.btnp("a") && history.length > 0 && winTimer <= 0) {
          const prev = history.pop();
          px = prev.px; pz = prev.pz;
          boxes = prev.boxes.map((b) => ({ ...b, vx: b.x, vz: b.z }));
          steps = Math.max(0, steps - 1);
          tp.sfx(SFX_STEP);
        }
        if (tp.btnp("reset") || tp.btnp("y")) loadStage(stageIdx, tp);
        if (tp.btnp("start")) loadStage((stageIdx + 1) % LEVELS.length, tp);

        // Grid directional input mapped relative to camera angle
        let dx = 0, dz = 0;
        if (tp.btnp("up")) dz = -1;
        else if (tp.btnp("down")) dz = 1;
        else if (tp.btnp("left")) dx = -1;
        else if (tp.btnp("right")) dx = 1;
        if (dx !== 0 || dz !== 0) {
          // Align directional movement with nearest quadrant of camAngle
          const q = Math.round(camAngle / (Math.PI * 0.5));
          const cq = Math.round(Math.cos(q * Math.PI * 0.5));
          const sq = Math.round(Math.sin(q * Math.PI * 0.5));
          const rx = dx * cq + dz * sq;
          const rz = -dx * sq + dz * cq;
          tryMove(rx, rz, tp);
        }
      }

      // Smooth visual interpolation
      const lerp = Math.min(1, dt * 16);
      visX += (px - visX) * lerp;
      visZ += (pz - visZ) * lerp;
      for (const b of boxes) {
        b.vx += (b.x - b.vx) * lerp;
        b.vz += (b.z - b.vz) * lerp;
      }

      if (winTimer > 0) {
        winTimer -= dt;
        if (winTimer <= 0) {
          loadStage(stageIdx + 1, tp);
        }
      }
    },

    draw(tp) {
      tp.cls(30);
      const cx = (gridW - 1) * 0.5;
      const cz = (gridH - 1) * 0.5;
      const dist = Math.max(gridW, gridH) * 1.18 + 1.8;
      const eyeX = cx + Math.sin(camAngle) * Math.cos(camPitch) * dist;
      const eyeY = Math.sin(camPitch) * dist + 1.6;
      const eyeZ = cz + Math.cos(camAngle) * Math.cos(camPitch) * dist;
      tp.cam([eyeX, eyeY, eyeZ], [cx, 0.4, cz], [0, 1, 0], 46);

      // Draw island tiles & walls
      for (let z = 0; z < gridH; z++) {
        for (let x = 0; x < gridW; x++) {
          const t = tiles[z][x];
          if (t === 0) continue;
          tp.mesh((x + z) & 1 ? floorTileA : floorTileB, { pos: [x, -0.12, z] });
          if (t === 2) {
            tp.mesh(wallMesh, { pos: [x, 0.42, z] });
          } else if (goals.has(key(x, z))) {
            tp.mesh(beaconMesh, { pos: [x, 0, z], rot: [0, tp.frame * 0.04, 0] });
          }
        }
      }

      // Draw GLB crates
      for (const b of boxes) {
        const onGoal = goals.has(key(b.x, b.z));
        tp.mesh(blockMesh, {
          pos: [b.vx, 0, b.vz],
          color: onGoal ? 22 : undefined,
        });
      }

      // Draw player GLB bot
      const botScale = botMesh.radius > 0 ? Math.min(1.2, 0.72 / botMesh.radius) : 1;
      tp.mesh(botMesh, {
        pos: [visX, 0.02 + Math.abs(Math.sin(tp.frame * 0.12)) * 0.05, visZ],
        rot: [0, pDir, 0],
        scale: botScale,
      });

      // HUD
      tp.rect(0, 0, tp.w, 13, 0);
      tp.text(5, 3, `ステージ ${stageIdx + 1}/${LEVELS.length}`, 10);
      tp.text(124, 3, `てかず ${steps}`, 22);
      tp.text(212, 3, `B:カメラ A:もどす`, 41);

      if (winTimer > 0) {
        tp.rect(74, 68, 172, 34, 2);
        tp.rectb(74, 68, 172, 34, 22);
        const msg = stageClearedAll ? "ぜんぶクリア!" : "ステージ クリア!";
        tp.text((tp.w - tp.textW(msg)) / 2, 81, msg, 22);
      }
    },
  });
})();
