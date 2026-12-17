# MEMORIE+ architecture

## Entry points and dependencies

| Area | Modules and libraries | Responsibilities |
|---|---|---|
| Static host | index.html, vite.config.js, server.mjs, public/, Pages workflow | HTML metadata, scoped URLs, CSP, hashed chunks, production asset MIME types. Sharp runs at build time for preview images. |
| Shell | main.jsx, App.jsx, SiteChrome, Header, Hero, Footer, AmbientLayers | React 19 owns route, edit and roll state. Framer Motion handles transitions and reduced motion. Lucide supplies icons. The browser history supports capture, editor and Studio invites. |
| Booth | useBoothCamera, CameraBooth, CameraOverlay, capture, captureGuards | Live camera, permission and device recovery, file picker, strip length, timer, flash, mirror, burst, retake, clear, GIF and boomerang. |
| Looks | constants/assets, CameraEditor, TemplateRail, GradedPhoto, gradePhoto, pixelGrade | Clean plus eight presets, individual adjustments, sample images, four CSS frames and thirteen PNG templates. |
| Editing | EditorTools, PhotoResult, TemplateSlot, DraggablePhoto, StripEditor, DraggableDeco, DecoHandles, DoodleCanvas, AnimatedSlot | Per-photo crop, fit, transforms, accent, backdrop, stickers, text, drawing, clip previews and shuffle/undo. |
| Storage and export | photoSources, draftStorage, MemoryLab, exportCanvas, gifExport | Blob ownership, IndexedDB, still and animation composition. modern-screenshot captures styled artwork. gifenc writes indexed frames. |
| Studio | StudioMode, StudioEntry, StudioLobby, StudioRoom, useStudioRoom, src/studio | Invite code/link, PeerJS video and control, layouts, custom backgrounds, pause, ready state, movement, group countdown and capture. MediaPipe handles on-device cutouts. |
| Secondary actions | audio controls, FeedbackOverlay, Footer | Optional music, shutter sound, explicit feedback submission and local newsletter demo. The invitation flow uses codes and links. No active QR generator was found. |

The initial document mounts the booth. Camera access needs user action. Feature boundaries load the editor and Studio on demand and keep retry/back actions available after chunk failures. The editor import starts during the exit transition. Picker controls remain reachable while IntersectionObserver delays their images. A smaller responsive sample is available for the initial fallback. Thumbnails use generated WebP files. The actual templates always use their PNGs. The build retains every original asset.

## Ownership of images

1. A booth request negotiates supported ideal settings of 1920×1080 at 30 fps, video only. Exact device selection is used when available. Only constraint-related errors trigger a simpler retry. Generation numbers invalidate late streams. A 20-second start timeout and a separate playback timeout expose recovery paths.
2. A playing video with dimensions is the readiness signal. The video uses contain framing. A direct shutter can draw the displayed frame immediately. A repeated frame, timer, burst or animated clip waits for a decoded frame with a bounded fallback. A session number cancels delayed work on stop, interruption or exit. New clips publish only after encoding succeeds.
3. The capture canvas takes its dimensions from the decoded stream. The mirror transform is written once per draw. A still or clip cover is PNG. Additional frames use JPEG at 0.94 with a 1600-pixel long edge. Sixteen unique frames can play forward or as a 30-frame loop by referencing the reverse sequence. This is a video-frame capture, with focus, exposure, orientation and white balance controlled by the browser and device.
4. Valid JPEG, PNG, WebP and AVIF imports keep their bytes and transparency. Limits are 24 MiB and 64 million pixels. File names are excluded. Object URLs point to owned blobs. The active set includes still and animated frames. Removing a slot revokes only URLs with no remaining reference. Stock pictures are restricted to marketing and picker views.
5. A single IndexedDB draft stores a manifest and keyed photo blobs. If the browser rejects native Blob storage, the failed transaction rolls back and a second transaction stores exact bytes and MIME type. Opt-out also prevents restore when a previous deletion failed. Saves and clears are serialized. A transaction replaces the manifest and removes orphaned photos. Restored legacy data URLs remain readable. A debounce coalesces edits, with a best-effort flush on hide. The draft stores stills and clip covers only. The opt-out clears the device draft on confirmation. Storage failures are surfaced and unsaved work can trigger navigation warnings.
6. Hiding the solo booth or going to the editor stops solo camera tracks. Restoration can reacquire an interrupted active camera. Returning from editing allows an explicit restart. Studio takes ownership of a video-only clone when available. Closing or losing the room releases its media. The booth does not keep a second live track while the group controls the camera.

