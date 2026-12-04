import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAll } from "../scripts/build_single_html.mjs";
import { parseGlb } from "../src/glb.js";
import { Renderer } from "../src/renderer.js";
import { getMmlDurationSec, renderBgmChannelsToPcm16, renderMmlToPcm16 } from "../src/audio.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const TMP_DIR = "/tmp/hakopoly_verify";

function writeWav(filePath, pcm16, sampleRate = 22050) {
  const dataLen = pcm16.length * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataLen, 40);
  Buffer.from(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength).copy(buf, 44);
  writeFileSync(filePath, buf);
}

// Extract BGM/SFX strings dynamically from sample games so tests verify the exact live MMLs.
function extractGameAudio(relPath) {
  const code = readFileSync(path.join(ROOT, relPath), "utf8");
  const bgmMatch = code.match(/const BGM = (\[[\s\S]*?\]);/);
  assert.ok(bgmMatch, `Missing BGM in ${relPath}`);
  const bgm = JSON.parse(
    bgmMatch[1].replace(/,(\s*\])/g, "$1")
  );
  return { bgm, code };
}

// BFS Sokoban solvability checker for all HAKO SHIFT stages
function solveSokoban(rows) {
  const H = rows.length;
  const W = Math.max(...rows.map((r) => r.length));
  const walls = new Set();
  const goals = new Set();
  let px = 0, pz = 0;
  const boxes = [];
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const ch = rows[z][x] || " ";
      if (ch === "#" || ch === " ") walls.add(`${x},${z}`);
      if (ch === "*" || ch === "&" || ch === "+") goals.add(`${x},${z}`);
      if (ch === "$" || ch === "&") boxes.push([x, z]);
      if (ch === "@" || ch === "+") { px = x; pz = z; }
    }
  }
  const goalKey = [...goals].sort().join("|");
  const encode = (x, z, bs) => `${x},${z};${bs.map((b) => `${b[0]},${b[1]}`).sort().join("|")}`;
  const q = [[px, pz, boxes, 0]];
  const seen = new Set([encode(px, pz, boxes)]);
  let qi = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (qi < q.length && seen.size < 200000) {
    const [x, z, bs, d] = q[qi++];
    if (bs.map((b) => `${b[0]},${b[1]}`).sort().join("|") === goalKey) {
      return { solvable: true, steps: d, states: seen.size };
    }
    for (const [dx, dz] of dirs) {
      const nx = x + dx, nz = z + dz;
      if (walls.has(`${nx},${nz}`)) continue;
      const bi = bs.findIndex((b) => b[0] === nx && b[1] === nz);
      let nbs = bs;
      if (bi >= 0) {
        const bx = nx + dx, bz = nz + dz;
        if (walls.has(`${bx},${bz}`) || bs.some((b) => b[0] === bx && b[1] === bz)) continue;
        nbs = bs.map((b, i) => (i === bi ? [bx, bz] : b));
      }
      const k = encode(nx, nz, nbs);
      if (!seen.has(k)) {
        seen.add(k);
        q.push([nx, nz, nbs, d + 1]);
      }
    }
  }
  return { solvable: false, states: seen.size };
}

