import { BAYER4, SHADE_LEVELS, palABGR, shadeA, shadeB, shadeMix } from "./palette.js";
import { drawText, measureTextWidth } from "./font.js";

export const SCREEN_W = 320;
export const SCREEN_H = 180;
const NEAR_Z = 0.25;
const FAR_Z = 180;

export class Renderer {
  constructor() {
    this.w = SCREEN_W;
    this.h = SCREEN_H;
    this.fb = new Uint8Array(SCREEN_W * SCREEN_H);
    this.izb = new Float32Array(SCREEN_W * SCREEN_H); // inverse-Z buffer: 0 = far, larger = closer
    this.rgba32 = new Uint32Array(SCREEN_W * SCREEN_H);
    this.viewMat = new Float32Array(16);
    this.projScaleX = 1;
    this.projScaleY = 1;
    this.lightDir = new Float32Array([0.4, 0.82, 0.4]);
    this.ambient = 0.34;
    this.fogColor = 1;
    this.fogNear = 90;
    this.fogFar = 165;

    this._vCap = 512;
    this._vx = new Float32Array(this._vCap);
    this._vy = new Float32Array(this._vCap);
    this._vz = new Float32Array(this._vCap);
    this._vShade = new Float32Array(this._vCap);

    // Clipping buffer: 4 vertices max after 1-plane clip, each [vx, vy, vz, shade, u, v]
    this._clip = new Float32Array(6 * 6);
    this._modelMat = new Float32Array(16);
    this._mvp = new Float32Array(16);
    this.setCamera([0, 2, 6], [0, 0, 0], [0, 1, 0], 58);
  }

  _ensureCap(n) {
    if (n <= this._vCap) return;
    this._vCap = Math.max(n, this._vCap * 2);
    this._vx = new Float32Array(this._vCap);
    this._vy = new Float32Array(this._vCap);
    this._vz = new Float32Array(this._vCap);
    this._vShade = new Float32Array(this._vCap);
  }

  cls(color = 0) {
    this.fb.fill(color & 63);
    this.izb.fill(0);
  }

  clearZ() {
    this.izb.fill(0);
  }

  setLight(dx, dy, dz, ambient = 0.34) {
    const l = Math.hypot(dx, dy, dz) || 1;
    this.lightDir[0] = dx / l;
    this.lightDir[1] = dy / l;
    this.lightDir[2] = dz / l;
    this.ambient = Math.max(0.05, Math.min(0.95, ambient));
  }

  setFog(color = 1, near = 90, far = 165) {
    this.fogColor = color & 63;
    this.fogNear = near;
    this.fogFar = Math.max(near + 1, far);
  }

