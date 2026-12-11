import { linearToSrgbByte, nearestColor } from "./palette.js";

const GLTF_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function toUint8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input === "string") {
    const clean = input.includes(",") ? input.split(",").pop() : input;
    if (typeof atob === "function") {
      const bin = atob(clean);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return u8;
    }
    return new Uint8Array(Buffer.from(clean, "base64"));
  }
  throw new Error("Unsupported GLB input type");
}

// column-major 4x4: out = a x b
export function mulInto(o, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4]     = a[0] * b0 + a[4] * b1 + a[8] * b2  + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2  + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return o;
}

export const mulMat4 = (a, b) => mulInto(new Float32Array(16), a, b);

export function nodeMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    return Float32Array.from(node.matrix);
  }
  const t = node.translation || [0, 0, 0];
  const r = node.rotation || [0, 0, 0, 1];
  const s = node.scale || [1, 1, 1];
  const x = r[0], y = r[1], z = r[2], w = r[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return new Float32Array([
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0],       (xz - wy) * s[0],       0,
    (xy - wz) * s[1],       (1 - (xx + zz)) * s[1], (yz + wx) * s[1],       0,
    (xz + wy) * s[2],       (yz - wx) * s[2],       (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ]);
}

function normalMat3(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  let det = a00 * b01 + a01 * b11 + a02 * b21;
  if (Math.abs(det) < 1e-12) return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  det = 1 / det;
  // Transpose-inverse stored column-major for vector transform
  return new Float32Array([
    b01 * det, b11 * det, b21 * det,
    (-a22 * a01 + a02 * a21) * det, (a22 * a00 - a02 * a20) * det, (-a21 * a00 + a01 * a20) * det,
    (a12 * a01 - a02 * a11) * det, (-a12 * a00 + a02 * a10) * det, (a11 * a00 - a01 * a10) * det,
  ]);
}

function readAccessor(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const nComp = TYPE_COMPS[acc.type];
  const compType = acc.componentType;
  const compSize = COMP_BYTES[compType];
  const stride = bv.byteStride || nComp * compSize;
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = compType === 5123 ? new Uint16Array(acc.count * nComp)
    : compType === 5125 ? new Uint32Array(acc.count * nComp)
    : new Float32Array(acc.count * nComp);

  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    for (let k = 0; k < nComp; k++) {
      const p = off + k * compSize;
      let val = 0;
      if (compType === 5126) val = dv.getFloat32(p, true);
      else if (compType === 5123) val = dv.getUint16(p, true);
      else if (compType === 5125) val = dv.getUint32(p, true);
      else if (compType === 5121) val = dv.getUint8(p);
      else if (compType === 5122) val = dv.getInt16(p, true);
      else if (compType === 5120) val = dv.getInt8(p);
      if (acc.normalized && compType !== 5126) {
        if (compType === 5121) val /= 255;
        else if (compType === 5123) val /= 65535;
        else if (compType === 5120) val = Math.max(-1, val / 127);
        else if (compType === 5122) val = Math.max(-1, val / 32767);
      }
      out[i * nComp + k] = val;
    }
  }
  return { data: out, count: acc.count, nComp };
}

// Longest side a texture keeps (bigger pictures are shrunk with nearest sampling, no blur).
const MAX_TEX = 512;

/**
 * Decodes one GLB image to RGBA pixels (once per image; parts share it).
 * `data[i] = 255` marks a see-through texel; `cover` (0..16 per texel) is set for BLEND pictures.
 * Returns a Promise, or null when there is no browser image decoder (e.g. Node).
 */
function decodeImage(gltf, bin, imgIdx) {
  const im = gltf.images?.[imgIdx], bv = gltf.bufferViews[im?.bufferView];
  if (!globalThis.createImageBitmap || typeof document == "undefined" || !bv) return null;
  const o = bv.byteOffset || 0;
  return createImageBitmap(new Blob([bin.subarray(o, o + bv.byteLength)], { type: im.mimeType || "image/png" })).then((bmp) => {
    const k = Math.min(1, MAX_TEX / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k) || 1, h = Math.round(bmp.height * k) || 1;
    const ctx = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bmp, 0, 0, w, h);
    return { w, h, px: ctx.getImageData(0, 0, w, h).data };
  });
}

