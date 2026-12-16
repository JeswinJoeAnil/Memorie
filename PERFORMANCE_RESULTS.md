# Performance results

Measured locally on 16 December 2026. The original build was made from e4fc18e with both pre-existing local edits. Production startup and workflow comparisons use the same preview host, Chrome 158.0.8127.108, Windows 10.0.26300 and Ryzen 7 6800H. Node 24.16.0 ran the harnesses. See [test commands](TESTING.md) and [numeric samples](tests/results/measurements.json).

**Reading the tables.** Main columns show medians unless specified. Positive gain means lower cost or higher frame rate. A dash marks a quantity without a useful relative gain. Times are milliseconds and sizes are bytes. Nearest-rank p95 and p99 collapse to the maximum for small samples. These are observations from short lab workloads. They provide weak estimates of population tails and do not establish statistical significance. A 1–2 ms difference can be noise.

## Production load and solo workflow

tests/bench.mjs used a 390×844 touch viewport at DPR 2 and a clean context per repeat. The warm measurement reloads the same page with a five-minute cache policy. External DNS was blocked. All transfers are same-origin browser Resource Timing entries, including the document. Workers can have separate resource timelines. JS, CSS and images count decoded HTTP body length, which differs from transfer length and pixel memory.

FCP, LCP and layout shifts come from browser entries. The early sample closes 1.8 seconds after the start control and first paint are available. Long-task excess sums the portion above 50 ms in that window. The separate Lighthouse table uses that tool's own TBT definition. Start control is a DOM readiness proxy. ScriptDuration is the CDP counter at the checkpoint. Neither measure is field INP.

The post-reload workflow generates a 1920×1080 two-color canvas with a 30 Hz marker. Acquisition covers the simulated stream factory. Start to first frame uses the first presented-frame callback. Rate and intervals cover 25 callbacks per run. Missed callbacks compare the presented-frame sequence and dropped frames use getVideoPlaybackQuality. The action clock covers click through the target DOM state plus a rendering frame. PNG completion ends at result-preview insertion, with image decode and dimensions verified separately. Browser download and disk write time are excluded.

### Native CPU, five runs

#### Cold

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| CLS | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| Long-task excess, ms | 88 | 74 | +15.91% | 95 / 95 | 80 / 80 |
| Long tasks | 1 | 1 | 0% | 2 / 2 | 1 / 1 |
| LCP, ms | 748 | 684 | +8.56% | 2,172 / 2,172 | 2,120 / 2,120 |
| Start button in DOM, ms | 153.1 | 129.2 | +15.61% | 270.6 / 270.6 | 312.6 / 312.6 |
| FCP, ms | 468 | 360 | +23.08% | 1,972 / 1,972 | 1,892 / 1,892 |
| Resource entries incl. document | 24 | 6 | +75% | 24 / 24 | 6 / 6 |
| Entries with a transfer | 24 | 6 | +75% | 24 / 24 | 6 / 6 |
| Transfer, B | 1,084,172 | 312,350 | +71.19% | 1,084,172 / 1,084,172 | 312,350 / 312,350 |
| JS decoded, B | 492,759 | 430,416 | +12.65% | 492,759 / 492,759 | 430,416 / 430,416 |
| CSS decoded, B | 114,624 | 115,181 | −0.49% | 114,624 / 114,624 | 115,181 / 115,181 |
| Images decoded body, B | 887,502 | 147,219 | +83.41% | 887,502 / 887,502 | 147,219 / 147,219 |
| DOM elements | 380 | 321 | +15.53% | 380 / 380 | 321 / 321 |
| ScriptDuration, ms | 185.1 | 165.42 | +10.63% | 198.88 / 198.88 | 178.39 / 178.39 |
| Collected JS heap, B | 4,908,108 | 4,759,228 | +3.03% | 4,914,416 / 4,914,416 | 4,764,816 / 4,764,816 |

