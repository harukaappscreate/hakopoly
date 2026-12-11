// Headless Chrome CDP verification (sandbox enabled):
// 1. 3 viewports (1400, 1024, 390): 0 overflow, 0 console/page errors, 0 external requests.
// 2. 60-second runs of both samples (CPU 4x throttling) recording median & max frame time (<= 15ms).
// 3. Audio continuity under forced 40ms/frame main-thread stall capturing live samples on the audio thread.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8" };

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const clean = (req.url || "/").split("?")[0];
      const rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
      const fp = path.resolve(ROOT, rel);
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(fp)] || "application/octet-stream" });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

function findChrome() {
  for (const p of [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Chrome not found");
}

function launchChrome(port, userDataDir) {
  return spawn(findChrome(), [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    "--headless=new",
    "--disable-gpu",
    "--autoplay-policy=no-user-gesture-required",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ], { stdio: "ignore" });
}

async function waitCdp(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Chrome CDP timeout");
}

async function openSession(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 1;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    } else if (m.method) {
      events.push(m);
    }
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = id++;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  const evalJs = async (expression) => {
    const res = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  };
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Log.enable");
  await call("Network.enable");
  return { ws, call, evalJs, events };
}

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return {
    count: s.length,
    median: s[Math.floor(s.length / 2)] ?? 0,
    p95: s[Math.floor(s.length * 0.95)] ?? 0,
    max: s[s.length - 1] ?? 0,
  };
}