  setCamera(eye, target = [0, 0, 0], up = [0, 1, 0], fovDeg = 58) {
    const fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    const zx = -fx / fl, zy = -fy / fl, zz = -fz / fl;

    let rx = up[1] * zz - up[2] * zy;
    let ry = up[2] * zx - up[0] * zz;
    let rz = up[0] * zy - up[1] * zx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;

    const ux = zy * rz - zz * ry;
    const uy = zz * rx - zx * rz;
    const uz = zx * ry - zy * rx;

    const m = this.viewMat;
    m[0] = rx; m[4] = ry; m[8]  = rz; m[12] = -(rx * eye[0] + ry * eye[1] + rz * eye[2]);
    m[1] = ux; m[5] = uy; m[9]  = uz; m[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
    m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    m[3] = 0;  m[7] = 0;  m[11] = 0;  m[15] = 1;

    const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
    const aspect = SCREEN_W / SCREEN_H;
    this.projScaleX = (f / aspect) * (SCREEN_W * 0.5);
    this.projScaleY = f * (SCREEN_H * 0.5);
  }

  _buildModelMat(pos, rot, scale) {
    const px = pos?.[0] || 0, py = pos?.[1] || 0, pz = pos?.[2] || 0;
    const rx = rot?.[0] || 0, ry = rot?.[1] || 0, rz = rot?.[2] || 0;
    let sx = 1, sy = 1, sz = 1;
    if (typeof scale === "number") { sx = sy = sz = scale; }
    else if (scale) { sx = scale[0] ?? 1; sy = scale[1] ?? 1; sz = scale[2] ?? 1; }

    const cx = Math.cos(rx), sxr = Math.sin(rx);
    const cy = Math.cos(ry), syr = Math.sin(ry);
    const cz = Math.cos(rz), szr = Math.sin(rz);

    const m = this._modelMat;
    m[0] = (cy * cz + syr * sxr * szr) * sx;
    m[1] = (cx * szr) * sx;
    m[2] = (-syr * cz + cy * sxr * szr) * sx;
    m[3] = 0;

    m[4] = (-cy * szr + syr * sxr * cz) * sy;
    m[5] = (cx * cz) * sy;
    m[6] = (syr * szr + cy * sxr * cz) * sy;
    m[7] = 0;

    m[8]  = (syr * cx) * sz;
    m[9]  = (-sxr) * sz;
    m[10] = (cy * cx) * sz;
    m[11] = 0;

    m[12] = px; m[13] = py; m[14] = pz; m[15] = 1;
  }

  _rasterTri(
    x0, y0, iz0, u0, v0,
    x1, y1, iz1, u1, v1,
    x2, y2, iz2, u2, v2,
    colA, colB, mix, dither, tex, wireframe
  ) {
    // Reject triangles outside screen bounds quickly
    const minX = Math.min(x0, x1, x2), maxX = Math.max(x0, x1, x2);
    const minY = Math.min(y0, y1, y2), maxY = Math.max(y0, y1, y2);
    if (maxX < 0 || minX >= SCREEN_W || maxY < 0 || minY >= SCREEN_H) return;

    if (wireframe) {
      this._lineZ(x0, y0, iz0, x1, y1, iz1, colA);
      this._lineZ(x1, y1, iz1, x2, y2, iz2, colA);
      this._lineZ(x2, y2, iz2, x0, y0, iz0, colA);
      return;
    }

    // Sort vertices by ascending Y
    if (y0 > y1) {
      let t = x0; x0 = x1; x1 = t;
      t = y0; y0 = y1; y1 = t;
      t = iz0; iz0 = iz1; iz1 = t;
      t = u0; u0 = u1; u1 = t;
      t = v0; v0 = v1; v1 = t;
    }
    if (y0 > y2) {
      let t = x0; x0 = x2; x2 = t;
      t = y0; y0 = y2; y2 = t;
      t = iz0; iz0 = iz2; iz2 = t;
      t = u0; u0 = u2; u2 = t;
      t = v0; v0 = v2; v2 = t;
    }
    if (y1 > y2) {
      let t = x1; x1 = x2; x2 = t;
      t = y1; y1 = y2; y2 = t;
      t = iz1; iz1 = iz2; iz2 = t;
      t = u1; u1 = u2; u2 = t;
      t = v1; v1 = v2; v2 = t;
    }

    const totalH = y2 - y0;
    if (totalH < 0.01) return;

    const yStart = Math.max(0, Math.ceil(y0 - 0.5));
    const yEnd = Math.min(SCREEN_H - 1, Math.floor(y2 - 0.5));
    const fb = this.fb, izb = this.izb;
    const hasTex = tex !== null;
    const tw = hasTex ? tex.w : 0, th = hasTex ? tex.h : 0, td = hasTex ? tex.data : null;

    for (let y = yStart; y <= yEnd; y++) {
      const py = y + 0.5;
      const secondHalf = py >= y1 || Math.abs(y1 - y0) < 1e-4;
      const tLong = (py - y0) / totalH;
      const ax = x0 + (x2 - x0) * tLong;
      const aiz = iz0 + (iz2 - iz0) * tLong;
      const au = hasTex ? u0 + (u2 - u0) * tLong : 0;
      const av = hasTex ? v0 + (v2 - v0) * tLong : 0;

      let bx, biz, bu = 0, bv = 0;
      if (!secondHalf) {
        const tA = (py - y0) / Math.max(1e-4, y1 - y0);
        bx = x0 + (x1 - x0) * tA;
        biz = iz0 + (iz1 - iz0) * tA;
        if (hasTex) { bu = u0 + (u1 - u0) * tA; bv = v0 + (v1 - v0) * tA; }
      } else {
        const tB = (py - y1) / Math.max(1e-4, y2 - y1);
        bx = x1 + (x2 - x1) * tB;
        biz = iz1 + (iz2 - iz1) * tB;
        if (hasTex) { bu = u1 + (u2 - u1) * tB; bv = v1 + (v2 - v1) * tB; }
      }

      let lx = ax, rx = bx, liz = aiz, riz = biz, lu = au, ru = bu, lv = av, rv = bv;
      if (lx > rx) {
        lx = bx; rx = ax; liz = biz; riz = aiz; lu = bu; ru = au; lv = bv; rv = av;
      }

      const span = rx - lx;
      if (span <= 0) continue;
      const invSpan = 1 / span;
      const xs = Math.max(0, Math.ceil(lx - 0.5));
      const xe = Math.min(SCREEN_W - 1, Math.floor(rx - 0.5));
      const rowOff = y * SCREEN_W;
      const bayerRow = (y & 3) << 2;
      const diz = (riz - liz) * invSpan;
      const startOff = xs + 0.5 - lx;
      let iz = liz + startOff * diz;

      if (!hasTex) {
        if (!dither || mix === 0) {
          for (let x = xs; x <= xe; x++) {
            const p = rowOff + x;
            if (iz > izb[p]) { izb[p] = iz; fb[p] = colA; }
            iz += diz;
          }
        } else if (mix >= 16) {
          for (let x = xs; x <= xe; x++) {
            const p = rowOff + x;
            if (iz > izb[p]) { izb[p] = iz; fb[p] = colB; }
            iz += diz;
          }
        } else {
          for (let x = xs; x <= xe; x++) {
            const p = rowOff + x;
            if (iz > izb[p]) {
              izb[p] = iz;
              fb[p] = BAYER4[bayerRow | (x & 3)] < mix ? colB : colA;
            }
            iz += diz;
          }
        }
      } else {
        const du = (ru - lu) * invSpan;
        const dv = (rv - lv) * invSpan;
        let u = lu + startOff * du;
        let v = lv + startOff * dv;
        for (let x = xs; x <= xe; x++) {
          const p = rowOff + x;
          if (iz > izb[p]) {
            izb[p] = iz;
            const tx = ((Math.floor(u * tw) % tw) + tw) % tw;
            const ty = ((Math.floor(v * th) % th) + th) % th;
            fb[p] = td[ty * tw + tx];
          }
          iz += diz; u += du; v += dv;
        }
      }
    }
  }

  _emitClippedTri(vx, vy, vz, vs, i0, i1, i2, uvs, color, dither, tex, wireframe, doubleSided) {
    // Sutherland-Hodgman against plane vz >= NEAR_Z
    const ins = this._clip;
    const zArr = [vz[i0], vz[i1], vz[i2]];
    const idxArr = [i0, i1, i2];
    let count = 0;

    for (let k = 0; k < 3; k++) {
      const a = idxArr[k], b = idxArr[(k + 1) % 3];
      const za = zArr[k], zb = zArr[(k + 1) % 3];
      const aIn = za >= NEAR_Z, bIn = zb >= NEAR_Z;
      const ua = uvs ? uvs[a * 2] : 0, va = uvs ? uvs[a * 2 + 1] : 0;
      const ub = uvs ? uvs[b * 2] : 0, vb = uvs ? uvs[b * 2 + 1] : 0;
      if (aIn) {
        const o = count * 6;
        ins[o] = vx[a]; ins[o + 1] = vy[a]; ins[o + 2] = za; ins[o + 3] = vs[a]; ins[o + 4] = ua; ins[o + 5] = va;
        count += 1;
      }
      if (aIn !== bIn) {
        const t = (NEAR_Z - za) / (zb - za);
        const o = count * 6;
        ins[o]     = vx[a] + (vx[b] - vx[a]) * t;
        ins[o + 1] = vy[a] + (vy[b] - vy[a]) * t;
        ins[o + 2] = NEAR_Z;
        ins[o + 3] = vs[a] + (vs[b] - vs[a]) * t;
        ins[o + 4] = ua + (ub - ua) * t;
        ins[o + 5] = va + (vb - va) * t;
        count += 1;
      }
    }
    if (count < 3) return;

    const hw = SCREEN_W * 0.5, hh = SCREEN_H * 0.5;
    const pxScale = this.projScaleX, pyScale = this.projScaleY;
    for (let k = 1; k + 1 < count; k++) {
      const o0 = 0, o1 = k * 6, o2 = (k + 1) * 6;
      const iz0 = 1 / ins[o0 + 2], iz1 = 1 / ins[o1 + 2], iz2 = 1 / ins[o2 + 2];
      const sx0 = hw + ins[o0] * iz0 * pxScale, sy0 = hh - ins[o0 + 1] * iz0 * pyScale;
      const sx1 = hw + ins[o1] * iz1 * pxScale, sy1 = hh - ins[o1 + 1] * iz1 * pyScale;
      const sx2 = hw + ins[o2] * iz2 * pxScale, sy2 = hh - ins[o2 + 1] * iz2 * pyScale;
      const area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
      if (!doubleSided && area >= 0) continue;
      if (Math.abs(area) < 0.05) continue;

      const avgZ = (ins[o0 + 2] + ins[o1 + 2] + ins[o2 + 2]) / 3;
      const shade = (ins[o0 + 3] + ins[o1 + 3] + ins[o2 + 3]) / 3;
      this._shadeAndRaster(
        sx0, sy0, iz0, ins[o0 + 4], ins[o0 + 5],
        sx1, sy1, iz1, ins[o1 + 4], ins[o1 + 5],
        sx2, sy2, iz2, ins[o2 + 4], ins[o2 + 5],
        color, shade, avgZ, dither, tex, wireframe
      );
    }
  }

  _shadeAndRaster(
    sx0, sy0, iz0, u0, v0,
    sx1, sy1, iz1, u1, v1,
    sx2, sy2, iz2, u2, v2,
    baseCol, shade, avgZ, dither, tex, wireframe
  ) {
    const lv = Math.max(0, Math.min(SHADE_LEVELS - 1, Math.round(shade * (SHADE_LEVELS - 1))));
    const sIdx = (baseCol & 63) * SHADE_LEVELS + lv;
    let cA = shadeA[sIdx], cB = shadeB[sIdx], mix = shadeMix[sIdx];
    if (avgZ > this.fogNear) {
      const f = Math.min(1, (avgZ - this.fogNear) / (this.fogFar - this.fogNear));
      if (f > 0.72) {
        cA = cB = this.fogColor;
        mix = 0;
      } else if (f > 0.25) {
        cB = this.fogColor;
        mix = Math.round(f * 16);
      }
    }
    this._rasterTri(
      sx0, sy0, iz0, u0, v0,
      sx1, sy1, iz1, u1, v1,
      sx2, sy2, iz2, u2, v2,
      cA, cB, mix, dither, tex, wireframe
    );
  }

  drawMesh(mesh, opts = {}) {
    if (!mesh || !mesh.parts) return;
    this._buildModelMat(opts.pos, opts.rot, opts.scale);
    const a = this.viewMat, b = this._modelMat, mv = this._mvp;
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      mv[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      mv[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      mv[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      mv[c * 4 + 3] = 0;
    }
    mv[15] = 1;

    const lx = this.lightDir[0], ly = this.lightDir[1], lz = this.lightDir[2];
    const llx = b[0] * lx + b[1] * ly + b[2] * lz;
    const lly = b[4] * lx + b[5] * ly + b[6] * lz;
    const llz = b[8] * lx + b[9] * ly + b[10] * lz;
    const lLen = Math.hypot(llx, lly, llz) || 1;
    const nlx = llx / lLen, nly = lly / lLen, nlz = llz / lLen;

    const unlit = Boolean(opts.unlit);
    const dither = opts.dither !== false;
    const wireframe = Boolean(opts.wireframe);
    const doubleSided = Boolean(opts.doubleSided);
    const colorOverride = opts.color !== undefined && opts.color !== null ? opts.color & 63 : -1;
    const hw = SCREEN_W * 0.5, hh = SCREEN_H * 0.5;
    const pxScale = this.projScaleX, pyScale = this.projScaleY;
    const amb = this.ambient;

    for (let pi = 0; pi < mesh.parts.length; pi++) {
      const part = mesh.parts[pi];
      const verts = part.verts, norms = part.norms, cols = part.cols, idx = part.idx;
      const uvs = part.uvs, tex = part.tex;
      const nVerts = (verts.length / 3) | 0;
      this._ensureCap(nVerts);

      const vx = this._vx, vy = this._vy, vz = this._vz, vs = this._vShade;
      for (let i = 0; i < nVerts; i++) {
        const p = i * 3;
        const x = verts[p], y = verts[p + 1], z = verts[p + 2];
        vx[i] = mv[0] * x + mv[4] * y + mv[8]  * z + mv[12];
        vy[i] = mv[1] * x + mv[5] * y + mv[9]  * z + mv[13];
        vz[i] = -(mv[2] * x + mv[6] * y + mv[10] * z + mv[14]);
        if (unlit) {
          vs[i] = 1.0;
        } else {
          const dot = norms[p] * nlx + norms[p + 1] * nly + norms[p + 2] * nlz;
          vs[i] = amb + (1 - amb) * (dot > 0 ? dot : 0);
        }
      }

      for (let i = 0; i + 2 < idx.length; i += 3) {
        const i0 = idx[i], i1 = idx[i + 1], i2 = idx[i + 2];
        const z0 = vz[i0], z1 = vz[i1], z2 = vz[i2];
        if ((z0 < NEAR_Z && z1 < NEAR_Z && z2 < NEAR_Z) || (z0 > FAR_Z && z1 > FAR_Z && z2 > FAR_Z)) continue;
        const baseCol = colorOverride >= 0 ? colorOverride : cols[i0];

        if (z0 >= NEAR_Z && z1 >= NEAR_Z && z2 >= NEAR_Z) {
          const iz0 = 1 / z0, iz1 = 1 / z1, iz2 = 1 / z2;
          const sx0 = hw + vx[i0] * iz0 * pxScale, sy0 = hh - vy[i0] * iz0 * pyScale;
          const sx1 = hw + vx[i1] * iz1 * pxScale, sy1 = hh - vy[i1] * iz1 * pyScale;
          const sx2 = hw + vx[i2] * iz2 * pxScale, sy2 = hh - vy[i2] * iz2 * pyScale;
          const area = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
          if (!doubleSided && area >= 0) continue; // CCW front faces have area < 0 in Y-down screen space
          if (Math.abs(area) < 0.05) continue;

          const avgZ = (z0 + z1 + z2) / 3;
          const shade = (vs[i0] + vs[i1] + vs[i2]) / 3;
          const u0 = uvs ? uvs[i0 * 2] : 0, v0 = uvs ? uvs[i0 * 2 + 1] : 0;
          const u1 = uvs ? uvs[i1 * 2] : 0, v1 = uvs ? uvs[i1 * 2 + 1] : 0;
          const u2 = uvs ? uvs[i2 * 2] : 0, v2 = uvs ? uvs[i2 * 2 + 1] : 0;
          this._shadeAndRaster(
            sx0, sy0, iz0, u0, v0,
            sx1, sy1, iz1, u1, v1,
            sx2, sy2, iz2, u2, v2,
            baseCol, shade, avgZ, dither, tex, wireframe
          );
        } else {
          this._emitClippedTri(vx, vy, vz, vs, i0, i1, i2, uvs, baseCol, dither, tex, wireframe, doubleSided);
        }
      }
    }
  }

  _projectPoint(p) {
    const m = this.viewMat;
    const x = m[0] * p[0] + m[4] * p[1] + m[8]  * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9]  * p[2] + m[13];
    const z = -(m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]);
    return [x, y, z];
  }

  _lineZ(x0, y0, iz0, x1, y1, iz1, col) {
    const c = col & 63;
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.min(480, Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))));
    const fb = this.fb, izb = this.izb;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = Math.round(x0 + dx * t);
      const y = Math.round(y0 + dy * t);
      const iz = iz0 + (iz1 - iz0) * t;
      if (x >= 0 && x < SCREEN_W && y >= 0 && y < SCREEN_H) {
        const idx = y * SCREEN_W + x;
        if (iz >= izb[idx]) { izb[idx] = iz; fb[idx] = c; }
      }
    }
  }

  line3d(a, b, color = 10) {
    let [ax, ay, az] = this._projectPoint(a);
    let [bx, by, bz] = this._projectPoint(b);
    if (az < NEAR_Z && bz < NEAR_Z) return;
    if (az < NEAR_Z) {
      const t = (NEAR_Z - az) / (bz - az);
      ax += (bx - ax) * t; ay += (by - ay) * t; az = NEAR_Z;
    } else if (bz < NEAR_Z) {
      const t = (NEAR_Z - bz) / (az - bz);
      bx += (ax - bx) * t; by += (ay - by) * t; bz = NEAR_Z;
    }
    const iz0 = 1 / az, iz1 = 1 / bz;
    const hw = SCREEN_W * 0.5, hh = SCREEN_H * 0.5;
    this._lineZ(
      hw + ax * iz0 * this.projScaleX, hh - ay * iz0 * this.projScaleY, iz0,
      hw + bx * iz1 * this.projScaleX, hh - by * iz1 * this.projScaleY, iz1,
      color
    );
  }

  dot3d(p, radius = 1, color = 10) {
    const [vx, vy, vz] = this._projectPoint(p);
    if (vz < NEAR_Z || vz > FAR_Z) return;
    const iz = 1 / vz;
    const sx = Math.round(SCREEN_W * 0.5 + vx * iz * this.projScaleX);
    const sy = Math.round(SCREEN_H * 0.5 - vy * iz * this.projScaleY);
    const r = Math.max(0, Math.round(radius));
    const c = color & 63;
    const fb = this.fb, izb = this.izb;
    for (let dy = -r; dy <= r; dy++) {
      const py = sy + dy;
      if (py < 0 || py >= SCREEN_H) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const px = sx + dx;
        if (px < 0 || px >= SCREEN_W) continue;
        const idx = py * SCREEN_W + px;
        if (iz >= izb[idx]) { izb[idx] = iz; fb[idx] = c; }
      }
    }
  }

  /* ---------- 2D HUD Primitives ---------- */

  pset(x, y, color = 10) {
    const ix = Math.round(x), iy = Math.round(y);
    if (ix >= 0 && ix < SCREEN_W && iy >= 0 && iy < SCREEN_H) {
      this.fb[iy * SCREEN_W + ix] = color & 63;
    }
  }

  rect(x, y, w, h, color = 10) {
    const c = color & 63;
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(SCREEN_W, Math.round(x + w)), y1 = Math.min(SCREEN_H, Math.round(y + h));
    for (let py = y0; py < y1; py++) {
      this.fb.fill(c, py * SCREEN_W + x0, py * SCREEN_W + x1);
    }
  }

  rectb(x, y, w, h, color = 10) {
    const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
    if (rw <= 0 || rh <= 0) return;
    this.rect(rx, ry, rw, 1, color);
    this.rect(rx, ry + rh - 1, rw, 1, color);
    this.rect(rx, ry, 1, rh, color);
    this.rect(rx + rw - 1, ry, 1, rh, color);
  }

  line(x0, y0, x1, y1, color = 10) {
    const c = color & 63;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = Math.round(x0 + (x1 - x0) * t);
      const py = Math.round(y0 + (y1 - y0) * t);
      if (px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) {
        this.fb[py * SCREEN_W + px] = c;
      }
    }
  }

  circ(cx, cy, r, color = 10) {
    const c = color & 63;
    const ir = Math.max(0, Math.round(r));
    const ix = Math.round(cx), iy = Math.round(cy);
    for (let dy = -ir; dy <= ir; dy++) {
      const py = iy + dy;
      if (py < 0 || py >= SCREEN_H) continue;
      for (let dx = -ir; dx <= ir; dx++) {
        if (dx * dx + dy * dy > ir * ir) continue;
        const px = ix + dx;
        if (px >= 0 && px < SCREEN_W) this.fb[py * SCREEN_W + px] = c;
      }
    }
  }

  text(x, y, str, color = 10, scale = 1, prefer8 = false) {
    drawText(this.fb, SCREEN_W, SCREEN_H, x, y, str, color, scale, prefer8);
  }

  measureText(str, scale = 1, prefer8 = false) {
    return measureTextWidth(str, scale, prefer8);
  }

  present(ctx2d, imageData) {
    const fb = this.fb, out = this.rgba32;
    for (let i = 0; i < SCREEN_W * SCREEN_H; i++) {
      out[i] = palABGR[fb[i]];
    }
    imageData.data.set(new Uint8Array(out.buffer));
    ctx2d.putImageData(imageData, 0, 0);
  }
}