## Rendering and export

Preview consumers share a pending grade per source, size and filter. The final subscriber cancels work and releases the preview URL. Pixel processing transfers buffers to a worker with a local fallback. Preview updates can be superseded. The final source remains independent of this cache.

The strip renderer measures unscaled CSS geometry, object fit, transforms, clipping and stacking. It paints the source with high-quality interpolation and preserves alpha through intermediate grading. Filter scratch surfaces are bounded to 4096 pixels on the long side and 12 MP. The renderer composites background, photo runs, trim, vignette and overlays in paint order. Overlapping slots can have separate trim. It omits selection handles. The export rejects missing photos and changes to layout or template during composition.

Stills target 900 pixels wide with a 3500-pixel height cap. JPEG flattens against white. PNG can retain transparency wherever the design permits it. GIF targets 600 pixels wide with a 2000-pixel height cap. It reuses static photo runs and artwork, renders each animated layer at its own index, then quantizes one frame at a time. A worker handles palette generation when available. Delays approximate 12 fps in GIF centiseconds. A dedicated encoder transfers a composed bitmap to an OffscreenCanvas and can fall back to the original canvas if workers are blocked or stalled. It shuts down after eight idle seconds. The export owner releases buffers and outstanding work on cancellation. Mobile result previews hold a temporary URL for saving.

## Room and vision pipelines

The host owns the room revision. Guests connect to the host's reliable channel before admission. Each accepted pair establishes one bidirectional video call. The roster, participant IDs and protocol validation govern which updates can change the scene. The synchronous room reference avoids losing concurrent changes in a React render batch. Snapshots and subsequent patches separate large custom backgrounds from movement. Timers, reconnects, data-channel backpressure and disposal belong to the media manager.

Decoded-frame callbacks from all videos converge on one animation-frame draw. Older engines poll for changed frames. Hidden documents suspend scheduling. Paused and departed participants drop their cutout buffers. A rolling render cost and frame rate change preview tier after four overloaded or twelve recovered sample windows. Recovery stops at the preferred tier.

| Preview profile | Composite | Model input | Nominal per-person ceiling |
|---|---|---|---|
| Performance | 854×480 | 144 square | 6/s |
| Balanced | 960×540 | 160 square | 8/s |
| High | 1280×720 | 192 square | 12/s |

The interval increases with participant count. Shared set starts one vision worker when supported, with GPU and CPU delegates, a local WASM loader and a separately fetched public selfie model. A main-thread CPU fallback covers unavailable workers. Only one preview inference runs at a time. Letterboxing fits the whole source. Mask coordinates exclude padding. Temporal blending and confidence thresholds stabilize preview masks. Split frame bypasses cutouts. Switching to Split clears per-camera processing state and can keep the model for reuse until room exit.

The host distributes scheduled capture times. Guests estimate clock offset and reject stale commands. Capture checks the roster, playback and deadlines. Each client freezes its own decoded sources, recomputes independent 256-square still masks for Shared set and composites a separate 1920×1080 JPEG at 0.94. The host waits for capture acknowledgements with a bounded release (5 s host, 5.5 s guest). Group stills enter the editor using contain and reset transforms. Remote quality depends on decoded WebRTC video. No original camera still crosses the control channel.

After a successful group take, StudioMode retains the room and the host resets capture to idle. Each client pauses its outgoing video, clears its ready flag and unmounts the renderer while using the editor or solo booth. The Shared set model stays warm for up to a minute in the editor without processing frames. Return to Studio resumes the same track and room without a fresh join. A paused member blocks the next shutter. A completed take replaces the current strip. Leaving, closing the page or losing the host releases Studio resources. Membership is never stored in the draft.

## Data leaving the device

Solo photos and edits stay in browser memory and optionally IndexedDB. The site requests fonts and, for cutouts, model weights. Studio shares video with peers, sends room information and can share a selected custom background. Signaling uses PeerJS and ICE uses STUN plus any configured TURN service. The feedback form is separate from the photo pipeline. The demo newsletter records addresses locally. There is no new analytics or photo-upload service.
