# Final quality report

**Release decision — ready for controlled testing.** A broad public launch still needs physical devices, network trials and sustained-use profiling. The branch contains a working local implementation. No public site, repository history or hosting settings were changed.

## Speed and fidelity

1. **How much faster is the app?** In five local Chrome phone-viewport runs, cold transfer fell from 1,084,172 to 312,350 bytes and requests fell from 24 to six. Median cold FCP went from 468 to 360 ms, LCP from 748 to 684 ms, and editor opening from 1,065 to 288 ms. The single-photo PNG path was flat at 208 ms. Under 4× CPU slowdown, median shutter-to-roll improved from 1,597 to 334 ms and PNG result display from 3,072 to 1,089 ms.
2. **How much memory was saved?** After 100 synthetic shots, the main page retained 7.03 MB of collected JavaScript heap against 7.83 MB originally, a 10.3% reduction. End-of-run listener count fell from 1,351 to 466. There were zero active solo tracks and zero live photo URLs after each optimized cycle. Heap immediately after one native-speed export was 4.9% higher. GPU, worker and process memory remain unverified.
3. **Does the camera initialize faster?** Physical startup is unknown. Start to first generated frame went from 34.1 to 52.5 ms at native speed and from 390.1 to 203.3 ms at 4× slowdown. Native manual capture took 105.3 ms versus 87.5 ms. The app waits for playback readiness and keeps the full decoded frame.
4. **How smooth are cutouts?** Median foreground-page drawing cost in the four-input scheduling fixture fell from 12.3 to 1.8 ms, with p95 falling from 25.7 to 2.8 ms. The fixture used a real segmentation model and geometric input that produced no person. Median inference including mask work rose from 10.8 to 11.1 ms and p99 reached 256.2 ms. Two static checks of the bundled portrait passed. Smooth moving edges and frame pacing with four actual people remain unverified.
5. **Did photographic quality improve?** The previously reduced and re-encoded solo source is preserved at 1920×1080 for the tested stream. Imported 2500×1750 PNGs retained source dimensions and transparency after reload. All 17 test exports hit 900 pixels wide and all 37 custom slot centers passed. Sensor detail, human perception and color accuracy need physical references.
6. **What visual compromises remain?** Picker art uses smaller WebPs. Live Studio quality can adapt under load. Original artwork and independent still processing remain in the output path. Five of six styled export comparisons had slightly higher RGB error, all under 3 on a 255 scale. Static artwork can differ by font and engine. GIF retains format limits. No claim of pixel-identical output is warranted.

## Reliability and support

7. **Does every existing feature still work?** The production build and all 57 unit tests passed. The four-browser suite passed 39 cases and skipped five. The skipped cases cover unavailable synthetic media or Chromium-only Studio checks. The test matrix covers core journeys. Physical cameras, all combinations of effects and third-party services were not exhaustively verified.
8. **How stable is Studio?** Local rooms decoded all expected streams. Timely departure convergence improved from 0/18 to 18/18. Four-person join time dropped 372 to 273 ms locally, and 2,650 to 2,024 ms with 350 ms signaling delay. The two-person handshake became slower. Reconnection and fifth-member refusal passed in a separate extended run. Internet calls, bandwidth limits and synchronized real-world capture still need testing.
9. **Weakest tested profile?** Chrome with a 390×844 touch viewport, DPR 2 and 4× CPU slowdown on a Windows Ryzen 7 desktop-class system. It delivered a median 20.8 frame callbacks per second versus 16.3 originally. A low-cost physical phone could behave differently.
10. **Greatest browser limitation?** The Windows WebKit port lacks the canvas capture API used for video tests and rejected native Blob writes in IndexedDB. The binary fallback passed. Safari on Apple hardware needs its own validation.
11. **What needs a physical device?** Lens selection, sensor and orientation behavior, background suspension, foreground recovery, OS storage and downloads, memory pressure, assistive technology, battery, heat and group capture across actual networks.

## Production outlook

12. **What bottlenecks remain?** Model and WASM startup, first inference, full-resolution memory pressure, classic frame artwork passes, full-mesh video traffic and large simulated blocking tasks. Lighthouse mobile performance changed from 55 to 59 and median TBT from 2,042 to 2,737 ms. Median simulated LCP reached 3,645 ms. The target score of 95–100 is unmet.
13. **Ready for production?** Controlled validation is appropriate. I would hold a broad launch until the device and network matrix passes and high blocking times are understood. The two Pages prefixes work locally. The default matches the Memorie repository and the alternate build targets PHOTOBOOTH. Neither was deployed.

[Performance measurements](PERFORMANCE_RESULTS.md) · [Audit and checklist](PERFORMANCE_AUDIT.md) · [Architecture](ARCHITECTURE.md) · [Compatibility](COMPATIBILITY.md) · [Reproduction](TESTING.md) · [Change log](OPTIMIZATION_CHANGELOG.md) · [Remaining limitations](REMAINING_LIMITATIONS.md)
