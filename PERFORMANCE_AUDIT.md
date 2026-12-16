# MEMORIE+ audit and working checklist

The starting point is e4fc18e plus the existing Hero.jsx and useMediaQuery.js edits. A pre-edit archive, extracted sources, build and logs are in %LOCALAPPDATA%\MemorieBaseline-e4fc18e-1216 on the original Windows machine. The SHA-256 of source.tar is A3A11216250880FCE256CCCFC79C4C32E749A1CE5ACD61552FB0031CE743AE43. Preserve that archive independently of Git. The optimization branch is codex/memorie-performance. No production changes were made.

## Findings by risk

| Area | Cause and user impact | Action and status |
|---|---|---|
| Still detail | The shared import/capture path capped the long edge at 1600, flattened alpha, retried lossy JPEG under a draft byte target and built base64 strings. | Fixed for solo stills. Retain import bytes and encode full video frames as PNG. Higher native and disk memory remain a risk. |
| Camera state | Permission, playback, device loss and ownership could diverge. A live camera remained in the editor. | Separate request and decoded readiness, support available devices, stop stale requests and release tracks. Verified with generated video. Physical negotiation remains open. |
| Shutter consistency | The first pass waited for a new frame even on a ready manual shot. Delayed work could outlive a stopped clip or changed roll. | Draw the displayed frame for a ready direct shot. Wait on timed and repeated shots. Cancel with operation IDs and publish only complete clips. A 4× throttling test then exposed multi-second PNG stalls. Worker encoding with a fallback brought the median below the original JPEG path. |
| Roll and draft | An older save could race a clear. Re-encoding for persistence lost detail. Editing during restoration risked replacing photos. | Serialize IndexedDB changes, store keyed blobs transactionally, warn on persistence failure, retain legacy support and offer opt-out. A WebKit transaction probe exposed Blob storage failure. Exact binary fallback and opt-out checks now pass. One origin-wide draft remains. |
| Template and artwork | Fractional scaling was truncated to 899 pixels in 16 fixtures. DOM image replacement also risked preview grades, intermediate JPEG and selection UI entering output. | Independent integer target canvas, measured transforms, original art and separate trim. Verified widths, 37 slot centers and six styled comparisons. |
| Editor load | A long route exit, repeated thumbnail mounting and synchronous measurement on each click delayed the next action. | Overlap the import with a shorter transition. Mount the editor picker once and use resize notifications. Retry failed features in place. Measured a large improvement. |
| Editing and animation | Duplicate preview work, whole-canvas reads, repeated static grading and synchronous palette generation multiplied cost and left references alive. | Share pending grades, release previews, coalesce edits, reuse static GIF layers and isolate pixel and palette work. Clean classic-only exports can cost more. |
| Group composition | Squaring camera inputs, carrying preview masks over to stills or filling a portrait window could crop people. | Fit and unpad the mask, freeze independent sources, check all participants, resegment and default group photos to contain. Real hair and fast movement remain unverified. |
| Segmentation | Synchronous preview inference competed with rendering. Idle frames were repainted and old buffers could remain. | One in-flight preview, worker GPU/CPU and local CPU fallback, frame-driven refresh, tier hysteresis and teardown. First inference and poor connectivity remain expensive. |
| Studio failure | A model failure or a missing camera could make a shot unusable. | Surface retry or Split frame. Reject invalid and incomplete shots. Model failure and production module initialization were tested separately. |
| Room membership | Simultaneous joins could initiate redundant calls. Batched state could lose updates and stale roster entries kept connections alive. | Host-owned versioning, control admission, deterministic media pairs, reconnect handling and cleanup. Verified in local 2–4 member rooms. Admission adds two-person delay. |
| Bandwidth | Repeated transforms sent an unchanged background to the whole room. | Reuse static state, bound the transfer and consolidate updates. Measured data-channel payload reduction. Full-mesh media traffic remains. |
| Timing | Unsynchronized clocks and early departures could drop the last frame. | Exchange clock information, use deadlines, verify the roster and wait for bounded capture acknowledgements. No WAN simultaneity guarantee. |
| Initial requests | Eager media, redundant grading, large sample images, template PNGs and unrelated feature code competed with first render. | Defer work by viewport and intent, generate picker previews and use responsive assets. Keep originals. Reduce initial same-origin bytes. |
| Styles and accessibility | A hidden mobile audio label had no accessible name. Two footer texts lacked contrast. Motion, dialogs and hidden controls created extra interaction work. | Label buttons, increase contrast, support keyboard edits, focus restoration and reduced motion. Lighthouse landing-page checks improved. Manual assistive technology review remains. |
| Delivery | The named production path and repository default differ. CDN loader and installed runtime versions could diverge. | Configurable Pages prefix and matching metadata, WASM assets from the locked dependency and correct local MIME. Increased full build footprint. External public weights still required. |
| Local resources | Retained preview URLs, DOM nodes, listeners and camera tracks accumulated across cycles. | Explicit URL ownership and cancellation plus scoped listeners. Five-cycle results improved. V8 growth is still positive and native memory remains unmeasured. |
| Lab reliability | A benchmark accidentally paired different pixel-worker protocols. Console-retained objects also distorted early heap runs. | Use matching source for queried worker files, clear inspector entries before collection, bound test duration and separate warm/cold reports. Exclude incomplete runs. |

## Acceptance checklist

- [x] Protect the original tree and measure a production baseline. Original Vitest run passed 31 tests.
- [x] Trace entry, dependencies, privacy boundaries, camera, editing, Studio and export. See ARCHITECTURE.md.
- [x] Reduce startup work, separate capture fidelity from preview cost and test interruptions.
- [x] Exercise all templates, styled comparisons, editing, still and GIF output.
- [x] Exercise Studio room state, media cleanup, worker initialization, model failure, fallback and capture.
- [x] Inspect browser differences, compare repeated cycles and record regressions alongside gains.
- [x] Provide repeatable local scripts and separate release limitations from verified results.
- [ ] Measure real-device first frame, sensors, battery, memory pressure, thermal stability and sustained capture.
- [ ] Validate real foregrounds, public network behavior, Safari and production hosting. Gather field latency only with appropriate consent.

See PERFORMANCE_RESULTS.md for the measurements, TESTING.md for reproduction and FINAL_QUALITY_REPORT.md for the release decision.
