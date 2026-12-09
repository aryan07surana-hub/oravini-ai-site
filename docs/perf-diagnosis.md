# ai.oravini.com performance diagnosis

Scope: `aryan07surana-hub/oravini-ai-site`, branch `main` (Render static site `oravini-ai-site`, autoDeploy on commit, publish path `.`). The site is one `index.html` (215 KB raw, ~53 KB gzip) plus GSAP, ScrollTrigger and Lenis loaded from CDNs.

> **Honesty note.** The sandbox could not reach `ai.oravini.com`, `oravini-ai-site.onrender.com`, cdnjs or unpkg (proxy returned 403), so **no live TTFB/cache-header numbers exist**. All numbers below are from a local headless Chromium run (see "Method"). The page was served locally with the same pinned library versions fetched from the npm registry. The sandbox has no GPU, so absolute frame times are pessimistic. Use the before/after ratios, not the absolute milliseconds. The attribution experiments (section 2) were run on the unmodified `main` file before any edit.

## Ranked fixes

| # | Fix | Improves (measured) | Could break | In this PR |
|---|-----|---------------------|-------------|------------|
| 1 | Adaptive "lite" quality: when median frame time stays above 34 ms, drop backdrop-filter, blend/grain layers and the blob breathe animation (`?quality=lite` / `?quality=full` override) | Scroll frames 123 ms to 37 ms avg (1x CPU), 121 to 46 ms (4x); frames over 33 ms: 93% to 34%; main-thread long tasks while scrolling 152 to 27 (4x) | Slow devices see flatter glass (opaque cards instead of blur) and no film grain. A fast device that has a bad first seconds could be switched to lite (one-way, never reverts). Full mode verified pixel-identical to `main` | Yes |
| 2 | One ScrollTrigger refresh at load instead of five (3 explicit + 2 automatic) | DCL 780 to 437 ms, TBT 603 to 173 ms (1x); TBT 3253 to 1633 ms (4x); layouts 511 to 328, style recalcs 1320 to 1026 | A late layout change after the single settle point (not font/load) would leave pin positions stale until the next resize. Safety timer settles after 4 s even if fonts hang | Yes |
| 3 | Font CSS non-blocking (`media=print` swap) + preconnect/preload for cdnjs/unpkg libraries | Removes one render-blocking stylesheet and a chain of 2 cross-origin round trips from first paint; starts the 3 library downloads in the head. **Not measurable in the sandbox** (fonts/CDN blocked) | Brief fallback-font flash on slow networks (already `display=swap`); no-JS users get the `<noscript>` stylesheet | Yes |
| 4 | Skip per-frame style writes once the travelling light has settled | Removes 3 inline-style writes per frame while idle. Not separable in the sandbox (noise ~5 ms) | None found; settle check includes transform and opacity | Yes |
| 5 | Move to a build step: split the 91 KB inline CSS and 72 KB inline JS into hashed, immutably cached files; minify | Repeat visits would not re-download or re-parse 163 KB of inline code on every HTML revalidation | Needs a build pipeline and a render.yaml/headers change. Larger refactor | No: recommendation |
| 6 | Reduce backdrop-filter count (64 elements) and full-viewport blob layers by design (smaller blur radius, fewer glass surfaces, pre-rendered background image) | Biggest real fix for GPU-bound devices: removing the 4 blobs alone took idle frames 83 to 30 ms | Changes the visual design; needs owner/design sign-off | No: needs owner decision |
| 7 | Cache-Control for static assets / CDN headers | Fewer revalidations | Render settings change (`headers`), which was out of scope | No: owner/infra |

## Method

- Chromium (Playwright 1.63, headless, software rendering), viewport 1440x900, page served from a local Node server with gzip, `cache-control: public, max-age=0, must-revalidate`.
- gsap 3.12.5, ScrollTrigger 3.12.5, lenis 1.1.13 served from local copies via request interception (same files the CDN URLs point to). Google Fonts blocked in both runs so both fall back identically.
- Load: Navigation Timing, PerformanceObserver (`longtask`, paint, LCP), CDP `Performance.getMetrics` (script/layout/style/task time, layout and style-recalc counts).
- Idle: rAF deltas for 3 s on the hero after settle. Scroll: 60 wheel events across the whole 21,955 px page, 100 ms apart, rAF deltas for the whole scroll.
- CPU throttle via CDP `Emulation.setCPUThrottlingRate` 1x and 4x. One run per cell (not averaged); noise is about plus or minus 10%.
- Harness: `tests/perf.check.mjs` covers the behaviour checks. The timing harness is not committed (it needs the local library copies).

