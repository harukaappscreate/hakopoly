// SPDX-License-Identifier: MIT
// Ported from Pyxel 3.0.5 (https://github.com/kitao/pyxel), MIT License,
// Copyright (c) 2018-2026 Takashi Kitao. See THIRD_PARTY_NOTICES.md.
// Plays prerendered AudioBuffers on the Web Audio thread so 40ms+ frame stalls never stutter.

export const AUDIO_CLOCK_RATE = 1_789_773;
export const AUDIO_SAMPLE_RATE = 22_050;
export const AUDIO_GAIN_SHIFT = 14;
export const AUDIO_GAIN_SCALE = 1 << AUDIO_GAIN_SHIFT;
export const VOICE_CONTROL_RATE = 60;
export const NOTE_INTERP_CLOCKS = Math.floor(AUDIO_CLOCK_RATE / 1250);
export const TICKS_PER_QUARTER_NOTE = 48;
export const DEFAULT_CHANNEL_GAIN = 0.125;

const DEF_TEMPO = 120;
const DEF_QUANT = 80;
const DEF_VOL = 100;
const DEF_OCT = 4;
const DEF_LEN = 4;
const A4_MIDI = 69;
const A4_HZ = 440;
const ROUND_BIAS = 1 << (AUDIO_GAIN_SHIFT - 1);
const WHOLE_TICKS = TICKS_PER_QUARTER_NOTE * 4;

export function createDefaultTones() {
  return [
    {
      id: 0, mode: 0, sample_bits: 4, gain: 1.0,
      wavetable: [8, 9, 10, 11, 12, 13, 14, 15, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 1, 2, 3, 4, 5, 6, 7],
    },
    { id: 1, mode: 0, sample_bits: 1, wavetable: [1, 0], gain: 0.3 },
    { id: 2, mode: 0, sample_bits: 1, wavetable: [1, 0, 0, 0], gain: 0.3 },
    { id: 3, mode: 2, sample_bits: 0, wavetable: [], gain: 0.6 },
  ];
}

function quantizeWf(tone) {
  if (tone.mode !== 0 || !tone.wavetable || !tone.wavetable.length) return [];
  const bits = Math.max(1, Math.min(16, tone.sample_bits || 4));
  const maxS = (1 << bits) - 1;
  const wt = tone.wavetable;
  const out = new Int16Array(wt.length);
  for (let i = 0; i < wt.length; i++) {
    const raw = Math.min(Math.max(0, wt[i] | 0), maxS);
    const v = Math.round(((raw / maxS) * 2 - 1) * 32767);
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  }
  return out;
}

export function bpmToClocksPerTick(bpm) {
  const num = AUDIO_CLOCK_RATE * 60;
  const den = bpm * TICKS_PER_QUARTER_NOTE;
  return Math.max(1, Math.floor((num + Math.floor(den / 2)) / den));
}

class MmlReader {
  constructor(s) { this.s = String(s || ""); this.p = 0; }
  ws() { while (this.p < this.s.length && /\s/.test(this.s[this.p])) this.p++; }
  pk() { return this.p < this.s.length ? this.s[this.p] : null; }
  adv() { return this.p < this.s.length ? this.s[this.p++] : null; }
  err(m) { return new Error(`MML:${this.p}:${m}`); }
  lit(t) {
    this.ws();
    const st = this.p;
    for (let i = 0; i < t.length; i++) {
      const c = this.s[this.p];
      if (!c || c.toLowerCase() !== t[i].toLowerCase()) { this.p = st; return false; }
      this.p++;
    }
    return true;
  }
  reqLit(t) { if (!this.lit(t)) throw this.err(`Expected ${t}`); }
  num(lo, hi) {
    this.ws();
    const st = this.p;
    let neg = false;
    if (this.pk() === "-") { neg = true; this.adv(); }
    let v = 0, ok = false;
    while (true) {
      const c = this.pk();
      if (c && c >= "0" && c <= "9") { v = v * 10 + (c.charCodeAt(0) - 48); ok = true; this.adv(); }
      else break;
    }
    if (!ok) { this.p = st; return null; }
    if (neg) v = -v;
    if (v < lo || v > hi) throw this.err("Out of range");
    return v;
  }
  reqNum(lo, hi) { const v = this.num(lo, hi); if (v === null) throw this.err("Expected num"); return v; }
  cmd(t, lo, hi) { return this.lit(t) ? this.reqNum(lo, hi) : null; }
}