// RGBA pixels -> palette indices for one alpha mode
function toPalette({ w, h, px }, mode, cut) {
  const data = new Uint8Array(w * h);
  let cover = null;
  for (let i = 0; i < w * h; i++) {
    const al = px[i * 4 + 3];
    if (mode == "MASK" ? al < cut * 255 : mode == "BLEND" && al < 8) data[i] = 255;
    else {
      if (mode == "BLEND" && al < 248) (cover ||= new Uint8Array(w * h).fill(16))[i] = al >> 4;
      data[i] = nearestColor(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    }
  }
  return { w, h, data, cover };
}

// Affine inverse of a node matrix (3x3 from normalMat3 = transpose of the inverse).
function invertMat4(m) {
  const n = normalMat3(m);
  const o = new Float32Array([n[0], n[3], n[6], 0, n[1], n[4], n[7], 0, n[2], n[5], n[8], 0, 0, 0, 0, 1]);
  for (let r = 0; r < 3; r++) o[12 + r] = -(o[r] * m[12] + o[4 + r] * m[13] + o[8 + r] * m[14]);
  return o;
}

/** Reads glTF animations made of node translation / rotation / scale channels (no skins). */
function readAnimations(gltf, bin) {
  const out = [];
  for (const a of gltf.animations || []) {
    const channels = [];
    let duration = 0;
    for (const ch of a.channels || []) {
      const { node, path } = ch.target || {}, sm = a.samplers?.[ch.sampler];
      if (node == null || !sm || !/^(translation|rotation|scale)$/.test(path)) continue;
      const times = readAccessor(gltf, bin, sm.input).data, n = path == "rotation" ? 4 : 3;
      let values = readAccessor(gltf, bin, sm.output).data;
      // CUBICSPLINE stores [in-tangent, value, out-tangent]: keep the values
      if (sm.interpolation == "CUBICSPLINE") values = values.filter((_, i) => ((i / n) | 0) % 3 == 1);
      duration = Math.max(duration, times[times.length - 1] || 0);
      channels.push({ node, path, times, values, n, step: sm.interpolation == "STEP" });
    }
    if (channels.length) out.push({ name: a.name || "anim" + out.length, duration, channels });
  }
  return out;
}

function computeMeshBounds(parts) {
  let minX = 1e9, minY = 1e9, minZ = 1e9;
  let maxX = -1e9, maxY = -1e9, maxZ = -1e9;
  for (const p of parts) {
    const v = p.verts;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  if (minX > maxX) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0 };
  const dx = (maxX - minX) * 0.5, dy = (maxY - minY) * 0.5, dz = (maxZ - minZ) * 0.5;
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [minX + dx, minY + dy, minZ + dz], // used for off-screen culling
    radius: Math.hypot(dx, dy, dz),
  };
}

/**
 * Parses a GLB 2.0 binary (Base64 string, ArrayBuffer, or Uint8Array) into a HakoPoly mesh.
 */