function runHygieneAudit() {
  const checkDirs = ["src", "vendor", "samples", "dist", "scripts", "index.html", "README.md"];
  const files = [];
  for (const entry of checkDirs) {
    const full = path.join(ROOT, entry);
    const walk = (p) => {
      try {
        for (const f of readdirSync(p, { withFileTypes: true })) {
          const fp = path.join(p, f.name);
          if (f.isDirectory()) walk(fp);
          else if (/\.(js|mjs|html|md)$/.test(f.name)) files.push(fp);
        }
      } catch {
        files.push(p);
      }
    };
    walk(full);
  }

  for (const fp of files) {
    const rel = path.relative(ROOT, fp);
    const txt = readFileSync(fp, "utf8");
    assert.equal(/\/Users\//.test(txt), false, `Absolute /Users/ path leak in ${rel}`);
    assert.equal(/192\.168\.50\./.test(txt), false, `Private LAN IP leak in ${rel}`);
    // Disallow standalone version tags like v1 / v2 (ignore CSS/internal words like vpad/v1 inside minified code? Check dist HTML/README/index cleanly)
    if (rel === "README.md" || rel === "index.html" || rel.startsWith("samples/")) {
      assert.equal(/\bv[0-9]+\b/.test(txt), false, `Version tag found in ${rel}`);
    }
    // Check haruka never appears unless followed by _apps or -apps
    const bareHaruka = txt.replace(/haruka(?:[-_]apps|appscreate)/gi, "");
    assert.equal(/haruka/i.test(bareHaruka), false, `Bare real name found in ${rel}`);
  }

  for (const htmlRel of ["dist/star_drift.html", "dist/hako_shift.html"]) {
    const fullHtml = readFileSync(path.join(ROOT, htmlRel), "utf8");
    // The license comment at the top names Pyxel's URL as text; it is not loaded.
    assert.ok(fullHtml.includes("Takashi Kitao") && fullHtml.includes("Copyright (c) 2026 haruka_apps"), `License notice missing in ${htmlRel}`);
    const html = fullHtml.replace(/^<!DOCTYPE html>\n<!--[\s\S]*?-->\n/, "");
    assert.equal(/https?:\/\//i.test(html), false, `External URL found in ${htmlRel}`);
    assert.equal(/<script[^>]+src=/i.test(html), false, `External script tag found in ${htmlRel}`);
    assert.equal(/<link[^>]+href=(?!["']?data:)/i.test(html), false, `External link tag found in ${htmlRel}`);
    assert.ok(html.includes("Web Game Virtual Pad (STANDARD GAMEPAD)"), `web-game-vpad missing in ${htmlRel}`);
  }
}

async function main() {
  const report = buildAll();
  assert.ok(report.engineBytes <= 65536, `Engine exceeds 64KB: ${report.engineBytes}`);

  // Test GLB parser + Renderer + Font rendering across all 6 original .glb models
  const renderer = new Renderer();
  const glbPaths = [
    "samples/star_drift/assets/ship.glb",
    "samples/star_drift/assets/ring.glb",
    "samples/star_drift/assets/crystal.glb",
    "samples/hako_shift/assets/bot.glb",
    "samples/hako_shift/assets/block.glb",
    "samples/hako_shift/assets/beacon.glb",
  ];
  for (const rel of glbPaths) {
    const mesh = parseGlb(readFileSync(path.join(ROOT, rel)));
    assert.ok(mesh.parts.length >= 1 && mesh.radius > 0.1, `Invalid GLB mesh ${rel}`);
    renderer.cls(0);
    renderer.setCamera([0, 1.5, 4.0], [0, 0, 0]);
    renderer.drawMesh(mesh, { pos: [0, 0, 0], rot: [0.3, 0.5, 0] });
    const nonZeroPx = renderer.fb.reduce((a, v) => a + (v !== 0 ? 1 : 0), 0);
    assert.ok(nonZeroPx > 50, `${rel} rendered too few pixels: ${nonZeroPx}`);
  }

  // Test haruka_apps 6x6 and 8x8 Japanese text rendering
  renderer.cls(0);
  renderer.text(4, 4, "ABC 123", 10);
  const pxAscii = renderer.fb.reduce((a, v) => a + (v === 10 ? 1 : 0), 0);
  assert.ok(pxAscii > 20, "6x6 font failed to draw");

  renderer.cls(0);
  renderer.text(4, 4, "スコア ステージ クリア!", 22);
  const pxJa = renderer.fb.reduce((a, v) => a + (v === 22 ? 1 : 0), 0);
  assert.ok(pxJa > 80, "8x8 Japanese font failed to draw");

  // Render JS audio WAVs for Pyxel 3.0.5 parity verification
  mkdirSync(TMP_DIR, { recursive: true });
  const sd = extractGameAudio("samples/star_drift/game.js");
  const hs = extractGameAudio("samples/hako_shift/game.js");

  // Verify every HAKO SHIFT stage is solvable via BFS
  const lvMatch = hs.code.match(/const LEVELS = (\[[\s\S]*?\n  \]);/);
  assert.ok(lvMatch, "Missing LEVELS in hako_shift/game.js");
  const levels = Function(`"use strict"; return (${lvMatch[1]});`)();
  const stageSteps = levels.map((rows, idx) => {
    const res = solveSokoban(rows);
    assert.equal(res.solvable, true, `HAKO SHIFT Stage ${idx + 1} is unsolvable!`);
    assert.ok(res.steps > 0, `HAKO SHIFT Stage ${idx + 1} has 0 steps`);
    return { stage: idx + 1, steps: res.steps, states: res.states };
  });
  console.log("HAKO_SHIFT_SOLVABILITY_OK", JSON.stringify(stageSteps));

  const sdDur = Math.max(...sd.bgm.map((m) => getMmlDurationSec(m)));
  const hsDur = Math.max(...hs.bgm.map((m) => getMmlDurationSec(m)));
  writeWav(path.join(TMP_DIR, "star_drift_bgm.wav"), renderBgmChannelsToPcm16(sd.bgm, sdDur));
  writeWav(path.join(TMP_DIR, "hako_shift_bgm.wav"), renderBgmChannelsToPcm16(hs.bgm, hsDur));
  writeWav(path.join(TMP_DIR, "sfx_ring.wav"), renderMmlToPcm16("T200 @1 Q90 V110 O5 L16 E G B >E4", { durationSec: getMmlDurationSec("T200 @1 Q90 V110 O5 L16 E G B >E4") }));
  writeWav(path.join(TMP_DIR, "sfx_hit.wav"), renderMmlToPcm16("T160 @3 Q70 V115 O3 L16 @ENV1{127,8,0} @ENV1 G F D C4", { durationSec: getMmlDurationSec("T160 @3 Q70 V115 O3 L16 @ENV1{127,8,0} @ENV1 G F D C4") }));

  writeFileSync(
    path.join(TMP_DIR, "audio_meta.json"),
    JSON.stringify({ star_drift_bgm: { bgm: sd.bgm, dur: sdDur }, hako_shift_bgm: { bgm: hs.bgm, dur: hsDur } }, null, 2)
  );

  runHygieneAudit();
  console.log("ENGINE_AND_HYGIENE_VERIFIED", JSON.stringify(report));
}

main().catch((err) => {
  console.error("VERIFY_ENGINE_FAILED:", err);
  process.exit(1);
});