function readTicks(r, def) {
  let nt = def;
  r.ws();
  const c = r.pk();
  if (c && c >= "0" && c <= "9") {
    const len = r.reqNum(1, 192);
    if (WHOLE_TICKS % len !== 0) throw r.err("Invalid length");
    nt = WHOLE_TICKS / len;
  }
  let dt = nt;
  while (r.lit(".")) {
    if (dt % 2 !== 0) throw r.err("Bad dot");
    dt /= 2;
    nt += dt;
  }
  return nt;
}

const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function readNote(r, oct, nt) {
  r.ws();
  const ch = r.pk();
  if (!ch) return null;
  const sv = SEMI[ch.toUpperCase()];
  if (sv === undefined) return null;
  r.adv();
  let midi = (oct + 1) * 12 + sv;
  if (r.lit("#") || r.lit("+")) midi++;
  else if (r.lit("-")) midi = Math.max(0, midi - 1);
  let dur = readTicks(r, nt), conn = false;
  while (r.lit("&")) {
    r.ws();
    const nc = r.pk();
    if (nc && nc >= "0" && nc <= "9") dur += readTicks(r, nt);
    else { conn = true; break; }
  }
  return { cmd: { type: "Note", midiNote: midi, durationTicks: dur }, conn };
}

function readRest(r, nt) {
  if (!r.lit("R")) return null;
  let dur = readTicks(r, nt);
  while (r.lit("&")) {
    r.ws();
    const nc = r.pk();
    if (!nc || nc < "0" || nc > "9") throw r.err("Bad rest tie");
    dur += readTicks(r, nt);
  }
  return { type: "Rest", durationTicks: dur };
}