export function parseGlb(input) {
  const bytes = toUint8(input);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || dv.getUint32(0, true) !== GLTF_MAGIC || dv.getUint32(4, true) !== 2) {
    throw new Error("Invalid GLB 2.0 header");
  }
  const totalLen = dv.getUint32(8, true);
  let off = 12;
  let gltf = null;
  let bin = new Uint8Array(0);
  while (off + 8 <= totalLen && off + 8 <= bytes.length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const start = off + 8;
    const end = Math.min(bytes.length, start + len);
    if (type === JSON_CHUNK) {
      const txt = new TextDecoder("utf-8").decode(bytes.subarray(start, end));
      gltf = JSON.parse(txt);
    } else if (type === BIN_CHUNK) {
      bin = bytes.subarray(start, end);
    }
    off = start + len;
  }
  if (!gltf) throw new Error("Missing JSON chunk in GLB");

  const parts = [];
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  const rootNodes = scene?.nodes || (gltf.nodes?.length ? [0] : []);
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Node tree kept for part animation: parts stay in rest-pose mesh space, and the renderer
  // moves each part by (animated world) x (rest world)^-1 of its node.
  // g: the glTF node (rest translation / rotation / scale or matrix)
  const nodes = (gltf.nodes || []).map((g, i) => ({ name: g.name || "node" + i, parent: -1, g }));
  const texJobs = new Map();
  const pending = [];

  function visitNode(nodeIdx, parentMat, parentIdx) {
    const node = gltf.nodes?.[nodeIdx];
    if (!node) return;
    if (nodes[nodeIdx]) nodes[nodeIdx].parent = parentIdx;
    const world = mulMat4(parentMat, nodeMatrix(node));
    const nMat = normalMat3(world);
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      for (const prim of mesh?.primitives || []) {
        if (prim.mode !== undefined && prim.mode !== 4) continue; // TRIANGLES only
        if (prim.attributes?.POSITION === undefined) continue;
        const posAcc = readAccessor(gltf, bin, prim.attributes.POSITION);
        const nVerts = posAcc.count;
        const verts = new Float32Array(nVerts * 3);
        for (let i = 0; i < nVerts; i++) {
          const x = posAcc.data[i * 3], y = posAcc.data[i * 3 + 1], z = posAcc.data[i * 3 + 2];
          verts[i * 3]     = world[0] * x + world[4] * y + world[8]  * z + world[12];
          verts[i * 3 + 1] = world[1] * x + world[5] * y + world[9]  * z + world[13];
          verts[i * 3 + 2] = world[2] * x + world[6] * y + world[10] * z + world[14];
        }

        let idx;
        if (prim.indices !== undefined) {
          idx = readAccessor(gltf, bin, prim.indices).data;
        } else {
          idx = new Uint32Array(nVerts);
          for (let i = 0; i < nVerts; i++) idx[i] = i;
        }

        const norms = new Float32Array(nVerts * 3);
        if (prim.attributes.NORMAL !== undefined) {
          const normAcc = readAccessor(gltf, bin, prim.attributes.NORMAL);
          for (let i = 0; i < nVerts; i++) {
            const nx = normAcc.data[i * 3], ny = normAcc.data[i * 3 + 1], nz = normAcc.data[i * 3 + 2];
            const tx = nMat[0] * nx + nMat[3] * ny + nMat[6] * nz;
            const ty = nMat[1] * nx + nMat[4] * ny + nMat[7] * nz;
            const tz = nMat[2] * nx + nMat[5] * ny + nMat[8] * nz;
            const l = Math.hypot(tx, ty, tz) || 1;
            norms[i * 3] = tx / l; norms[i * 3 + 1] = ty / l; norms[i * 3 + 2] = tz / l;
          }
        } else {
          for (let i = 0; i + 2 < idx.length; i += 3) {
            const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
            const ax = verts[i1] - verts[i0], ay = verts[i1 + 1] - verts[i0 + 1], az = verts[i1 + 2] - verts[i0 + 2];
            const bx = verts[i2] - verts[i0], by = verts[i2 + 1] - verts[i0 + 1], bz = verts[i2 + 2] - verts[i0 + 2];
            const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
            const l = Math.hypot(nx, ny, nz) || 1;
            const rx = nx / l, ry = ny / l, rz = nz / l;
            norms[i0] += rx; norms[i0 + 1] += ry; norms[i0 + 2] += rz;
            norms[i1] += rx; norms[i1 + 1] += ry; norms[i1 + 2] += rz;
            norms[i2] += rx; norms[i2 + 1] += ry; norms[i2 + 2] += rz;
          }
          for (let i = 0; i < nVerts; i++) {
            const p = i * 3;
            const l = Math.hypot(norms[p], norms[p + 1], norms[p + 2]) || 1;
            norms[p] /= l; norms[p + 1] /= l; norms[p + 2] /= l;
          }
        }

        const mat = prim.material !== undefined ? gltf.materials?.[prim.material] : null;
        const factor = mat?.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1, 1];
        const cols = new Uint8Array(nVerts);
        if (prim.attributes.COLOR_0 !== undefined) {
          const colAcc = readAccessor(gltf, bin, prim.attributes.COLOR_0);
          const nc = colAcc.nComp;
          for (let i = 0; i < nVerts; i++) {
            const r = linearToSrgbByte(colAcc.data[i * nc] * factor[0]);
            const g = linearToSrgbByte(colAcc.data[i * nc + 1] * factor[1]);
            const b = linearToSrgbByte(colAcc.data[i * nc + 2] * factor[2]);
            cols[i] = nearestColor(r, g, b);
          }
        } else {
          const cIdx = nearestColor(
            linearToSrgbByte(factor[0]),
            linearToSrgbByte(factor[1]),
            linearToSrgbByte(factor[2])
          );
          cols.fill(cIdx);
        }

        let uvs = null;
        if (prim.attributes.TEXCOORD_0 !== undefined) {
          uvs = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0).data;
        }
        const mode = mat?.alphaMode || "OPAQUE";
        const ef = mat?.emissiveFactor || [0, 0, 0];
        const part = {
          verts, norms, cols, uvs, idx, tex: null,
          node: nodeIdx,
          glow: ef[0] + ef[1] + ef[2] > 0.05, // emissive: drawn at full brightness
          doubleSided: Boolean(mat?.doubleSided),
          // BLEND without a picture: see-through by screen-door dither (0..16 of 16 pixels)
          cover: mode === "BLEND" ? Math.round(Math.max(0, Math.min(1, factor[3] ?? 1)) * 16) : 16,
        };
        const texInfo = mat?.pbrMetallicRoughness?.baseColorTexture;
        if (texInfo && uvs) {
          const imgIdx = gltf.textures?.[texInfo.index]?.source;
          if (imgIdx !== undefined) {
            // each picture is decoded once; each alpha mode is turned into palette colors once
            const cut = mat?.alphaCutoff ?? 0.5, key = `${imgIdx}/${mode}/${cut}`;
            if (!texJobs.has(imgIdx)) texJobs.set(imgIdx, decodeImage(gltf, bin, imgIdx));
            if (!texJobs.has(key)) texJobs.set(key, texJobs.get(imgIdx)?.then((im) => toPalette(im, mode, cut)));
            const job = texJobs.get(key);
            if (job) {
              part.texPending = true; // not drawn until its picture is ready (no white flash)
              if (mode === "BLEND") part.cover = 16;
              pending.push(job.then((t) => { part.tex = t; }, () => {}).finally(() => { part.texPending = false; }));
            }
          }
        }
        Object.assign(part, computeMeshBounds([part])); // center / radius for culling
        if (nodes[nodeIdx] && !nodes[nodeIdx].invRest) nodes[nodeIdx].invRest = invertMat4(world);
        parts.push(part);
      }
    }
    for (const ch of node.children || []) visitNode(ch, world, nodeIdx);
  }

  for (const rIdx of rootNodes) visitNode(rIdx, identity, -1);
  return {
    parts,
    nodes,
    anims: readAnimations(gltf, bin),
    ready: Promise.all(pending).then(() => true),
    ...computeMeshBounds(parts),
  };
}