#### Warm

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| CLS | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| Long-task excess, ms | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| Long tasks | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| LCP, ms | 604 | 572 | +5.3% | 608 / 608 | 604 / 604 |
| Start button in DOM, ms | 157.2 | 126.5 | +19.53% | 158.7 / 158.7 | 161.2 / 161.2 |
| FCP, ms | 344 | 232 | +32.56% | 364 / 364 | 300 / 300 |
| Resource entries incl. document | 24 | 6 | +75% | 24 / 24 | 6 / 6 |
| Entries with a transfer | 1 | 1 | 0% | 1 / 1 | 1 / 1 |
| Transfer, B | 300 | 300 | 0% | 300 / 300 | 300 / 300 |
| JS decoded, B | 492,759 | 430,416 | +12.65% | 492,759 / 492,759 | 430,416 / 430,416 |
| CSS decoded, B | 114,624 | 115,181 | −0.49% | 114,624 / 114,624 | 115,181 / 115,181 |
| Images decoded body, B | 887,502 | 147,219 | +83.41% | 887,502 / 887,502 | 147,219 / 147,219 |
| DOM elements | 380 | 321 | +15.53% | 380 / 380 | 321 / 321 |
| ScriptDuration, ms | 167.13 | 159.65 | +4.47% | 181.85 / 181.85 | 181.52 / 181.52 |
| Collected JS heap, B | 4,924,856 | 4,758,216 | +3.38% | 4,927,400 / 4,927,400 | 4,759,800 / 4,759,800 |

#### Camera, editor and PNG

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| Synthetic acquisition, ms | 11.4 | 10.1 | +11.4% | 13.1 / 13.1 | 10.5 / 10.5 |
| Start to first frame, ms | 34.1 | 52.5 | −53.96% | 68.6 / 68.6 | 152.4 / 152.4 |
| Decoded width, px | 1,920 | 1,920 | — | 1,920 / 1,920 | 1,920 / 1,920 |
| Decoded height, px | 1,080 | 1,080 | — | 1,080 / 1,080 | 1,080 / 1,080 |
| Video callbacks/s | 29.73 | 29.51 | −0.74% | 29.96 / 29.96 | 30.65 / 30.65 |
| Median interval, ms | 30.4 | 30.4 | 0% | 30.5 / 30.5 | 30.5 / 30.5 |
| p95 interval, ms | 60.7 | 66.8 | −10.05% | 127.4 / 127.4 | 133.5 / 133.5 |
| Dropped video frames | 1 | 1 | 0% | 1 / 1 | 1 / 1 |
| Skipped callback positions | 0 | 0 | 0% | 3 / 3 | 5 / 5 |
| Shutter to roll, ms | 87.5 | 105.3 | −20.34% | 104.4 / 104.4 | 255.2 / 255.2 |
| Open editor, ms | 1,065.4 | 288.4 | +72.93% | 1,079.1 / 1,079.1 | 524.4 / 524.4 |
| Live source tracks in editor | 1 | 0 | +100% | 1 / 1 | 0 / 0 |
| Change template, ms | 40.9 | 42.2 | −3.18% | 150.8 / 150.8 | 189.5 / 189.5 |
| PNG to result preview, ms | 208.3 | 208.1 | +0.1% | 300.2 / 300.2 | 266 / 266 |
| PNG width, px | 900 | 900 | — | 900 / 900 | 900 / 900 |
| PNG height, px | 780 | 781 | — | 780 / 780 | 781 / 781 |
| Heap after export, B | 8,325,340 | 8,729,632 | −4.86% | 8,488,620 / 8,488,620 | 8,766,720 / 8,766,720 |
| Collected heap after clear, B | 6,466,656 | 6,365,644 | +1.56% | 6,472,908 / 6,472,908 | 6,379,508 / 6,379,508 |

The native-speed median first frame arrived 18.4 ms later and the manual shot reached the roll 17.8 ms later. Standalone acquisition improved by only 1.3 ms. Track ownership, decoded readiness and saving 1920×1080 PNGs have higher priority than matching the original 1600×900 JPEG path. The first template change was 1.3 ms slower and single-photo PNG time was effectively flat. The editor opened 777 ms sooner.

### Fourfold CPU slowdown, three runs

Chrome DevTools CPU throttling stresses the page on the same hardware. It cannot reproduce a specific handset, GPU or memory limit.