## 1. Findings (unmodified `main`)

**Payload.** `index.html` 214,967 B (gzip 53,524 B): 90,976 B inline CSS, 52,049 B + 19,773 B inline JS, 101 inline SVGs, 15 radial gradients, ~1,640 DOM nodes at runtime. No images, video or web fonts in the repo. Only external requests: Google Fonts CSS (render-blocking `<link rel=stylesheet>`), gsap, ScrollTrigger (cdnjs), lenis (unpkg). 72 KB of libraries (28 + 18 + 4 KB gzip).

**Load (1x / 4x CPU).** DOMContentLoaded 780 / 2786 ms, load 898 / 3581 ms, total blocking time 603 / 3253 ms. `ScrollTrigger.refresh` fired **5 times** at load (at 508, 573, 667, 733, 798 ms), about 65 ms each. Cause: three explicit calls (`fonts.ready`, `load`, immediate) plus ScrollTrigger's own `DOMContentLoaded` and `load` auto-refresh.

**Runtime frame time (1x CPU, no scrolling, hero only): 90 ms avg, 88% of frames over 33 ms; while scrolling the page 123 ms avg, p95 233 ms.** Main-thread task time is small (3 s of tasks over the whole scroll), so the cost is **paint/composite fill, not JavaScript**.

**Attribution** (idle frame avg, effect switched off one at a time via injected CSS; baseline 83 ms):

| Switched off | Idle frame avg |
|---|---|
| 4 background blobs (110vmax radial gradients, JS-driven + breathe) | **30 ms** |
| Whole `.bg` layer | 28 ms |
| All `backdrop-filter` (64 elements, blur 16 to 26 px) | 58 ms |
| `mix-blend-mode` (flutes overlay, grain soft-light) | 55 ms |
| Grain only | 71 ms |
| Flutes only | 74 ms |
| `will-change` on 116 split-text spans, flutes blur, `contain`, half-res blobs, opacity-on-child | no measurable change |

So the lag comes from stacking: four screen-sized animated gradient layers, two full-viewport blend layers over them, and 64 backdrop-blurs re-sampling the moving light behind them, all repainted every frame because the light glides continuously (plus 4 never-ending CSS `breathe` animations). Software rendering exaggerates this; a discrete GPU will cope, an integrated GPU, older laptop or phone will not. That matches "laggy for the product owner" but **I could not observe the owner's device**.

**Other observations (not changed).**
- Scroll is smoothed by Lenis on the GSAP ticker with `lagSmoothing(0)`; 40+ ScrollTriggers, 4 pinned scenes, many `scrub` timelines. This is the design; the cost is per frame, not a leak. Heap stayed at about 3.5 MB.
- `setInterval` 3.6 s activity feed: negligible, and skips when the tab is hidden.
- Canvas scene 0 draws every frame only while on screen (`s0Vis`); packets and agent dots likewise only when their section is visible. These are already gated correctly.
- No images, video or fonts self-hosted, so there is nothing to compress or lazy-load in the repo.

## 2. Render (read-only, nothing changed)

From `get_service`: static site, branch `main`, `autoDeploy: yes` (commit), `publishPath: .`, `buildCommand` empty, previews off. Static sites do not sleep or spin down, and there is no instance size to change; they are served from Render's CDN (Cloudflare), which compresses text responses. The repo has no `render.yaml`, so response headers are Render defaults. **Not verified live:** `Cache-Control` for `index.html` and compression (the sandbox could not reach the host). Note `publish path .` also publishes anything added to the repo root (this doc and `tests/` will be reachable at their URLs).

Separate and **not** this site: `oravini.com` is the `Oravini` Node web service (free plan, 1 instance, no health check path, `main`). Free web services spin down when idle, which causes slow first loads on that service. Measured from the sandbox: `oravini.com` TTFB 0.29 to 0.52 s warm, 128 KB HTML. That is outside this task.

## 3. Recommendations that need the owner's decision

- If the lag is only on certain machines: test with `?quality=lite` and `?quality=full` appended to the URL to confirm; if lite is smooth, the cause is GPU fill and a design simplification (item 6) is the permanent fix.
- Add `Cache-Control` headers in Render (Static Site, Headers) for hashed assets once item 5 exists. This is a Render setting, so left for the owner.
- Consider self-hosting gsap/ScrollTrigger/lenis after a build step exists, to remove two third-party hosts from the critical path (unpkg has had outages). Not done: without a build/headers change it would lose the CDNs' year-long cache.
- Real-user numbers: run Lighthouse or WebPageTest against `https://ai.oravini.com` from a network that can reach it; the sandbox could not.