export function parseMml(mml) {
  const r = new MmlReader(mml), cmds = [];
  let oct = DEF_OCT, nt = Math.floor(WHOLE_TICKS / DEF_LEN), q = DEF_QUANT;
  let sT = 0, sQ = 0, sTo = 0, sV = 0, sK = 0, sY = 0, sE = 0, sVb = 0, sG = 0;
  let connMidi = null, connQIdx = null, lastIdx = null, repDepth = 0;

  while (true) {
    r.ws();
    if (r.pk() === null) break;
    let v;
    if ((v = r.cmd("T", 1, 100000)) !== null) { sT = 1; cmds.push({ type: "Tempo", clocksPerTick: bpmToClocksPerTick(v) }); }
    else if ((v = r.cmd("Q", 0, 100)) !== null) { sQ = 1; q = v; cmds.push({ type: "Quantize", gateRatio: v / 100 }); }
    else if ((v = r.cmd("V", 0, 127)) !== null) { sV = 1; cmds.push({ type: "Volume", level: v / 127 }); }
    else if ((v = r.cmd("K", -1200, 1200)) !== null) { sK = 1; cmds.push({ type: "Transpose", semitoneOffset: v }); }
    else if ((v = r.cmd("Y", -120000, 120000)) !== null) { sY = 1; cmds.push({ type: "Detune", semitoneOffset: v / 100 }); }
    else if ((v = r.cmd("@ENV", 0, 1000)) !== null) {
      sE = 1;
      if (!r.lit("{")) cmds.push({ type: "Envelope", slot: v });
      else {
        if (v === 0) throw r.err("ENV 0 reserved");
        const iv = r.reqNum(0, 127), segs = [];
        while (!r.lit("}")) { r.reqLit(","); const d = r.reqNum(0, 1e6); r.reqLit(","); segs.push([d, r.reqNum(0, 127) / 127]); }
        cmds.push({ type: "EnvelopeSet", slot: v, initialLevel: iv / 127, segments: segs });
      }
    } else if ((v = r.cmd("@VIB", 0, 1000)) !== null) {
      sVb = 1;
      if (!r.lit("{")) cmds.push({ type: "Vibrato", slot: v });
      else {
        if (v === 0) throw r.err("VIB 0 reserved");
        const dl = r.reqNum(0, 1e6); r.reqLit(",");
        const pr = r.reqNum(0, 1e6); r.reqLit(",");
        const dp = r.reqNum(-12000, 12000); r.reqLit("}");
        cmds.push({ type: "VibratoSet", slot: v, delayTicks: dl, periodTicks: pr, semitoneDepth: dp / 100 });
      }
    } else if ((v = r.cmd("@GLI", 0, 1000)) !== null) {
      sG = 1;
      if (!r.lit("{")) cmds.push({ type: "Glide", slot: v });
      else {
        if (v === 0) throw r.err("GLI 0 reserved");
        const off = r.lit("*") ? null : r.reqNum(-12000, 12000) / 100; r.reqLit(",");
        const dur = r.lit("*") ? null : r.reqNum(0, 1e6); r.reqLit("}");
        cmds.push({ type: "GlideSet", slot: v, semitoneOffset: off, durationTicks: dur });
      }
    } else if ((v = r.cmd("@", 0, 1000)) !== null) { sTo = 1; cmds.push({ type: "Tone", tone: v }); }
    else if ((v = r.cmd("O", -1, 9)) !== null) oct = v;
    else if (r.lit(">")) oct++;
    else if (r.lit("<")) oct--;
    else if (r.lit("L")) nt = readTicks(r, nt);
    else {
      const np = readNote(r, oct, nt);
      if (np) {
        const { cmd, conn } = np;
        if (connMidi !== null && cmd.midiNote === connMidi && lastIdx !== null) {
          cmds[lastIdx].durationTicks += cmd.durationTicks;
          if (!conn) {
            const gr = q / 100;
            if (connQIdx !== null) { cmds[connQIdx] = { type: "Quantize", gateRatio: gr }; connQIdx = null; }
            else if (q !== 100) { cmds.splice(lastIdx, 0, { type: "Quantize", gateRatio: gr }); lastIdx++; }
            connMidi = null;
          }
          continue;
        }
        connMidi = null;
        if (!sT) { sT = 1; cmds.push({ type: "Tempo", clocksPerTick: bpmToClocksPerTick(DEF_TEMPO) }); }
        if (!sQ) { sQ = 1; cmds.push({ type: "Quantize", gateRatio: DEF_QUANT / 100 }); }
        if (!sTo) { sTo = 1; cmds.push({ type: "Tone", tone: 0 }); }
        if (!sV) { sV = 1; cmds.push({ type: "Volume", level: DEF_VOL / 127 }); }
        if (!sK) { sK = 1; cmds.push({ type: "Transpose", semitoneOffset: 0 }); }
        if (!sY) { sY = 1; cmds.push({ type: "Detune", semitoneOffset: 0 }); }
        if (!sE) { sE = 1; cmds.push({ type: "Envelope", slot: 0 }); }
        if (!sVb) { sVb = 1; cmds.push({ type: "Vibrato", slot: 0 }); }
        if (!sG) { sG = 1; cmds.push({ type: "Glide", slot: 0 }); }
        connQIdx = null;
        if (conn) { connQIdx = cmds.length; cmds.push({ type: "Quantize", gateRatio: 1 }); connMidi = cmd.midiNote; }
        else if (q !== 100) cmds.push({ type: "Quantize", gateRatio: q / 100 });
        lastIdx = cmds.length;
        cmds.push(cmd);
      } else {
        const rp = readRest(r, nt);
        if (rp) {
          if (!sT) { sT = 1; cmds.push({ type: "Tempo", clocksPerTick: bpmToClocksPerTick(DEF_TEMPO) }); }
          cmds.push(rp); lastIdx = null;
        } else if (r.lit("[")) { connMidi = null; repDepth++; cmds.push({ type: "RepeatStart" }); }
        else if (r.lit("]")) {
          connMidi = null;
          if (repDepth === 0) throw r.err("Unmatched ]");
          repDepth--;
          const cnt = r.num(0, 1e6);
          cmds.push({ type: "RepeatEnd", playCount: cnt === null ? 0 : cnt });
        } else throw r.err(`Bad char ${r.pk()}`);
      }
    }
  }
  if (repDepth > 0) throw r.err("Unclosed [");
  return cmds;
}