#### Cold

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| CLS | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| Long-task excess, ms | 2,089 | 1,051 | +49.69% | 2,766 / 2,766 | 1,098 / 1,098 |
| Long tasks | 11 | 7 | +36.36% | 11 / 11 | 7 / 7 |
| LCP, ms | 3,320 | 1,928 | +41.93% | 5,568 / 5,568 | 3,220 / 3,220 |
| Start button in DOM, ms | 1,262.4 | 664.9 | +47.33% | 1,695 / 1,695 | 860.8 / 860.8 |
| FCP, ms | 3,320 | 1,872 | +43.61% | 5,568 / 5,568 | 3,008 / 3,008 |
| Resource entries incl. document | 24 | 6 | +75% | 24 / 24 | 6 / 6 |
| Entries with a transfer | 24 | 6 | +75% | 24 / 24 | 6 / 6 |
| Transfer, B | 1,084,172 | 312,350 | +71.19% | 1,084,172 / 1,084,172 | 312,350 / 312,350 |
| JS decoded, B | 492,759 | 430,416 | +12.65% | 492,759 / 492,759 | 430,416 / 430,416 |
| CSS decoded, B | 114,624 | 115,181 | −0.49% | 114,624 / 114,624 | 115,181 / 115,181 |
| Images decoded body, B | 887,502 | 147,219 | +83.41% | 887,502 / 887,502 | 147,219 / 147,219 |
| DOM elements | 380 | 321 | +15.53% | 380 / 380 | 321 / 321 |
| ScriptDuration, ms | 1,405.45 | 929.27 | +33.88% | 1,732.42 / 1,732.42 | 980.38 / 980.38 |
| Collected JS heap, B | 4,848,136 | 4,752,768 | +1.97% | 4,848,232 / 4,848,232 | 4,754,824 / 4,754,824 |

#### Warm

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| CLS | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| Long-task excess, ms | 1,145 | 401 | +64.98% | 1,227 / 1,227 | 407 / 407 |
| Long tasks | 11 | 6 | +45.45% | 13 / 13 | 8 / 8 |
| LCP, ms | 2,212 | 1,292 | +41.59% | 2,368 / 2,368 | 1,344 / 1,344 |
| Start button in DOM, ms | 1,203 | 673.9 | +43.98% | 1,319.6 / 1,319.6 | 704.2 / 704.2 |
| FCP, ms | 2,212 | 1,064 | +51.9% | 2,368 / 2,368 | 1,092 / 1,092 |
| Resource entries incl. document | 24 | 6 | +75% | 24 / 24 | 6 / 6 |
| Entries with a transfer | 1 | 1 | 0% | 1 / 1 | 1 / 1 |
| Transfer, B | 300 | 300 | 0% | 300 / 300 | 300 / 300 |
| JS decoded, B | 492,759 | 430,416 | +12.65% | 492,759 / 492,759 | 430,416 / 430,416 |
| CSS decoded, B | 114,624 | 115,181 | −0.49% | 114,624 / 114,624 | 115,181 / 115,181 |
| Images decoded body, B | 887,502 | 147,219 | +83.41% | 887,502 / 887,502 | 147,219 / 147,219 |
| DOM elements | 380 | 321 | +15.53% | 380 / 380 | 321 / 321 |
| ScriptDuration, ms | 1,216.43 | 756.78 | +37.79% | 1,226.97 / 1,226.97 | 763.46 / 763.46 |
| Collected JS heap, B | 4,858,812 | 4,755,148 | +2.13% | 4,867,140 / 4,867,140 | 4,766,112 / 4,766,112 |

