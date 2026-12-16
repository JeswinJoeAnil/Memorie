# Release limitations and follow-up

## Before broad release

| Priority | Open question | Required evidence |
|---|---|---|
| 1 | Can the app preserve irreplaceable work during OS interruptions? | Exercise storage eviction, app termination, low memory, private browsing and near-quota drafts on real iOS and Android devices. Verify reload or an actionable warning. Confirm deletion and opt-out. |
| 1 | Does camera framing and color hold on real sensors? | Check front/rear, rotation, mirrored text, portrait cameras, low light, autofocus, white balance, skin tones, zoom and rapid shots. Compare source, preview, downloaded files and a print. |
| 1 | Does Studio capture everyone under adverse conditions? | Compare results from two to four independent devices and networks, including a slow sender, asymmetric delay, difficult NAT, reconnect, host exit and a backgrounded guest. Confirm that missing frames are rejected. |
| 2 | Is the cutout accurate and comfortable over time? | Measure temporal jitter, missing hair and shoulders, fast movement, occlusion, dark clothing, high contrast, thermal drift and first mask latency with consented subjects. The geometric benchmark and one static sample cannot settle this. |
| 2 | Does interaction stay responsive on budget devices? | Profile UI latency, long tasks, graphics, thermal behavior and battery over sustained sessions. Collect field INP and real-user startup data only with suitable privacy controls. Include manual screen reader and keyboard reviews. |
| 2 | Can the production environment support the intended traffic? | Verify the selected Pages prefix, CDN caching, WASM MIME, font/model access, CSP, signaling capacity, TURN provisioning and the multi-device release path in a separately authorized staging environment. |

## Known tradeoffs

- A physical camera may honor only some constraints. Stills come from full decoded video frames. This does not access a phone's native multiframe processing, RAW output or maximum sensor resolution. Focus, exposure and color management are browser-dependent. Desktop synthetic first frame and direct capture are slower in the measured native-speed run.
- Full-resolution PNG covers, large original imports and animation buffers increase native and storage pressure. File limits cannot prevent all decoder allocation failures. Temporary filter canvases are capped. Extreme crops can exceed the available detail. Device process memory, GPU allocation and true peak memory are unknown. The collected V8 heap still grew during the five cycles.
- The existing strip bounds remain 900×3500 for stills and 600×2000 for GIFs, preserving aspect ratio. They are maxima, with no guarantee of print DPI. Additional clip frames use bounded JPEG and GIF has palette, timing and transparency limits. Camera preview CSS cannot exactly reproduce every offline pixel effect. Color profiles, text rasterization and some canvas filters vary by browser.
- The persistent draft holds one roll per origin. Concurrent tabs can replace it. Clip covers recover, full motion does not. Autosave cannot guarantee a write after an abrupt OS kill. Original import bytes can contain EXIF, including location. They remain on-device with the draft when enabled. The WebKit binary fallback may temporarily hold another copy during initial persistence. Failed deletion is reported. Opt-out suppresses automatic reload where preferences can be stored.
- Public fonts, the model weights, signaling, STUN and any TURN relay are external dependencies. The WebAssembly runtime is bundled locally. Model startup can take seconds and the first worker round trip still has a long tail. Retry and Split frame remain available. The installed package controls the WASM version. The remote model URL uses the provider's latest alias. Pinning an approved copy with a checksum would improve reproducibility.
- Studio transmits live camera video and any explicitly selected shared background to peers. Room codes are bearer invitations and do not authenticate identities. Full mesh remains bounded to four participants. Video upload and decoding costs increase with participants. Additional admission checks increase two-person setup time. Local tests cannot establish WAN stability or video bandwidth savings. Public TURN credentials embedded at build time would be visible to clients.
- Each client composites its decoded remote frames. A clock estimate and acknowledgements reduce timing errors. They cannot guarantee identical frames, still-camera resolution from peers or all clients saving a shot together. A future high-resolution peer-still protocol would need explicit consent, interoperability, data handling and transfer failure design.
- The static distribution is larger because vision loaders, WASM variants and preview alternatives are included. Startup still has a sizable React and motion bundle and shared CSS. Lighthouse blocking was variable and sometimes severe. Newer and older cached chunks must remain mutually accessible through a release. The local server's no-store policy and the benchmark's five-minute cache are both different from public hosting.

## Release position

The implementation is suitable for controlled device and network validation. Physical-device reliability, public capacity and all international release targets remain unverified. No site, user account or hosting configuration was changed.