export function getCommandsDurationSec(cmds) {
  let cpt = bpmToClocksPerTick(DEF_TEMPO), tot = 0, i = 0, g = 0;
  const st = [];
  while (i < cmds.length && g < 2_000_000) {
    g++;
    const c = cmds[i++];
    if (c.type === "Tempo") cpt = c.clocksPerTick;
    else if (c.type === "Note" || c.type === "Rest") tot += cpt * c.durationTicks;
    else if (c.type === "RepeatStart") st.push({ idx: i, cnt: 0, sc: tot });
    else if (c.type === "RepeatEnd") {
      const top = st.pop();
      if (!top) continue;
      if (c.playCount === 0) return null;
      const nc = top.cnt + 1;
      if (nc < c.playCount) { st.push({ idx: top.idx, cnt: nc, sc: tot }); i = top.idx; }
    }
  }
  return tot / AUDIO_CLOCK_RATE;
}

export function getMmlDurationSec(mml) { return getCommandsDurationSec(parseMml(mml)); }

class Osc {
  constructor() { this.wf = []; this.wi = 0; this.lfsr = 0; this.tap = 0; this.val = 0; }
  setWf(s) { this.wf = s; if (this.wi >= s.length) this.wi = 0; this.tap = 0; this.upd(); }
  setNoise(shortP) {
    const t = shortP ? 6 : 1;
    if (t !== this.tap) { this.lfsr = shortP ? 0x0201 : 0x7001; this.tap = t; }
    this.upd();
  }
  spc() { return this.tap === 0 ? Math.max(1, this.wf.length) : 1; }
  adv() {
    if (this.tap === 0) { if (this.wf.length > 0) this.wi = (this.wi + 1) % this.wf.length; }
    else { const fb = (this.lfsr ^ (this.lfsr >> this.tap)) & 1; this.lfsr = ((this.lfsr >> 1) | (fb << 14)) & 0x7fff; }
    this.upd();
  }
  upd() { this.val = this.tap === 0 ? (this.wf.length ? this.wf[this.wi] : 0) : ((this.lfsr & 1) === 0 ? 32767 : -32767); }
}

class Env {
  constructor() { this.sg = [{ st: 0, lv: 1, sl: 0 }]; this.si = 0; this.ic = 1; this.on = false; }
  set(iv, segs) {
    this.sg = []; let t = 0, l = iv;
    for (const [d, tg] of segs) { this.sg.push({ st: t, lv: l, sl: d > 0 ? (tg - l) / d : 0 }); t += d; l = tg; }
    this.sg.push({ st: t, lv: l, sl: 0 }); this.si = 0;
  }
  at(ec) {
    if (!this.on) return 1;
    const t = ec * this.ic;
    while (this.si + 1 < this.sg.length && t >= this.sg[this.si + 1].st) this.si++;
    const s = this.sg[this.si];
    return s.lv + s.sl * (t - s.st);
  }
}

class Vib {
  constructor() { this.dl = 0; this.ip = 1; this.dp = 0; this.on = false; this.mul = 1; }
  set(d, p, dp) { this.dl = d; this.ip = p > 0 ? 1 / p : 0; this.dp = dp; }
  upd(nt, pt) {
    if (!this.on) { this.mul = 1; return; }
    const el = this.dl > 0 ? nt - this.dl : pt;
    if (el < 0) { this.mul = 1; return; }
    const fr = (((el * this.ip) + 0.25) % 1 + 1) % 1;
    this.mul = Math.pow(2, ((1 - 4 * Math.abs(fr - 0.5)) * this.dp) / 12);
  }
}

class Gli {
  constructor() { this.off = 0; this.dur = 0; this.sl = 0; this.on = false; this.mul = 1; }
  set(o, d) { this.off = o; this.dur = d; this.sl = d > 0 ? -o / d : 0; }
  upd(nt) { this.mul = !this.on || nt >= this.dur ? 1 : Math.pow(2, (this.off + this.sl * nt) / 12); }
}

function fixG(g) { return Math.round(g * AUDIO_GAIN_SCALE); }
function appG(s, fg) { const p = s * fg; return p >= 0 ? (p + ROUND_BIAS) >> AUDIO_GAIN_SHIFT : -((-p + ROUND_BIAS) >> AUDIO_GAIN_SHIFT); }