#### Camera, editor and PNG

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| Synthetic acquisition, ms | 130.6 | 54.8 | +58.04% | 148.7 / 148.7 | 59.6 / 59.6 |
| Start to first frame, ms | 390.1 | 203.3 | +47.89% | 520.1 / 520.1 | 240.4 / 240.4 |
| Decoded width, px | 1,920 | 1,920 | — | 1,920 / 1,920 | 1,920 / 1,920 |
| Decoded height, px | 1,080 | 1,080 | — | 1,080 / 1,080 | 1,080 / 1,080 |
| Video callbacks/s | 16.27 | 20.81 | +27.89% | 16.9 / 16.9 | 24.71 / 24.71 |
| Median interval, ms | 54.7 | 34 | +37.84% | 54.8 / 54.8 | 36.3 / 36.3 |
| p95 interval, ms | 127.4 | 109.3 | +14.21% | 163.8 / 163.8 | 158.4 / 158.4 |
| Dropped video frames | 0 | 0 | 0% | 1 / 1 | 0 / 0 |
| Skipped callback positions | 6 | 2 | +66.67% | 10 / 10 | 6 / 6 |
| Shutter to roll, ms | 1,597.1 | 333.8 | +79.1% | 1,687.1 / 1,687.1 | 372.1 / 372.1 |
| Open editor, ms | 2,250.5 | 952.4 | +57.68% | 2,377.8 / 2,377.8 | 1,176.3 / 1,176.3 |
| Live source tracks in editor | 1 | 0 | +100% | 1 / 1 | 0 / 0 |
| Change template, ms | 183.2 | 83.9 | +54.2% | 295.6 / 295.6 | 279.7 / 279.7 |
| PNG to result preview, ms | 3,072.2 | 1,088.5 | +64.57% | 3,182.5 / 3,182.5 | 1,160.6 / 1,160.6 |
| PNG width, px | 900 | 900 | — | 900 / 900 | 900 / 900 |
| PNG height, px | 780 | 781 | — | 780 / 780 | 781 / 781 |
| Heap after export, B | 7,848,004 | 8,081,568 | −2.98% | 8,271,000 / 8,271,000 | 8,830,772 / 8,830,772 |
| Collected heap after clear, B | 6,401,672 | 6,416,488 | −0.23% | 6,438,192 / 6,438,192 | 6,420,420 / 6,420,420 |

An intermediate main-thread PNG implementation took a median 6,975.3 ms to publish the shot in this workload. Sending composed pixels to an encoding worker brought that to 309.8 ms in the first comparison and 333.8 ms in the final build. Reusing the editor picker mount and avoiding repeated forced geometry reads brought the first switch from an intermediate 289.4 ms to 83.9 ms. The final 20.81 callbacks/s still falls below 30.

## Lighthouse

Lighthouse 13.8.0, simulated mobile defaults, fresh headless Chrome, Vite preview and normal network access for font requests. Three independent runs of each build. The first three rows are scores out of 100. Other rows are milliseconds except CLS.

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| performance | 55 | 59 | — | 66 / 66 | 60 / 60 |
| accessibility | 91 | 100 | — | 91 / 91 | 100 / 100 |
| best-practices | 100 | 100 | — | 100 / 100 | 100 / 100 |
| first-contentful-paint | 1,583.45 | 923.91 | +41.65% | 1,633.19 / 1,633.19 | 1,340 / 1,340 |
| largest-contentful-paint | 4,475.86 | 3,645.39 | +18.55% | 4,559.98 / 4,559.98 | 3,937.64 / 3,937.64 |
| speed-index | 4,578.66 | 3,802.2 | +16.96% | 5,009.92 / 5,009.92 | 3,891.56 / 3,891.56 |
| total-blocking-time | 2,042.42 | 2,737.3 | −34.02% | 2,964 / 2,964 | 3,029.04 / 3,029.04 |
| max-potential-fid | 1,780 | 2,695 | −51.4% | 2,587 / 2,587 | 2,849 / 2,849 |
| cumulative-layout-shift | 0 | 0 | 0% | 0 / 0 | 0 / 0 |
| interactive | 4,829.96 | 4,204.05 | +12.96% | 4,948.84 / 4,948.84 | 4,214.76 / 4,214.76 |
| mainthread-work-breakdown | 5,678.3 | 5,413.73 | +4.66% | 6,572.46 / 6,572.46 | 5,429.49 / 5,429.49 |

Median performance increased four points. Accessibility reached 100 from 91 and best practices remained at 100 for the audited landing page. Simulated LCP is still above the 2.5 s target. TBT was worse in the final run set. Its ranges overlapped between builds (1,588–2,964 ms original, 2,563–3,029 ms optimized). The real-device effect is unresolved.

An intermediate audit set reached median performance 67 with 3,838 ms TBT. A diagnostic trace contained one long renderer task with no comparably long nested JS function. The audit attributed much of the time to Other and layout. Attribution remains uncertain. Do not substitute the shorter Playwright observation window for an audit or a field measurement.

## Build and distribution

Static file lengths use the two Vite production output directories. The picker row compares the full original set with its generated alternatives. The picker loads only relevant templates. This is a capacity comparison across the set, independent of actual first-load bytes.

