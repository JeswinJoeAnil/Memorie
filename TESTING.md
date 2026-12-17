# Reproducing the MEMORIE+ checks

Run these PowerShell commands from the project root. The test machine used Node 24.16.0 and the npm lockfile. Use a clean checkout or copy for npm ci, which replaces node_modules. Use installed Chrome and Edge, plus Playwright's Firefox and WebKit builds. These commands do not publish the site.

## Build and functional checks

```powershell
npm ci
npx playwright install firefox webkit
npm test
npm run build
npm run test:e2e
npx playwright test --reporter=list
```

For an interactive local preview, run npm run dev and open http://127.0.0.1:8787/Memorie/ in a browser. For the built files, npm run serve uses http://127.0.0.1:8788/Memorie/ by default.

The first browser command is the Chrome subset. The full matrix uses one worker and starts server.mjs on loopback port 8898. TEST_PORT can override it. The suite tests the built files. Rebuild after source edits. It uses fresh browser profiles, intercepts external requests and installs tests/synthetic.mjs before application startup. No OS camera grant is needed.

- The mobile budget checks for at most ten local requests and no early model, Studio, editor, filter worker, background music or export requests. It then scrolls to verify picker image loading.
- The camera workflow checks source dimensions, mirror and framing, countdown interruption, rapid activation, camera loss, resume, retake, GIF and burst replacement. It moves a photo and sticker, changes template, validates downloaded bytes, reloads the draft, then clears it.
- Other cases cover corrupt input, transparent imports, blocked editor chunks and retries, missing media APIs, opt-out, stale drafts, keyboard focus and pointer cancellation. The Studio fallback test uses a local signaling stub and prevents model download. It checks a 1920×1080 Split frame through the editor and a return via the booth at 320 pixels wide.
- Two-page Studio tests use local signaling and real WebRTC with generated video. They check two takes under one code, both camera regions in the resulting images, paused video during editing, independent guest exit and host shutdown with the last strip intact.
- The responsive test checks horizontal bounds and minimum width for selected booth controls at twelve widths and two heights each. It does not judge every interaction or drawn pixel.
- WebKit on Windows lacks the synthetic canvas stream used by the three capture tests. The Studio model failure and two-page WebRTC tests are scoped to Chromium. Inspect skips separately from failures.

## Baseline and performance

The local archive includes the two existing working-tree changes. A checkout of the commit alone differs from that baseline. Use the extracted copy for source comparisons. To recover later, extract source.tar into a new empty folder and install its dependencies there. Do not unpack over your edits.

```powershell
$base = Join-Path $env:LOCALAPPDATA 'MemorieBaseline-e4fc18e-1216'
$lab = Join-Path $env:TEMP ('memorie-tests-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $lab
Get-FileHash -Algorithm SHA256 "$base/source.tar"
node tests/bench.mjs "$base/dist" "$lab/before.json" 5
node tests/bench.mjs dist "$lab/after.json" 5
node tests/bench.mjs "$base/dist" "$lab/before-4x.json" 3 4
node tests/bench.mjs dist "$lab/after-4x.json" 3 4
$env:BASELINE = '1'
node tests/lifecycle.mjs "$base/dist" 5 20
Remove-Item Env:BASELINE
node tests/lifecycle.mjs dist 5 20
```

The benchmark arguments are build directory, result path, run count and CPU slowdown. The lifecycle arguments are directory, cycles and shots per cycle. Ports are 8799 and 8797. Both expect /Memorie/. Compare identical browsers, machine power mode, scaling and workload. Run only one timed workload at a time. The memory test checks camera shutdown, object URL growth and post-collection heap growth below 35% between the first and last cycles. This is a regression alarm. A passing run cannot establish a leak-free app.

## Editor imagery and timings

