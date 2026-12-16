# Browser and device compatibility

All executed checks below ran on Windows 10.0.26300 on an AMD Ryzen 7 6800H. Browser automation used disposable profiles. “Verified” applies only to the listed actions. A generated camera cannot validate hardware permissions, autoexposure, camera orientation or drivers.

| Environment | Evidence level | Covered behavior | Limits |
|---|---|---|---|
| Chrome 158.0.8127.108 | Verified desktop engine, simulated media | Solo camera and bursts, imports, interruption, GIF, still output, reload, opt-out, responsive layout, Studio fallback, real local RTC calls, production vision worker | No physical camera, mobile OS or Internet room |
| Edge 159.0.4402.55 | Verified desktop engine, simulated media | Booth, animation, editing, downloads, storage, responsive controls and Studio failure recovery | Group and vision timing harnesses use Chrome |
| Playwright Firefox 162.0 | Verified desktop test build, simulated media | Camera framing, recovery, burst, animation, import, downloads, saved roll, clear/cancel, modal focus and layout | No public signaling or model-performance result |
| Playwright WebKit 27.2 on Windows | Verified subset | Import, no-camera handling, editor failure and retry, JPG, alpha, opt-out and reload, focus, layout | This port lacks canvas.captureStream. Three capture flows were skipped. Its native IndexedDB Blob failure is handled by a binary fallback. It is not iOS Safari. |
| 390×844 touch, DPR 2, Chrome | Simulated phone | Cold and cached startup, generated 1080p stream, camera to editor, template change, PNG and clear, native speed and 4× CPU slowdown | Desktop scheduler and GPU. No phone-specific memory cap, heat or radio. |
| 320, 360, 375, 390, 412, 430, 768, 1024, 1280, 1440, 1920, 2560 px | Simulated layout | Selected booth control widths and horizontal clipping at heights of 1.65× and 0.62× width in all four engines | No guarantee for soft keyboards, safe areas, zoom or every editor tool |
| Chrome on Android, Samsung Internet, Android tablets | Expected where APIs are available | Standard media, canvas and worker paths with capability checks | Unverified. Test Android Go, midrange and flagship hardware separately. |
| Safari on recent iPhone, iPad and Mac | Expected with limitations | Inline muted video, file fallback, mobile result preview and storage fallback | Unverified. Verify camera switching, gestures, memory reclamation, canvas filters and download behavior. |
| Older browsers and in-app webviews | Partial or unknown | Import can work when media is blocked. Frame polling and local processing cover selected missing APIs. | Module loading, image decoding, WebRTC, WASM and canvas APIs set the practical floor. No legacy-browser guarantee. |

## Operational requirements

- Camera access requires a permitted secure context or local development origin. File input remains available after denial. A browser may still reject a valid AVIF or a large image.
- Studio needs WebRTC, working signaling and a route between peers. Restricted NAT environments can require TURN. Avoid embedding durable private credentials in a public client bundle.
- Shared set needs access to the public model and working WASM. Missing worker or GPU support can use slower local processing. The host can switch to Split frame after a model failure.
- The Pages prefix is compiled into routes and asset URLs. Both /Memorie/ and /PHOTOBOOTH/ were built and exercised locally. Neither public deployment was altered.
- Browser storage may be ephemeral, quota-limited or disabled. Download irreplaceable work before leaving. The local draft recovers stills and edits, including clip covers. It cannot recreate an entire animated recording.