| Metric | Original | Optimized | Gain |
|---|---:|---:|---:|
| All 13 picker images, B | 20,533,810 | 680,424 | +96.69% |
| All build JS, B | 801,418 | 1,941,570 | −142.27% |
| All build CSS, B | 118,932 | 119,489 | −0.47% |
| Local WASM, B | 0 | 34,474,168 | — |
| Files in assets/ | 139 | 167 | −20.14% |
| All assets/ bytes | 39,868,013 | 76,242,054 | −91.24% |

The timed builds precede one final mobile heading spacing rule. It added 26 uncompressed CSS bytes. The resulting CSS and total assets sizes are 119,515 and 76,242,080 bytes, respectively. The tables retain the measured build values.

The larger deployment includes three WASM variants and their loaders. Only the selected variant is needed per successful vision path. The production worker requested the 11,756,972-byte module variant. Runtime and public model download remain a substantial first-use cost. Both production URLs were tested on localhost.

## Retained resources

tests/lifecycle.mjs ran a 1280×720 synthetic stream with five consecutive cycles, twenty shots per cycle, retakes between shots, six template switches, export, close, return and clear. Before GC is V8 heap at the result preview. After GC is sampled after clearing, waiting 1.1 s, discarding inspector console entries and requesting collection. CDP supplied DOM and listener counts. Wrappers counted active object URLs and source tracks. One run of 100 shots per build, with all checkpoints saved in the data file.

| Metric | Original | Optimized | Gain |
|---|---:|---:|---:|
| Before GC, B (cycle 1) | 9,618,344 | 9,812,336 | −2.02% |
| Before GC, B (cycle 5) | 8,229,000 | 7,626,692 | +7.32% |
| After GC, B (cycle 1) | 6,445,836 | 6,185,120 | +4.04% |
| After GC, B (cycle 5) | 7,830,988 | 7,026,968 | +10.27% |
| DOM nodes (cycle 1) | 1,407 | 763 | +45.77% |
| DOM nodes (cycle 5) | 3,659 | 797 | +78.22% |
| JS listeners (cycle 1) | 703 | 469 | +33.29% |
| JS listeners (cycle 5) | 1,351 | 466 | +65.51% |
| Live blob URLs (cycle 1) | 8 | 0 | +100% |
| Live blob URLs (cycle 5) | 8 | 0 | +100% |
| Bytes behind URLs (cycle 1) | 1,509,222 | 0 | +100% |
| Bytes behind URLs (cycle 5) | 1,509,222 | 0 | +100% |
| Active source tracks (cycle 1) | 1 | 0 | +100% |
| Active source tracks (cycle 5) | 1 | 0 | +100% |

After collection, the optimized heap grew by 841,848 bytes between cycles one and five. The original grew by 1,385,152 bytes. End-of-run savings were 804,020 bytes. Live URLs fell to zero but decoded images, native camera buffers, workers, GPU allocations and the browser process are outside this main-page heap counter. True peak memory and multi-hour stability are unverified.

## Editor and export

A separate Chrome fixture uses the same Vite dependencies for both source trees, 1600×1200 generated images and blocked external requests. Clean covers one canvas render per template across 17 designs. Filtered cases use three renders each and a four-frame GIF in slot zero. Still timings end at the rendered canvas. GIF timings include encoding. The fixture measures the rendering pipeline separately from the whole-app download path.

| Metric | Original | Optimized | Gain | Before p95 / p99 | After p95 / p99 |
|---|---:|---:|---:|---:|---:|
| clean | 254 | 76 | +70.08% | 641 / 641 | 128 / 128 |
| korean-still | 1,035 | 495 | +52.17% | 1,113 / 1,113 | 529 / 529 |
| korean-gif | 4,368 | 1,258 | +71.2% | 4,620 / 4,620 | 1,314 / 1,314 |
| custom-memorie-dark-still | 1,485 | 451 | +69.63% | 1,680 / 1,680 | 518 / 518 |
| custom-memorie-dark-gif | 5,261 | 1,359 | +74.17% | 5,351 / 5,351 | 1,491 / 1,491 |

The clean aggregate favors custom PNG designs. The four original classic layouts took 86, 69, 70 and 75 ms versus 128, 105, 90 and 88 ms. Separate artwork passes cost more for simple ungraded CSS frames. Filtered and template-heavy cases benefited most.