class Voice {
  constructor(tones, gain, wf) {
    this.tones = tones; this.wf = wf; this.g = gain;
    this.osc = new Osc(); this.env = new Env(); this.vib = new Vib(); this.gli = new Gli();
    this.cpt = bpmToClocksPerTick(DEF_TEMPO); this.gr = 1; this.vl = 1; this.tr = 0; this.dt = 0;
    this.gp = null; this.lastM = null;
    this.es = new Map(); this.vs = new Map(); this.gs = new Map();
    this.tg = 1; this.cmds = []; this.ci = 0; this.rp = [];
    this.play = false; this.loop = false; this.ndc = 0; this.sec = 0;
    this.bf = 0; this.vb = 0; this.vc = 0; this.rnc = 0; this.enc = 0; this.pbt = 0;
    this.nmt = 0; this.ngu = 0; this.sc = 0; this.src = 0;
    this.cic = Math.floor(AUDIO_CLOCK_RATE / VOICE_CONTROL_RATE); this.cec = 0;
    this.la = 0; this.isg = null; this.ieg = null; this.lg = 0;
  }
  load(cmds, loop) {
    this.cmds = cmds; this.loop = loop; this.ci = 0; this.rp = [];
    this.ndc = 0; this.sec = 0; this.pbt = 0; this.lastM = null;
    this.play = cmds.length > 0;
    if (this.play) this.next();
  }
  setTone(ti) {
    const idx = ti >= 0 && ti < this.tones.length ? ti : 0;
    const t = this.tones[idx];
    this.tg = t ? t.gain : 1;
    this.vc = this.vb * this.tg;
    if (!t) return;
    if (t.mode === 0) this.osc.setWf(this.wf[idx]);
    else this.osc.setNoise(t.mode === 1);
  }
  next() {
    while (this.play) {
      if (this.ci >= this.cmds.length) {
        if (this.loop && this.sec > 0) { this.ci = 0; this.rp = []; this.sec = 0; continue; }
        this.play = false; this.ndc = 0; return;
      }
      const c = this.cmds[this.ci++];
      switch (c.type) {
        case "Tempo": this.cpt = c.clocksPerTick; this.env.ic = 1 / c.clocksPerTick; break;
        case "Quantize": this.gr = c.gateRatio; break;
        case "Tone": this.setTone(c.tone); break;
        case "Volume": this.vl = c.level; break;
        case "Transpose": this.tr = c.semitoneOffset; break;
        case "Detune": this.dt = c.semitoneOffset; break;
        case "Envelope": {
          const s = this.es.get(c.slot);
          if (s) { this.env.set(s.initialLevel, s.segments); this.env.on = true; } else this.env.on = false;
          break;
        }
        case "EnvelopeSet": this.es.set(c.slot, c); this.env.set(c.initialLevel, c.segments); this.env.on = true; break;
        case "Vibrato": {
          const s = this.vs.get(c.slot);
          if (s) { this.vib.set(s.delayTicks, s.periodTicks, s.semitoneDepth); this.vib.on = true; } else this.vib.on = false;
          break;
        }
        case "VibratoSet": this.vs.set(c.slot, c); this.vib.set(c.delayTicks, c.periodTicks, c.semitoneDepth); this.vib.on = true; break;
        case "Glide": {
          const s = this.gs.get(c.slot);
          if (s) {
            if (s.semitoneOffset !== null && s.durationTicks !== null) { this.gp = null; this.gli.set(s.semitoneOffset, s.durationTicks); }
            else this.gp = s;
            this.gli.on = true;
          } else { this.gp = null; this.gli.on = false; }
          break;
        }
        case "GlideSet":
          this.gs.set(c.slot, c);
          if (c.semitoneOffset !== null && c.durationTicks !== null) { this.gp = null; this.gli.set(c.semitoneOffset, c.durationTicks); }
          else this.gp = c;
          this.gli.on = true;
          break;
        case "Note": {
          const midi = c.midiNote + this.tr + this.dt;
          const vel = this.g * this.vl;
          this.ndc = this.cpt * c.durationTicks;
          const pc = Math.round(this.ndc * this.gr);
          if (this.gp) {
            const off = this.gp.semitoneOffset !== null ? this.gp.semitoneOffset : (this.lastM ?? midi) - midi;
            const dur = this.gp.durationTicks !== null ? this.gp.durationTicks : c.durationTicks;
            this.gli.set(off, dur);
          }
          this.startNote(midi, vel, pc);
          this.lastM = midi;
          return;
        }
        case "Rest": this.ndc = this.cpt * c.durationTicks; return;
        case "RepeatStart": this.rp.push({ i: this.ci, cnt: 0, sc: this.sec }); break;
        case "RepeatEnd": {
          const top = this.rp.pop();
          if (!top) break;
          if (this.sec === top.sc) { if (c.playCount === 0) { this.ci = this.cmds.length; this.rp = []; } break; }
          const nc = top.cnt + 1;
          if (c.playCount === 0 || nc < c.playCount) { this.rp.push({ i: top.i, cnt: nc, sc: this.sec }); this.ci = top.i; }
          break;
        }
      }
    }
  }
  startNote(midi, vb, dc) {
    const psc = this.sc, pr = this.src;
    this.bf = A4_HZ * Math.pow(2, (midi - A4_MIDI) / 12);
    this.vb = vb; this.vc = vb * this.tg;
    this.rnc = dc + NOTE_INTERP_CLOCKS; this.enc = 0;
    this.nmt = this.cpt; this.ngu = NOTE_INTERP_CLOCKS;
    this.isg = null; this.ieg = null;
    this.env.si = 0; this.updMod(); this.updSc();
    this.src = pr === 0 || psc === 0 ? this.sc : Math.max(1, Math.ceil((pr * this.sc) / psc));
  }
  updMod() { const t = Math.floor(this.enc / this.cpt); this.vib.upd(t, this.pbt); this.gli.upd(t); }
  updSc() { this.sc = Math.max(1, Math.round(AUDIO_CLOCK_RATE / (this.bf * this.vib.mul * this.gli.mul) / this.osc.spc())); }
  step(cl, emit) {
    let co = 0;
    while (cl > 0) {
      let amp = 0;
      if (this.rnc > 0) {
        let g;
        if (this.enc < NOTE_INTERP_CLOCKS && this.rnc >= NOTE_INTERP_CLOCKS) {
          if (this.isg === null) this.isg = this.lg;
          const tg = fixG(this.env.at(this.enc) * this.vc);
          g = Math.trunc((this.isg * (NOTE_INTERP_CLOCKS - this.enc) + tg * this.enc + NOTE_INTERP_CLOCKS / 2) / NOTE_INTERP_CLOCKS);
        } else if (this.rnc > NOTE_INTERP_CLOCKS) {
          g = fixG(this.env.at(this.enc) * this.vc);
        } else {
          if (this.ieg === null) this.ieg = this.lg;
          g = Math.trunc((this.ieg * this.rnc + NOTE_INTERP_CLOCKS / 2) / NOTE_INTERP_CLOCKS);
        }
        this.lg = g; amp = appG(this.osc.val, g);
      } else this.lg = 0;
      if (amp !== this.la) { emit(co, amp - this.la); this.la = amp; }
      if (this.rnc === 0) return;

      const ma = this.enc < NOTE_INTERP_CLOCKS || this.env.on || this.vib.on || this.gli.on;
      const ug = ma ? Math.max(1, this.ngu - this.enc) : 1 << 30;
      const ev = Math.min(this.src, this.rnc, ug, this.cic - this.cec);
      const s = Math.min(ev, cl);
      const psc = this.sc;
      this.rnc -= s; this.enc += s; this.pbt += s / this.cpt; this.src -= s;
      const ob = this.src === 0;
      if (ob && this.rnc > 0) this.osc.adv();
      if (this.enc >= this.ngu) this.ngu = (Math.floor(this.enc / NOTE_INTERP_CLOCKS) + 1) * NOTE_INTERP_CLOCKS;
      if (s === ev && this.enc >= this.nmt) { this.nmt = (Math.floor(this.enc / this.cpt) + 1) * this.cpt; this.updMod(); this.updSc(); }
      const uc = this.cic - this.cec;
      if (s >= uc) { this.cec = (s - uc) % this.cic; this.updSc(); } else this.cec += s;
      if (this.rnc === 0) this.src = 0;
      else if (ob) this.src = this.sc;
      else if (this.sc !== psc) this.src = Math.max(1, Math.ceil((this.src * this.sc) / psc));
      co += s; cl -= s;
    }
  }
  win(wc, bco, emit) {
    let rem = wc, off = 0;
    while (rem > 0) {
      if (!this.play) { this.step(rem, (co, d) => emit(bco + off + co, d)); return; }
      const ch = Math.min(rem, this.ndc);
      if (ch > 0) { this.step(ch, (co, d) => emit(bco + off + co, d)); off += ch; rem -= ch; this.ndc -= ch; this.sec += ch; }
      while (this.play && this.ndc === 0) this.next();
    }
  }
}