```powershell
$env:EDITOR_SOURCE = "$base/studio-sources"
$env:EDITOR_ARTIFACTS = "$lab/editor-before"
node tests/editor-benchmark.mjs
Remove-Item Env:EDITOR_SOURCE
$env:BLOB_INPUT = '1'
$env:EDITOR_ARTIFACTS = "$lab/editor-after"
node tests/editor-benchmark.mjs
Remove-Item Env:BLOB_INPUT, Env:EDITOR_ARTIFACTS
```

The Vite harness resolves the original source and worker files while retaining the same fixture and tools. RUNS defaults to three per filtered still and four-frame GIF case. VISUAL_ONLY=1 limits work to six styled previews. Inspect matching preview and export PNGs together. Automatic checks cover opaque RGB error below 10 on a scale of 255, 900-pixel widths, every custom slot center within 25 channel levels, GIF MIME and size, plus browser errors. Short pixel hashes are diagnostic across identical environments. Differences in fonts, randomized film effects, timestamps and antialiasing make universal hash equality inappropriate.

## Studio

```powershell
$env:RUNS = '3'
node src/studio/media/loopback.mjs
$env:SIGNAL_DELAY = '350'
node src/studio/media/loopback.mjs
Remove-Item Env:SIGNAL_DELAY, Env:RUNS
$env:EXTENDED = '1'
node src/studio/media/loopback.mjs
Remove-Item Env:EXTENDED
node tests/studio-model.mjs
$env:PORTRAIT = '1'
node src/studio/performance/studioBench.mjs
$env:STUDIO_CPU = '1'
node src/studio/performance/studioBench.mjs
Remove-Item Env:STUDIO_CPU, Env:PORTRAIT
```

Loopback uses actual RTCPeerConnection, PeerJS, data channels and video decoding inside one tab. Signaling is local and ICE servers are excluded. STUDIO_SOURCE can select the extracted baseline. It is expected to fail the new cleanup and control-byte assertions. EXTENDED exercises interruption and reconnect, pause, shutter acknowledgements, a fifth participant, leave/rejoin and host exit.

The last two harnesses require access to the public MediaPipe selfie model. The production check allows only that external asset, so a blocked Google Fonts request is expected. The microbenchmark uses Vite and generated frames. PORTRAIT adds an untimed foreground/background alpha check using the repository's Soft Flash thumbnail. For an original Studio comparison, run the same studioBench.mjs harness from an isolated baseline copy with its dependencies and PORTRAIT unset. Check the backend and ready fields before interpreting timings. Use three independent launches per backend. The capture fixture requests 1600×900 to match the historical benchmark. Normal group output is 1920×1080.

## Lighthouse and alternate Pages path

```powershell
npm install --prefix "$lab" lighthouse@13.8.0
Copy-Item tests/lighthouse.mjs "$lab/lighthouse.mjs"
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
foreach ($n in 1..3) {
  node "$lab/lighthouse.mjs" "$base/dist" "$lab/lh-before-$n.json"
  node "$lab/lighthouse.mjs" dist "$lab/lh-after-$n.json"
}
$env:PAGES_BASE = '/PHOTOBOOTH/'
npm run build -- --outDir "$lab/photo-pages"
node tests/studio-model.mjs "$lab/photo-pages"
Remove-Item Env:PAGES_BASE
```

Lighthouse runs against Vite preview on 8859 with its simulated mobile settings. The Studio production check uses 8860. The separate output directory keeps the default build intact. The website workflow currently builds with the default prefix. The PHOTOBOOTH target must supply its own base before publishing.

## Physical release checks

Use test images with consent. On each target phone, verify a cold permission grant, denial, return from background, lens change, portrait and landscape, actual negotiated resolution, meter and focus, framing, colors, transparent artwork, long strips and saving from the OS share or download UI. Repeat after twenty minutes and inspect device memory, heat and frame cadence. Include interrupted downloads, storage exhaustion, slow networks and a fresh cache. For group capture, use independent networks, TURN-only connectivity, loss, reconnect, four moving subjects and a host exit during countdown. Compare local results for omissions, motion delay and hair or shoulder edges. Record every failed case and OS build.