### Preview fidelity

Six styled cases include rotations, non-uniform transforms, contain, a flipped sticker, text, doodling and vignette. Values are mean absolute RGB channel error against a screenshot on a 0–255 scale. The exported image is resized to preview dimensions and only fully opaque exported pixels are counted. These figures measure preview agreement, with lower better. They cannot establish camera sharpness or alpha correctness alone.

| Metric | Original | Optimized | Gain |
|---|---:|---:|---:|
| korean | 2.71 | 2.82 | — |
| scrap | 2.71 | 2.82 | — |
| magazine | 1.31 | 1.57 | — |
| doodle | 2.7 | 2.81 | — |
| custom-memorie-dark | 2.51 | 2.36 | — |
| custom-ribbon | 0.97 | 1.09 | — |

All 37 custom slot centers passed in both versions. Exact 900-pixel widths improved from 1/17 to 17/17. The optimized six-case errors were below the test bound of 10. Five small increases merit monitoring. A separate 2500×1750 semi-transparent PNG retained source dimensions and alpha around 128 after import and reload. A generated camera pattern confirmed source size, orientation markers and mirror behavior. No real-world sharpness, color chart or print measurements were collected.

## Studio graphics

Three independent Chrome launches with real MediaPipe and four participants sharing one generated geometric video. Balanced tier, 960×540 preview, 120 calls spaced by a 33 ms timer, ten 1600×900 Split shots per run. Times below are the median across runs of each within-run statistic. Counts show processed samples. A worker moves inference off the main path, so its end-to-end latency and draw duration overlap. Synchronous JS time excludes GPU completion. The generated shapes did not produce a detected person. This fixture exercises scheduling, model execution and placeholder drawing.

| Metric | Original | Optimized | Gain |
|---|---:|---:|---:|
| Split synchronous JS n | 10 | 10 | — |
| Split synchronous JS p50 | 42.1 | 12.6 | +70.07% |
| Split synchronous JS p95 | 374.6 | 244.7 | +34.68% |
| Split synchronous JS p99 | 374.6 | 244.7 | +34.68% |
| Split result n | 10 | 10 | — |
| Split result p50 | 42.1 | 27.3 | +35.15% |
| Split result p95 | 374.6 | 288 | +23.12% |
| Split result p99 | 374.6 | 288 | +23.12% |
| Inference incl. mask n | 105 | 90 | — |
| Inference incl. mask p50 | 10.8 | 11.1 | −2.78% |
| Inference incl. mask p95 | 16.6 | 17.5 | −5.42% |
| Inference incl. mask p99 | 37 | 256.2 | −592.43% |
| Preview main-thread draw n | 120 | 120 | — |
| Preview main-thread draw p50 | 12.3 | 1.8 | +85.37% |
| Preview main-thread draw p95 | 25.7 | 2.8 | +89.11% |
| Preview main-thread draw p99 | 28.7 | 3.3 | +88.5% |

The optimized median model initialization was 6,282 ms and first inference 256.2 ms. Those startup values were not separately recorded in the baseline. The slow first call dominates p99. A deliberate worker warm-up still left that cost. The real-time draw path improved while inference itself did not get faster. Scheduling also ran fewer inference operations. In a separate untimed check of the bundled Soft Flash image, GPU and CPU returned alpha 255 at a face and shirt sample and 0 at a background corner. This is a basic foreground check. It does not establish temporal stability or hair quality.

## Room control and media

Three loopback trials per size and signaling condition. Unmodified PeerJS and browser RTC run in one Chrome page with generated 15 Hz streams and a local WebSocket signaling harness. The delay applies per signaling delivery only. Join starts when guests enter concurrently and ends when all required streams are active, sampled every 25 ms. RTCDataChannel bytesSent deltas span ten guest movement updates spaced 50 ms apart with an existing 200,000-character background. Inbound streams count getStats reports with decoded frames. Alignment requires converged members, transform, layout and background within four seconds. Departure uses 1.5 s and unclosed connections are sampled after 80 ms.