export function renderCommandListsToPcm16(channelSpecs, durationSec, tones = createDefaultTones()) {
  const n = Math.max(1, Math.round(durationSec * AUDIO_SAMPLE_RATE));
  const out = new Int16Array(n), wf = tones.map(quantizeWf);
  const vs = channelSpecs.map((sp) => {
    const ch = new Voice(tones, sp.gain ?? DEFAULT_CHANNEL_GAIN, wf);
    ch.load(sp.commands, Boolean(sp.loop));
    return ch;
  });
  let integ = 0, run = 0, prevC = 0;
  const cStep = AUDIO_CLOCK_RATE / AUDIO_SAMPLE_RATE;
  let cap = 64, dOff = new Int32Array(cap), dVal = new Int32Array(cap), dLen = 0;
  const push = (co, d) => {
    if (d === 0) return;
    if (dLen >= cap) {
      const nc = cap * 2, no = new Int32Array(nc), nv = new Int32Array(nc);
      no.set(dOff); nv.set(dVal); dOff = no; dVal = nv; cap = nc;
    }
    dOff[dLen] = co; dVal[dLen++] = d;
  };
  for (let i = 0; i < n; i++) {
    const nxt = Math.round((i + 1) * cStep), wc = Math.max(1, nxt - prevC);
    dLen = 0;
    for (let vi = 0; vi < vs.length; vi++) vs[vi].win(wc, 0, push);
    let avg = run;
    if (dLen > 0) {
      for (let a = 1; a < dLen; a++) {
        const ko = dOff[a], kv = dVal[a];
        let b = a - 1;
        while (b >= 0 && dOff[b] > ko) { dOff[b + 1] = dOff[b]; dVal[b + 1] = dVal[b]; b--; }
        dOff[b + 1] = ko; dVal[b + 1] = kv;
      }
      let ws = 0, cur = 0;
      for (let k = 0; k < dLen; k++) {
        const co = dOff[k];
        if (co > cur) { ws += run * (co - cur); cur = co; }
        run += dVal[k];
      }
      if (cur < wc) ws += run * (wc - cur);
      avg = ws / wc;
    }
    integ += (avg - integ) / 512.0;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(avg - integ)));
    prevC = nxt;
  }
  return out;
}