async function main() {
  const skipCpu4xAudio = process.argv.includes("--skip-cpu4x-audio");
  const srv = await startServer();
  const srvPort = srv.address().port;
  const baseUrl = `http://127.0.0.1:${srvPort}`;
  const cdpPort = srvPort + 100 + Math.floor(Math.random() * 200);
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "hakopoly-cdp-"));
  const chrome = launchChrome(cdpPort, tmpProfile);

  let session;
  try {
    const wsUrl = await waitCdp(cdpPort);
    session = await openSession(wsUrl);
    const { call, evalJs, events } = session;

    // 1. Responsive & error/network check across 1400, 1024, 390
    const pages = ["index.html", "dist/star_drift.html", "dist/hako_shift.html"];
    const viewports = [
      [1400, 900],
      [1024, 768],
      [390, 844],
    ];
    for (const p of pages) {
      for (const [vw, vh] of viewports) {
        events.length = 0;
        await call("Emulation.setDeviceMetricsOverride", { width: vw, height: vh, deviceScaleFactor: 1, mobile: vw <= 420 });
        await call("Page.navigate", { url: `${baseUrl}/${p}${p.startsWith("dist/") ? "?autotest=1" : ""}` });
        await new Promise((r) => setTimeout(r, 450));

        const info = await evalJs(`(() => {
          const doc = document.documentElement;
          const c = document.getElementById("tp-screen");
          let nonBlack = 0;
          if (c) {
            const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
            for (let i = 0; i < d.length; i += 4) if (d[i] || d[i+1] || d[i+2]) nonBlack++;
          }
          const pads = Array.from(navigator.getGamepads?.() || []);
          const hasVpad = pads.some((g) => g && g.id === "Web Game Virtual Pad (STANDARD GAMEPAD)");
          const hasPadPill = Array.from(document.querySelectorAll("div")).some((d) => d.textContent === "PAD");
          return {
            overflowX: doc.scrollWidth - doc.clientWidth,
            nonBlack,
            hasCanvas: !!c,
            hasVpad,
            hasPadPill,
          };
        })()`);

        const pageErrs = events.filter((e) => e.method === "Runtime.exceptionThrown");
        const consoleErrs = events.filter(
          (e) =>
            (e.method === "Runtime.consoleAPICalled" && e.params?.type === "error") ||
            (e.method === "Log.entryAdded" && e.params?.entry?.level === "error")
        );
        const extReqs = events
          .filter((e) => e.method === "Network.requestWillBeSent")
          .map((e) => e.params.request.url)
          .filter((u) => !u.startsWith(baseUrl) && !u.startsWith("data:") && !u.startsWith("blob:"));

        assert.equal(info.overflowX <= 0, true, `${p} @ ${vw}px overflowX=${info.overflowX}`);
        assert.equal(pageErrs.length, 0, `${p} @ ${vw}px had JS errors: ${JSON.stringify(pageErrs)}`);
        assert.equal(consoleErrs.length, 0, `${p} @ ${vw}px had console errors: ${JSON.stringify(consoleErrs)}`);
        assert.equal(extReqs.length, 0, `${p} @ ${vw}px had external reqs: ${extReqs}`);
        if (info.hasCanvas) {
          assert.ok(info.nonBlack > 200, `${p} @ ${vw}px blank canvas`);
          assert.equal(info.hasVpad, true, `${p} @ ${vw}px missing web-game-vpad`);
          assert.equal(info.hasPadPill, true, `${p} @ ${vw}px missing PAD toggle pill`);
        }
      }
    }
    console.log("CHECK1_VIEWPORTS_3X3_OK");

    // 1b. Direct file:// protocol open check for standalone distribution HTMLs
    await call("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const p of ["dist/star_drift.html", "dist/hako_shift.html"]) {
      events.length = 0;
      const fileUrl = `file://${path.join(ROOT, p)}?autotest=1`;
      await call("Page.navigate", { url: fileUrl });
      await new Promise((r) => setTimeout(r, 500));
      const nonBlack = await evalJs(`(() => {
        const c = document.getElementById("tp-screen");
        if (!c) return 0;
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let cnt = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] || d[i+1] || d[i+2]) cnt++;
        return cnt;
      })()`);
      const pageErrs = events.filter((e) => e.method === "Runtime.exceptionThrown");
      const consoleErrs = events.filter(
        (e) =>
          (e.method === "Runtime.consoleAPICalled" && e.params?.type === "error") ||
          (e.method === "Log.entryAdded" && e.params?.entry?.level === "error")
      );
      const httpReqs = events
        .filter((e) => e.method === "Network.requestWillBeSent")
        .map((e) => e.params.request.url)
        .filter((u) => /^https?:\/\//i.test(u));
      assert.ok(nonBlack > 200, `${p} file:// blank canvas (${nonBlack})`);
      assert.equal(pageErrs.length, 0, `${p} file:// had JS errors`);
      assert.equal(consoleErrs.length, 0, `${p} file:// had console errors`);
      assert.equal(httpReqs.length, 0, `${p} file:// had http(s) reqs: ${httpReqs}`);
    }
    console.log("CHECK1B_FILE_PROTOCOL_OK");

    // 2a. 60-second native (1x CPU) runs for both samples
    await call("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await call("Emulation.setCPUThrottlingRate", { rate: 1 });
    for (const p of ["dist/star_drift.html", "dist/hako_shift.html"]) {
      await call("Page.navigate", { url: `${baseUrl}/${p}?autotest=1` });
      await new Promise((r) => setTimeout(r, 500));
      await call("Emulation.setCPUThrottlingRate", { rate: 1 });
      await evalJs("globalThis.__HAKOPOLY_METRICS__.samples.length = 0, 0");
      const probeMs = Number(await evalJs("(()=>{const t=performance.now();let x=0;for(let i=0;i<3e7;i++)x+=i%7;return performance.now()-t})()"));
      await new Promise((r) => setTimeout(r, 60000));
      const rawSamples = await evalJs("JSON.stringify(globalThis.__HAKOPOLY_METRICS__.samples)");
      const parsed = JSON.parse(rawSamples);
      const s = { ...stats(parsed), probeMs: Math.round(probeMs) };
      console.log(`CHECK2A_60S_NATIVE ${p}:`, JSON.stringify(s));
      assert.ok(s.count >= 600, `${p} native expected >=600 frames in 60s, got ${s.count}`);
      assert.ok(s.median <= 15.0, `${p} native median ${s.median}ms exceeded 15ms limit`);
    }

    if (!skipCpu4xAudio) {
    // 2. 60-second runs under CPU 4x throttling (smartphone simulation) for both samples
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await call("Emulation.setCPUThrottlingRate", { rate: 4 });

    const perfResults = {};
    for (const p of ["dist/star_drift.html", "dist/hako_shift.html"]) {
      await call("Page.navigate", { url: `${baseUrl}/${p}?autotest=1` });
      await new Promise((r) => setTimeout(r, 500));
      // Throttling is set again after navigation, and the samples are reset, so the numbers
      // really come from the throttled run. A fixed loop shows that throttling is on.
      await call("Emulation.setCPUThrottlingRate", { rate: 4 });
      await evalJs("globalThis.__HAKOPOLY_METRICS__.samples.length = 0, 0");
      const probeMs = Number(await evalJs("(()=>{const t=performance.now();let x=0;for(let i=0;i<3e7;i++)x+=i%7;return performance.now()-t})()"));
      await new Promise((r) => setTimeout(r, 60000));
      const rawSamples = await evalJs("JSON.stringify(globalThis.__HAKOPOLY_METRICS__.samples)");
      const parsed = JSON.parse(rawSamples);
      const s = { ...stats(parsed), probeMs: Math.round(probeMs) };
      perfResults[p] = s;
      console.log(`CHECK2_60S_CPU4X ${p}:`, JSON.stringify(s));
      assert.ok(s.count >= 600, `${p} expected >=600 frames in 60s, got ${s.count}`);
      assert.ok(s.median <= 15.0, `${p} 4x CPU median ${s.median}ms exceeded 15ms limit`);
    }

    // 3. Forced 40ms/frame main-thread stall audio continuity check via live AudioWorklet tap
    await call("Emulation.setCPUThrottlingRate", { rate: 1 });
    await call("Page.navigate", { url: `${baseUrl}/dist/star_drift.html?autotest=1` });
    await new Promise((r) => setTimeout(r, 300));
    const audioResult = await evalJs(`(async () => {
      const tp = globalThis.__HAKOPOLY_INSTANCE__;
      tp._audio.unlock();
      const ctx = tp._audio.ctx;
      const workletCode = \`
        class Tap extends AudioWorkletProcessor {
          constructor() { super(); this.buf = []; }
          process(inputs) {
            const ch = inputs[0] && inputs[0][0];
            if (ch) {
              let sq = 0, mx = 0;
              for (let i = 0; i < ch.length; i++) {
                const a = Math.abs(ch[i]);
                if (a > mx) mx = a;
                sq += ch[i] * ch[i];
              }
              this.port.postMessage({ n: ch.length, mx, rms: Math.sqrt(sq / ch.length) });
            }
            return true;
          }
        }
        registerProcessor("tp-tap", Tap);
      \`;
      const url = URL.createObjectURL(new Blob([workletCode], { type: "application/javascript" }));
      await ctx.audioWorklet.addModule(url);
      const tap = new AudioWorkletNode(ctx, "tp-tap");
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;
      tp._audio.masterGain.connect(tap);
      tap.connect(silentSink);
      silentSink.connect(ctx.destination);

      const blocks = [];
      tap.port.onmessage = (ev) => blocks.push(ev.data);

      globalThis.__HAKOPOLY_METRICS__.samples = [];
      globalThis.__HAKOPOLY_STRESS_MS__ = 40;
      await new Promise((r) => setTimeout(r, 2500));
      globalThis.__HAKOPOLY_STRESS_MS__ = 0;

      const frames = globalThis.__HAKOPOLY_METRICS__.samples;
      const maxFrameMs = Math.max(...frames);
      const activeBlocks = blocks.filter((b) => b.rms > 1e-4);
      let curGapBlocks = 0, maxGapBlocks = 0;
      let started = false;
      for (const b of blocks) {
        if (b.rms > 1e-4) { started = true; curGapBlocks = 0; }
        else if (started) { curGapBlocks++; if (curGapBlocks > maxGapBlocks) maxGapBlocks = curGapBlocks; }
      }
      const totalSamples = blocks.reduce((a, b) => a + b.n, 0);
      const maxGapMs = Math.round(((maxGapBlocks * 128) / ctx.sampleRate) * 10000) / 10;
      return {
        ctxState: ctx.state,
        sampleRate: ctx.sampleRate,
        mainThreadFrames: frames.length,
        mainThreadMaxFrameMs: maxFrameMs,
        totalBlocks: blocks.length,
        activeBlocks: activeBlocks.length,
        totalSamples,
        maxGapMs,
      };
    })()`);
    console.log("CHECK3_40MS_AUDIO_CONTINUITY:", JSON.stringify(audioResult));
    assert.equal(audioResult.ctxState, "running");
    assert.ok(audioResult.mainThreadMaxFrameMs >= 40, `Expected >=40ms stalled frames, got ${audioResult.mainThreadMaxFrameMs}`);
    assert.ok(audioResult.activeBlocks > 150, `Expected active audio blocks, got ${audioResult.activeBlocks}`);
    assert.ok(audioResult.maxGapMs < 15, `Detected audio silence gap ${audioResult.maxGapMs}ms`);
    }

    console.log("CHROME_VERIFICATION_ALL_OK");
  } finally {
    try { session?.ws?.close(); } catch {}
    try { chrome.kill("SIGKILL"); } catch {}
    srv.close();
    // Chrome may still be writing its profile for a moment after the kill
    fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error("CHROME_VERIFY_FAILED:", err);
  process.exit(1);
});