| Metric | Original | Optimized | Gain |
|---|---:|---:|---:|
| 2 people, 0 ms, join, ms | 63 | 75 | −19.05% |
| 2 people, 0 ms, offers | 2 | 2 | 0% |
| 2 people, 0 ms, control bytes | 2,011,780 | 8,360 | +99.58% |
| 2 people, 0 ms, decoded inbound streams | 2 | 2 | — |
| 2 people, 0 ms, aligned by deadline / 3 | 3 | 3 | — |
| 2 people, 0 ms, departure synced / 3 | 0 | 3 | — |
| 2 people, 0 ms, unclosed connections | 0 | 0 | 0% |
| 3 people, 0 ms, join, ms | 181 | 131 | +27.62% |
| 3 people, 0 ms, offers | 8 | 5 | +37.5% |
| 3 people, 0 ms, control bytes | 4,027,580 | 19,500 | +99.52% |
| 3 people, 0 ms, decoded inbound streams | 6 | 6 | — |
| 3 people, 0 ms, aligned by deadline / 3 | 3 | 3 | — |
| 3 people, 0 ms, departure synced / 3 | 0 | 3 | — |
| 3 people, 0 ms, unclosed connections | 2 | 0 | +100% |
| 4 people, 0 ms, join, ms | 372 | 273 | +26.61% |
| 4 people, 0 ms, offers | 21 | 9 | +57.14% |
| 4 people, 0 ms, control bytes | 6,047,520 | 35,060 | +99.42% |
| 4 people, 0 ms, decoded inbound streams | 12 | 12 | — |
| 4 people, 0 ms, aligned by deadline / 3 | 3 | 3 | — |
| 4 people, 0 ms, departure synced / 3 | 0 | 3 | — |
| 4 people, 0 ms, unclosed connections | 6 | 0 | +100% |
| 2 people, 350 ms, join, ms | 1,130 | 1,496 | −32.39% |
| 2 people, 350 ms, offers | 2 | 2 | 0% |
| 2 people, 350 ms, control bytes | 2,011,780 | 8,360 | +99.58% |
| 2 people, 350 ms, decoded inbound streams | 2 | 2 | — |
| 2 people, 350 ms, aligned by deadline / 3 | 3 | 3 | — |
| 2 people, 350 ms, departure synced / 3 | 0 | 3 | — |
| 2 people, 350 ms, unclosed connections | 0 | 0 | 0% |
| 3 people, 350 ms, join, ms | 2,453 | 1,901 | +22.5% |
| 3 people, 350 ms, offers | 10 | 5 | +50% |
| 3 people, 350 ms, control bytes | 4,027,580 | 19,500 | +99.52% |
| 3 people, 350 ms, decoded inbound streams | 6 | 6 | — |
| 3 people, 350 ms, aligned by deadline / 3 | 3 | 3 | — |
| 3 people, 350 ms, departure synced / 3 | 0 | 3 | — |
| 3 people, 350 ms, unclosed connections | 2 | 0 | +100% |
| 4 people, 350 ms, join, ms | 2,650 | 2,024 | +23.62% |
| 4 people, 350 ms, offers | 27 | 9 | +66.67% |
| 4 people, 350 ms, control bytes | 6,047,520 | 35,060 | +99.42% |
| 4 people, 350 ms, decoded inbound streams | 12 | 12 | — |
| 4 people, 350 ms, aligned by deadline / 3 | 0 | 3 | — |
| 4 people, 350 ms, departure synced / 3 | 0 | 3 | — |
| 4 people, 350 ms, unclosed connections | 5 | 0 | +100% |

The two-person admission handshake costs 12 ms locally and 366 ms with delayed signaling. It gates camera access to the roster. Larger rooms negotiated fewer redundant calls. Across all 18 trials, timely departure convergence rose from 0 to 18. A separate extended run passed control-channel interruption and reconnect, pause, shutter acknowledgements, fifth-person refusal, rejoin and host departure. A prior trial failed to establish a room during a connectivity interruption and the harness now reports failed connections explicitly. Control savings do not apply to the video payload.

## Unverified metrics

No field INP or real-user percentile data, physical permission or sensor startup, motion-to-photon latency, peer-to-peer camera delay, Internet RTP throughput or packet loss, true peak memory, GPU utilization, battery discharge, thermal measurements, sustained phone frame rates or public-scale load results are available. The remaining release checks are in [REMAINING_LIMITATIONS.md](REMAINING_LIMITATIONS.md).
