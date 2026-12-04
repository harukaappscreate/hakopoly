import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function srgbToLinear(hex) {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const f = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255), 1.0];
}

function makePartBuilder() {
  const pos = [];
  const norm = [];
  const col = [];
  const idx = [];

  function addTri(a, b, c, colorHex) {
    const lin = srgbToLinear(colorHex);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const base = pos.length / 3;
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      norm.push(nx, ny, nz);
      col.push(lin[0], lin[1], lin[2]);
    }
    idx.push(base, base + 1, base + 2);
  }

  function addQuad(a, b, c, d, colorHex) {
    addTri(a, b, c, colorHex);
    addTri(a, c, d, colorHex);
  }

  function addBox(cx, cy, cz, sx, sy, sz, colorHex) {
    const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
    const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
    const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
    addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], colorHex);
    addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], colorHex);
    addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], colorHex);
    addQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], colorHex);
    addQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], colorHex);
    addQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], colorHex);
  }

  function addOcta(cx, cy, cz, rx, ry, rz, topHex, botHex) {
    const top = [cx, cy + ry, cz];
    const bot = [cx, cy - ry, cz];
    const ring = [
      [cx + rx, cy, cz],
      [cx, cy, cz - rz],
      [cx - rx, cy, cz],
      [cx, cy, cz + rz],
    ];
    for (let i = 0; i < 4; i++) {
      const a = ring[i], b = ring[(i + 1) % 4];
      addTri(a, b, top, topHex);
      addTri(b, a, bot, botHex || topHex);
    }
  }

  function addPyramid(cx, cy, cz, bw, h, bd, colorHex) {
    const hw = bw * 0.5, hd = bd * 0.5;
    const apex = [cx, cy + h, cz];
    const p0 = [cx - hw, cy, cz + hd], p1 = [cx + hw, cy, cz + hd];
    const p2 = [cx + hw, cy, cz - hd], p3 = [cx - hw, cy, cz - hd];
    addTri(p0, p1, apex, colorHex);
    addTri(p1, p2, apex, colorHex);
    addTri(p2, p3, apex, colorHex);
    addTri(p3, p0, apex, colorHex);
    addQuad(p3, p2, p1, p0, colorHex);
  }

  function addTorusRing(rOuter, rInner, halfDepth, segs, colorHex) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const o0f = [c0 * rOuter, s0 * rOuter, halfDepth];
      const o1f = [c1 * rOuter, s1 * rOuter, halfDepth];
      const i0f = [c0 * rInner, s0 * rInner, halfDepth];
      const i1f = [c1 * rInner, s1 * rInner, halfDepth];
      const o0b = [c0 * rOuter, s0 * rOuter, -halfDepth];
      const o1b = [c1 * rOuter, s1 * rOuter, -halfDepth];
      const i0b = [c0 * rInner, s0 * rInner, -halfDepth];
      const i1b = [c1 * rInner, s1 * rInner, -halfDepth];
      addQuad(i0f, o0f, o1f, i1f, colorHex);
      addQuad(o0b, i0b, i1b, o1b, colorHex);
      addQuad(o0f, o0b, o1b, o1f, colorHex);
      addQuad(i0b, i0f, i1f, i1b, colorHex);
    }
  }

  return { pos, norm, col, idx, addTri, addQuad, addBox, addOcta, addPyramid, addTorusRing };
}

function encodeGlb(builder) {
  const vCount = builder.pos.length / 3;
  let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
  for (let i = 0; i < builder.pos.length; i += 3) {
    const x = builder.pos[i], y = builder.pos[i + 1], z = builder.pos[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const posBuf = Buffer.from(new Float32Array(builder.pos).buffer);
  const nrmBuf = Buffer.from(new Float32Array(builder.norm).buffer);
  const colBuf = Buffer.from(new Float32Array(builder.col).buffer);
  const idxBuf = Buffer.from(new Uint16Array(builder.idx).buffer);

  const align4 = (n) => (n + 3) & ~3;
  const off0 = 0;
  const off1 = off0 + align4(posBuf.length);
  const off2 = off1 + align4(nrmBuf.length);
  const off3 = off2 + align4(colBuf.length);
  const binLen = off3 + align4(idxBuf.length);
  const bin = Buffer.alloc(binLen);
  posBuf.copy(bin, off0);
  nrmBuf.copy(bin, off1);
  colBuf.copy(bin, off2);
  idxBuf.copy(bin, off3);

  const gltf = {
    asset: { version: "2.0", generator: "hakopoly-make-glb" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.1,
          roughnessFactor: 0.7,
        },
      },
    ],
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: off0, byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: off1, byteLength: nrmBuf.length, target: 34962 },
      { buffer: 0, byteOffset: off2, byteLength: colBuf.length, target: 34962 },
      { buffer: 0, byteOffset: off3, byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vCount, type: "VEC3", min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: vCount, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: vCount, type: "VEC3" },
      { bufferView: 3, componentType: 5123, count: builder.idx.length, type: "SCALAR" },
    ],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);

  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(out, 20);

  const binHdr = 20 + jsonBuf.length;
  out.writeUInt32LE(bin.length, binHdr);
  out.writeUInt32LE(0x004e4942, binHdr + 4);
  bin.copy(out, binHdr + 8);
  return out;
}