export function renderMmlToPcm16(mml, opts = {}) {
  const tones = opts.tones || createDefaultTones();
  const cmds = parseMml(mml);
  const rawSec = getCommandsDurationSec(cmds);
  const dur = opts.durationSec || (rawSec === null ? 4.0 : rawSec + 0.04);
  return renderCommandListsToPcm16([{ commands: cmds, gain: opts.gain ?? DEFAULT_CHANNEL_GAIN, loop: rawSec === null }], dur, tones);
}

export function renderBgmChannelsToPcm16(mmlArr, durSec, opts = {}) {
  const tones = opts.tones || createDefaultTones();
  const specs = mmlArr.slice(0, 4).filter(Boolean).map((mml) => ({ commands: parseMml(mml), gain: opts.gain ?? DEFAULT_CHANNEL_GAIN, loop: true }));
  return renderCommandListsToPcm16(specs, durSec, tones);
}

export class HakoPolyAudio {
  constructor() {
    this.ctx = null; this.masterGain = null; this.bgmGain = null; this.sfxGain = null;
    this.bgmSource = null; this.bgmPlaying = false; this.muted = false;
    this.tones = createDefaultTones(); this._pending = null; this._bgmKey = ""; this._sfxCache = new Map(); this._bgmCache = new Map();
  }
  _ensureGraph() {
    if (this.ctx) return this.ctx;
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC({ sampleRate: AUDIO_SAMPLE_RATE });
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 1.0;
    this.masterGain.connect(this.ctx.destination);
    this.bgmGain = this.ctx.createGain(); this.bgmGain.gain.value = 0.85; this.bgmGain.connect(this.masterGain);
    this.sfxGain = this.ctx.createGain(); this.sfxGain.gain.value = 1.0; this.sfxGain.connect(this.masterGain);
    return this.ctx;
  }
  _toBuf(pcm16) {
    const b = this.ctx.createBuffer(1, pcm16.length, AUDIO_SAMPLE_RATE), c = b.getChannelData(0);
    for (let i = 0; i < pcm16.length; i++) c[i] = pcm16[i] / 32768.0;
    return b;
  }
  unlock() {
    const ctx = this._ensureGraph();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().then(() => { if (this._pending && !this.bgmPlaying) this._startBgm(this._pending); }).catch(() => {});
    } else if (this._pending && !this.bgmPlaying) {
      this._startBgm(this._pending);
    }
  }
  _startBgm(pcm16) {
    if (!this.ctx || !pcm16) return;
    this.stopBgm(false);
    const src = this.ctx.createBufferSource();
    src.buffer = this._toBuf(pcm16); src.loop = true; src.connect(this.bgmGain); src.start();
    this.bgmSource = src; this.bgmPlaying = true;
  }
  // Renders a BGM ahead of time (e.g. in init) so that playBgm() later starts without a pause.
  // Rendering takes a while for long songs (about 0.4 s for a 2-minute song on a laptop).
  prepareBgm(channels) {
    const arr = Array.isArray(channels) ? channels.slice(0, 4).filter(Boolean) : [];
    if (!arr.length) return null;
    const key = arr.join("||");
    let pcm = this._bgmCache.get(key);
    if (!pcm) {
      const loopSec = Math.max(...arr.map((m) => getMmlDurationSec(m) || 8.0));
      pcm = renderBgmChannelsToPcm16(arr, loopSec, { tones: this.tones, gain: DEFAULT_CHANNEL_GAIN });
      this._bgmCache.set(key, pcm);
    }
    return { key, pcm };
  }
  playBgm(channels) {
    const prepared = this.prepareBgm(channels);
    if (!prepared) return 0;
    if (prepared.key !== this._bgmKey || !this._pending) {
      this._pending = prepared.pcm;
      this._bgmKey = prepared.key;
    }
    const ctx = this._ensureGraph();
    if (!ctx) return 0;
    if (ctx.state === "running") this._startBgm(this._pending);
    else ctx.resume().then(() => { if (this._pending && !this.bgmPlaying) this._startBgm(this._pending); }).catch(() => {});
    return this._pending.length / AUDIO_SAMPLE_RATE;
  }
  stopBgm(clear = true) {
    if (this.bgmSource) { try { this.bgmSource.stop(); } catch {} this.bgmSource = null; }
    this.bgmPlaying = false;
    if (clear) this._pending = null;
  }
  playSfx(mml, boost = 1.6) {
    const ctx = this._ensureGraph();
    if (!ctx) return 0;
    const key = `${boost}|${mml}`;
    let entry = this._sfxCache.get(key);
    if (!entry) {
      const pcm = renderMmlToPcm16(mml, { tones: this.tones, gain: DEFAULT_CHANNEL_GAIN * boost });
      entry = { pcm, buf: this._toBuf(pcm) };
      this._sfxCache.set(key, entry);
    }
    const pcm = entry.pcm;
    const go = () => {
      const src = ctx.createBufferSource();
      src.buffer = entry.buf; src.connect(this.sfxGain); src.start();
    };
    if (ctx.state === "running") go(); else ctx.resume().then(go).catch(() => {});
    return pcm.length / AUDIO_SAMPLE_RATE;
  }
  setMuted(m) {
    this.muted = Boolean(m);
    if (this.masterGain) this.masterGain.gain.value = this.muted ? 0 : 1.0;
  }
}