/* ---------- Procedural Retro Mesh Builders ---------- */

function buildFlatMesh(positions, faceNormals, faceColors, indices) {
  const verts = new Float32Array(positions);
  const norms = new Float32Array(faceNormals);
  const cols = new Uint8Array(faceColors);
  const idx = new Uint16Array(indices);
  const parts = [{ verts, norms, cols, uvs: null, idx, tex: null }];
  return { parts, ...computeMeshBounds(parts) };
}

export function meshBox(sx = 1, sy = 1, sz = 1, color = 10) {
  const x = sx * 0.5, y = sy * 0.5, z = sz * 0.5;
  const faces = [
    [[ -x, -y,  z], [  x, -y,  z], [  x,  y,  z], [ -x,  y,  z], [ 0,  0,  1]],
    [[  x, -y, -z], [ -x, -y, -z], [ -x,  y, -z], [  x,  y, -z], [ 0,  0, -1]],
    [[ -x,  y,  z], [  x,  y,  z], [  x,  y, -z], [ -x,  y, -z], [ 0,  1,  0]],
    [[ -x, -y, -z], [  x, -y, -z], [  x, -y,  z], [ -x, -y,  z], [ 0, -1,  0]],
    [[  x, -y,  z], [  x, -y, -z], [  x,  y, -z], [  x,  y,  z], [ 1,  0,  0]],
    [[ -x, -y, -z], [ -x, -y,  z], [ -x,  y,  z], [ -x,  y, -z], [-1,  0,  0]],
  ];
  const pos = [], nrm = [], col = [], idx = [];
  faces.forEach((f, fi) => {
    const base = fi * 4;
    const c = Array.isArray(color) ? color[fi % color.length] : color;
    for (let k = 0; k < 4; k++) {
      pos.push(...f[k]);
      nrm.push(...f[4]);
      col.push(c & 63);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return buildFlatMesh(pos, nrm, col, idx);
}

export function meshSphere(radius = 0.5, segs = 10, rings = 7, color = 40) {
  const pos = [], nrm = [], col = [], idx = [];
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const theta = v * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let s = 0; s <= segs; s++) {
      const phi = (s / segs) * Math.PI * 2;
      const nx = sinT * Math.cos(phi), ny = cosT, nz = sinT * Math.sin(phi);
      pos.push(nx * radius, ny * radius, nz * radius);
      nrm.push(nx, ny, nz);
      col.push(color & 63);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + stride;
      if (r !== 0) idx.push(a, b, a + 1);
      if (r !== rings - 1) idx.push(a + 1, b, b + 1);
    }
  }
  return buildFlatMesh(pos, nrm, col, idx);
}

export function meshPlane(width = 8, depth = 8, colorA = 3, colorB = null, divs = 4) {
  const pos = [], nrm = [], col = [], idx = [];
  const hw = width * 0.5, hd = depth * 0.5;
  const dw = width / divs, dd = depth / divs;
  let vi = 0;
  for (let iz = 0; iz < divs; iz++) {
    for (let ix = 0; ix < divs; ix++) {
      const x0 = -hw + ix * dw, x1 = x0 + dw;
      const z0 = -hd + iz * dd, z1 = z0 + dd;
      const c = colorB !== null && ((ix + iz) & 1) ? colorB : colorA;
      pos.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x1, 0, z0);
      for (let k = 0; k < 4; k++) { nrm.push(0, 1, 0); col.push(c & 63); }
      idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
      vi += 4;
    }
  }
  return buildFlatMesh(pos, nrm, col, idx);
}