function buildShip() {
  const b = makePartBuilder();
  // Fuselage core
  b.addBox(0, 0, 0.1, 0.48, 0.28, 1.1, "#4fa4f7");
  // Tapered nose cone
  b.addTri([-0.24, 0.14, -0.45], [0.24, 0.14, -0.45], [0, 0.02, -1.05], "#8ae0ff");
  b.addTri([0.24, -0.14, -0.45], [-0.24, -0.14, -0.45], [0, 0.02, -1.05], "#29549c");
  b.addTri([0.24, 0.14, -0.45], [0.24, -0.14, -0.45], [0, 0.02, -1.05], "#3b7dd8");
  b.addTri([-0.24, -0.14, -0.45], [-0.24, 0.14, -0.45], [0, 0.02, -1.05], "#3b7dd8");
  // Golden canopy
  b.addBox(0, 0.18, -0.08, 0.28, 0.16, 0.45, "#fee761");
  // Twin swept wings
  b.addQuad([-0.24, 0.02, -0.2], [-1.08, -0.06, 0.35], [-1.0, 0.04, 0.55], [-0.24, 0.08, 0.4], "#dde5f0");
  b.addQuad([1.08, -0.06, 0.35], [0.24, 0.02, -0.2], [0.24, 0.08, 0.4], [1.0, 0.04, 0.55], "#dde5f0");
  b.addQuad([-1.08, -0.06, 0.35], [-0.24, 0.02, -0.2], [-0.24, -0.05, 0.4], [-1.0, -0.08, 0.55], "#657392");
  b.addQuad([0.24, 0.02, -0.2], [1.08, -0.06, 0.35], [1.0, -0.08, 0.55], [0.24, -0.05, 0.4], "#657392");
  // Coral wingtip blasters + tail fin + glowing engine thruster
  b.addBox(-1.02, 0.0, 0.4, 0.12, 0.18, 0.48, "#e43b44");
  b.addBox(1.02, 0.0, 0.4, 0.12, 0.18, 0.48, "#e43b44");
  b.addBox(0, 0.24, 0.42, 0.1, 0.28, 0.36, "#e43b44");
  b.addBox(0, 0, 0.68, 0.32, 0.18, 0.12, "#fee761");
  return encodeGlb(b);
}

function buildRing() {
  const b = makePartBuilder();
  b.addTorusRing(1.35, 1.0, 0.16, 10, "#f7b538");
  b.addTorusRing(1.02, 0.86, 0.08, 10, "#41debf");
  return encodeGlb(b);
}

function buildCrystal() {
  const b = makePartBuilder();
  b.addOcta(0, 0, 0, 0.48, 0.82, 0.48, "#8ae0ff", "#28a6b5");
  return encodeGlb(b);
}

function buildBot() {
  const b = makePartBuilder();
  // Legs / boots
  b.addBox(-0.18, 0.14, 0, 0.2, 0.28, 0.28, "#333c57");
  b.addBox(0.18, 0.14, 0, 0.2, 0.28, 0.28, "#333c57");
  // Torso
  b.addBox(0, 0.52, 0, 0.56, 0.48, 0.42, "#4fa4f7");
  b.addBox(0, 0.52, 0.23, 0.32, 0.24, 0.04, "#dde5f0");
  // Arms
  b.addBox(-0.38, 0.52, 0, 0.16, 0.36, 0.18, "#8b9bb4");
  b.addBox(0.38, 0.52, 0, 0.16, 0.36, 0.18, "#8b9bb4");
  // Head & glowing visor
  b.addBox(0, 0.96, 0, 0.52, 0.4, 0.44, "#ffffff");
  b.addBox(0, 0.97, 0.23, 0.4, 0.16, 0.05, "#fee761");
  // Antenna stalk + red gem
  b.addBox(0, 1.24, 0, 0.08, 0.18, 0.08, "#657392");
  b.addBox(0, 1.36, 0, 0.16, 0.14, 0.16, "#e43b44");
  return encodeGlb(b);
}

function buildBlock() {
  const b = makePartBuilder();
  b.addBox(0, 0.45, 0, 0.84, 0.84, 0.84, "#28a6b5");
  b.addBox(0, 0.45, 0, 0.62, 0.9, 0.62, "#94f7e6");
  b.addBox(0, 0.45, 0, 0.9, 0.62, 0.62, "#94f7e6");
  b.addBox(0, 0.45, 0, 0.62, 0.62, 0.9, "#94f7e6");
  return encodeGlb(b);
}

function buildBeacon() {
  const b = makePartBuilder();
  b.addBox(0, 0.05, 0, 0.82, 0.1, 0.82, "#f7b538");
  b.addOcta(0, 0.52, 0, 0.24, 0.32, 0.24, "#fff7b2", "#e88234");
  return encodeGlb(b);
}

const outputs = [
  ["samples/star_drift/assets/ship.glb", buildShip()],
  ["samples/star_drift/assets/ring.glb", buildRing()],
  ["samples/star_drift/assets/crystal.glb", buildCrystal()],
  ["samples/hako_shift/assets/bot.glb", buildBot()],
  ["samples/hako_shift/assets/block.glb", buildBlock()],
  ["samples/hako_shift/assets/beacon.glb", buildBeacon()],
];

for (const [rel, buf] of outputs) {
  writeFileSync(path.join(ROOT, rel), buf);
  console.log(`Generated ${rel} (${buf.length} B)`);
}
