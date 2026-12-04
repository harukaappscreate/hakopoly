// STAR DRIFT — Original 3D GLB Space Runner for HakoPoly (MIT, Copyright (c) 2026 haruka_apps)
(function () {
  const ASSETS = globalThis.__HAKOPOLY_ASSETS__ || {};

  // Original 4ch Pyxel-compatible MML BGM (~10.67s @ T180)
  const BGM = [
    "T180 @1 Q85 V96 O5 L8 [E.E.G A4G4 E4D4 C4D4 E.G.B >C4<B4 A4G4 E2]2",
    "T180 @2 Q75 V78 O4 L8 [E4B4G4B4 D4A4F#4A4 C4G4E4G4 D4A4B4A4]2",
    "T180 @0 Q90 V92 O2 L8 [E16R16E8E8R8 G16R16G8A8R8 C16R16C8D8R8 E16R16E8B8G8]2",
    "T180 @3 Q60 V80 O4 L8 @ENV1{127,4,0} @ENV1 [C8R8 C8C8 G8R8 C8R8 C8R8 C8C8 >C16C16R8< C8R8]2",
  ];

  const SFX_RING = "T200 @1 Q90 V110 O5 L16 E G B >E4";
  const SFX_CRYSTAL = "T210 @2 Q85 V105 O6 L16 C E G";
  const SFX_HIT = "T160 @3 Q70 V115 O3 L16 @ENV1{127,8,0} @ENV1 G F D C4";
  const SFX_START = "T180 @1 Q90 V105 O5 L16 C E G >C8< G8 >C4";

  let shipMesh, ringMesh, crystalMesh, pillarMesh, shieldMesh;
  let state = "title";
  let px = 0, py = 0, vx = 0, vy = 0;
  let score = 0, bestScore = 0, combo = 0, hp = 3, invuln = 0, speed = 22;
  let items = [];
  let stars = [];
  let nextSpawnZ = -24;
  let rng = 1337;

  function rand() {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  }

  function resetRun(tp) {
    px = 0; py = 0; vx = 0; vy = 0;
    score = 0; combo = 0; hp = 3; invuln = 0; speed = 22;
    items = [];
    nextSpawnZ = -26;
    rng = 20261205;
    for (let z = -22; z >= -110; z -= 14) {
      spawnGate(z);
    }
    state = "play";
    tp.sfx(SFX_START);
    tp.bgm(BGM);
  }

  function spawnGate(zPos) {
    const laneX = (rand() - 0.5) * 8.4;
    const laneY = (rand() - 0.5) * 3.8;
    const kindRoll = rand();
    if (kindRoll < 0.48) {
      items.push({ type: "ring", x: laneX, y: laneY, z: zPos, rot: rand() * 6.28, hit: false });
      items.push({ type: "crystal", x: laneX, y: laneY, z: zPos - 5, rot: 0, hit: false });
    } else if (kindRoll < 0.78) {
      items.push({ type: "pillar", x: laneX, y: -2.2, z: zPos, rot: 0, hit: false });
      const altX = laneX > 0 ? laneX - 4.2 : laneX + 4.2;
      items.push({ type: "crystal", x: altX, y: 0.4, z: zPos, rot: 0, hit: false });
    } else {
      items.push({ type: "ring", x: laneX, y: laneY, z: zPos, rot: 0, hit: false });
      items.push({ type: "pillar", x: laneX + (laneX > 0 ? -3.4 : 3.4), y: -2.2, z: zPos - 2, rot: 0, hit: false });
    }
  }

  HakoPoly.run({
    id: "star_drift",
    init(tp) {
      tp.light(0.45, 0.85, 0.35, 0.38);
      tp.fog(1, 55, 118);
      tp.prepareBgm(BGM); // make the song now, so it starts without a pause later
      shipMesh = tp.loadGlb(ASSETS["ship.glb"]);
      ringMesh = tp.loadGlb(ASSETS["ring.glb"]);
      crystalMesh = tp.loadGlb(ASSETS["crystal.glb"]);
      pillarMesh = tp.box(1.5, 4.4, 1.5, 14);
      shieldMesh = tp.sphere(0.42, 8, 5, 41);

      const saved = tp.load({ best: 0 });
      bestScore = saved.best || 0;

      for (let i = 0; i < 42; i++) {
        stars.push({
          x: (rand() - 0.5) * 58,
          y: rand() * 18 - 2,
          z: -rand() * 110 - 8,
          c: i % 3 === 0 ? 41 : i % 3 === 1 ? 22 : 10,
        });
      }

      tp.onGlbDrop((buf) => {
        try {
          shipMesh = tp.loadGlb(buf);
        } catch {}
      });

      if (tp.autotest) {
        resetRun(tp);
      }
    },

    update(tp) {
      const dt = tp.dt;

      for (const s of stars) {
        s.z += speed * 0.85 * dt;
        if (s.z > 2) {
          s.z -= 115;
          s.x = (rand() - 0.5) * 58;
          s.y = rand() * 18 - 2;
        }
      }

      if (state === "title") {
        px = Math.sin(tp.frame * 0.04) * 2.2;
        py = Math.cos(tp.frame * 0.05) * 0.7;
        if (tp.btnp("a") || tp.btnp("start") || tp.ptr.pressed) {
          resetRun(tp);
        }
        return;
      }

      if (state === "over") {
        if (tp.btnp("a") || tp.btnp("start") || tp.btnp("reset") || tp.ptr.pressed) {
          resetRun(tp);
        }
        return;
      }

      // Active gameplay
      let ax = 0, ay = 0;
      if (tp.autotest) {
        // Gentle autopilot towards nearest active ring/crystal for 60s benchmark
        let target = null, bestZ = -999;
        for (const it of items) {
          if (!it.hit && it.type !== "pillar" && it.z < 0 && it.z > bestZ) {
            bestZ = it.z;
            target = it;
          }
        }
        if (target) {
          ax = Math.max(-1, Math.min(1, (target.x - px) * 0.85));
          ay = Math.max(-1, Math.min(1, (target.y - py) * 0.85));
        } else {
          ax = Math.cos(tp.frame * 0.05) * 0.6;
        }
      } else {
        if (tp.btn("left")) ax -= 1;
        if (tp.btn("right")) ax += 1;
        if (tp.btn("up")) ay += 1;
        if (tp.btn("down")) ay -= 1;
        if (tp.ptr.down) {
          ax = Math.max(-1, Math.min(1, (tp.ptr.x - tp.w * 0.5) / 85 - px * 0.15));
          ay = Math.max(-1, Math.min(1, (tp.h * 0.52 - tp.ptr.y) / 55 - py * 0.25));
        }
      }

      vx += (ax * 11.5 - vx) * Math.min(1, dt * 10);
      vy += (ay * 7.5 - vy) * Math.min(1, dt * 10);
      px = Math.max(-5.2, Math.min(5.2, px + vx * dt));
      py = Math.max(-2.2, Math.min(3.2, py + vy * dt));

      speed = Math.min(42, 22 + score * 0.004);
      if (invuln > 0) invuln = Math.max(0, invuln - dt);

      for (const it of items) {
        it.z += speed * dt;
        it.rot += 2.2 * dt;
        if (!it.hit && it.z > -1.35 && it.z < 1.1) {
          const dx = Math.abs(it.x - px);
          const dy = Math.abs(it.y - py);
          if (it.type === "ring" && dx < 1.35 && dy < 1.35) {
            it.hit = true;
            combo += 1;
            score += 100 + Math.min(combo, 10) * 20;
            tp.sfx(SFX_RING);
          } else if (it.type === "crystal" && dx < 1.1 && dy < 1.1) {
            it.hit = true;
            score += 50;
            tp.sfx(SFX_CRYSTAL);
          } else if (it.type === "pillar" && dx < 1.05 && py < 0.7 && invuln <= 0 && !tp.autotest) {
            it.hit = true;
            combo = 0;
            hp -= 1;
            invuln = 1.4;
            tp.sfx(SFX_HIT);
            if (hp <= 0) {
              state = "over";
              if (score > bestScore) {
                bestScore = score;
                tp.save({ best: bestScore });
              }
            }
          }
        }
      }

      items = items.filter((it) => it.z < 5);
      nextSpawnZ += speed * dt;
      while (nextSpawnZ > -108) {
        nextSpawnZ -= 14;
        spawnGate(nextSpawnZ);
      }

      if (score > bestScore) {
        bestScore = score;
      }
    },

    draw(tp) {
      tp.cls(1);
      tp.cam([px * 0.45, 2.35 + py * 0.25, 5.2], [px * 0.2, py * 0.15, -18], [0, 1, 0], 60);

      // Stars
      for (const s of stars) {
        tp.dot3([s.x, s.y, s.z], 0, s.c);
      }

      // Scrolling synth grid floor at y = -3.4
      const gzOff = (tp.frame * speed * 0.016) % 6;
      for (let gx = -12; gx <= 12; gx += 4) {
        tp.line3([gx, -3.4, 4], [gx, -3.4, -106], gx === 0 ? 39 : 37);
      }
      for (let gz = 0; gz >= -104; gz -= 6) {
        const z = gz + gzOff;
        tp.line3([-12, -3.4, z], [12, -3.4, z], 38);
      }

      // World objects
      for (const it of items) {
        if (it.hit) continue;
        if (it.type === "ring") {
          tp.mesh(ringMesh, { pos: [it.x, it.y, it.z], rot: [0, 0, it.rot], scale: 1.05, doubleSided: true });
        } else if (it.type === "crystal") {
          tp.mesh(crystalMesh, { pos: [it.x, it.y + Math.sin(it.rot * 2) * 0.2, it.z], rot: [0, it.rot, 0], scale: 0.9 });
        } else {
          tp.mesh(pillarMesh, { pos: [it.x, -1.2, it.z], color: 14 });
        }
      }

      // Player ship GLB (blinks briefly on hit)
      if (state !== "over" && (invuln <= 0 || ((tp.frame >> 2) & 1) === 0)) {
        const sc = shipMesh.radius > 0 ? Math.min(1.5, 1.35 / shipMesh.radius) : 1;
        tp.mesh(shipMesh, {
          pos: [px, py, 0],
          rot: [vy * 0.05, 0, -vx * 0.06],
          scale: sc,
        });
      }

      // HUD
      tp.rect(0, 0, tp.w, 13, 0);
      tp.text(5, 3, `スコア ${score}`, 10);
      tp.text(122, 3, `コンボ ${combo}`, 22);
      tp.text(224, 3, `ハイ ${bestScore}`, 35);
      for (let i = 0; i < 3; i++) {
        tp.rect(tp.w - 30 + i * 9, 4, 7, 5, i < hp ? 34 : 3);
      }

      if (state === "title") {
        tp.rect(52, 46, 216, 62, 2);
        tp.rectb(52, 46, 216, 62, 41);
        const t1 = "STAR DRIFT";
        tp.text((tp.w - tp.textW(t1, 2)) / 2, 56, t1, 22, 2);
        const t2 = "スペース・タップで スタート!";
        tp.text((tp.w - tp.textW(t2)) / 2, 78, t2, 10);
        const t3 = "WASD・やじるしで いどう / .glbドロップOK";
        tp.text((tp.w - tp.textW(t3, 1, false)) / 2, 92, t3, 41);
      } else if (state === "over") {
        tp.rect(58, 52, 204, 56, 2);
        tp.rectb(58, 52, 204, 56, 14);
        const g1 = "ゲームオーバー";
        tp.text((tp.w - tp.textW(g1)) / 2, 62, g1, 15);
        const g2 = `スコア ${score}`;
        tp.text((tp.w - tp.textW(g2)) / 2, 76, g2, 22);
        const g3 = "エンター・A・タップで リトライ";
        tp.text((tp.w - tp.textW(g3)) / 2, 91, g3, 10);
      }
    },
  });
})();
