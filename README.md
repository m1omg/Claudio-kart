# Nitro Rally

A browser kart racer built on three.js — six themed circuits, weapons, drift
mini-turbos, a separate nitro meter, remappable controls, and a frame-rate
independent simulation.

## Play

**<https://m1omg.github.io/Claudio-kart/>**

Or run it locally. The game uses ES modules and `fetch`-loaded textures, so it
needs a web server — opening `index.html` from the filesystem will not work:

```bash
git clone https://github.com/m1omg/Claudio-kart
cd Claudio-kart
python3 -m http.server 8177
# then open http://127.0.0.1:8177/index.html
```

No build step and no dependencies: three.js is vendored in `vendor/`.

## Controls (all remappable in Controls)

| Action | Default |
| --- | --- |
| Accelerate / brake | `↑` `↓` or `W` `S` |
| Steer | `←` `→` or `A` `D` |
| Drift (hold while turning) | `Shift` |
| Use item | `Ctrl` / `E` |
| Nitro | `Space` |
| Look behind | `B` |
| Respawn | `R` |
| Change camera | `C` |
| Pause | `Esc` |

Gamepads work automatically (standard mapping, analog steering and triggers).

## Driving

- **Drift** — hold drift while steering. The longer you hold, the higher the
  charge (blue → orange → purple); release for a mini-turbo. This is the main
  way to gain time, exactly like the games it's modelled on.
- **Nitro** is a separate meter from items. Fill it by collecting the blue
  canisters and clipping boost pads, then hold `Space` to burn it.
- **Items** come from the floating boxes and are weighted by position — the
  leader mostly gets defensive kit, the back of the field gets the big guns.
  Turbo, Seeker (homing), Mine, Shield, Bolts (×3) and Shockwave.
- Running wide onto the run-off costs grip and top speed; the barrier costs
  more. Kerbs are almost free.

## Circuits

Six circuits modelled on real Formula 1 layouts, dressed in an
Apple-hardware-inspired art direction.

| Track | Modelled on | Character | Length | Difficulty |
| --- | --- | --- | --- | --- |
| Cupertino Ring | Silverstone | Long straight, high-speed esses | 3.0 km | ★☆☆☆ |
| Titan Ridge | Interlagos | Mountain, 54 m of elevation | 3.1 km | ★★☆☆ |
| Silicon Valley | Suzuka | Figure-of-eight with a real flyover | 3.6 km | ★★★☆ |
| Mission Control | Spa | Eau Rouge analogue, 46 m elevation | 3.2 km | ★★★☆ |
| Retina Bay | Monaco | Street circuit, 20 m hairpin | 3.4 km | ★★★★ |
| Cooling Lattice | Hungaroring | Relentless, two hairpins, banked final | 3.0 km | ★★★★ |

Layouts live in `tools/candidates.mjs` and are checked by
`node tools/checkall.mjs`, which verifies lap length, self-overlap clearance,
minimum corner radius, longest straight, corner count and mix, and gradient.

## Difficulty

Four tiers — Casual, Standard, Expert, Championship. The AI drives through the
same physics you do; the tiers change how far ahead it looks, how much lateral
grip it is willing to use in a corner, how precisely it holds the racing line,
how often it drifts and burns nitro, and a top-speed factor (0.88x to 1.12x).
Rubber-banding is capped at ±7% and works in both directions.

Best lap on Cupertino Ring (3047 m), measured with `?laps=`:

| Casual | Standard | Expert | Championship |
| --- | --- | --- | --- |
| ~113 s | ~104 s | ~99 s | ~98 s |

Cornering is grip-limited: yaw rate is capped at `aLat / v` (17 m/s² on the
throttle, 21.5 while drifting), so fast corners need a lift and tight ones need
the brakes. Drifting raises the limit, which is what makes it worth the risk.

## Soundtrack

Generative synthwave, synthesised live — no audio files. Each track is a song
form of named sections (intro / A / B / break / A' / C / outro) with its own
chord progression, drum pattern and instrumentation, so the music keeps moving
instead of looping a four-bar phrase:

| Track | Tempo | Before anything repeats |
| --- | --- | --- |
| Race | 112 BPM | 3 min 26 s |
| Menu | 84 BPM | 3 min 03 s |
| Results | 100 BPM | 1 min 17 s |

`node tools/music_check.mjs` stubs the Web Audio API, captures every scheduled
note, and asserts each track exceeds 60 s and that consecutive 10-second
windows never repeat. Race intensity opens the arpeggio filter, adds an
octave-up lead and switches to a busier drum pattern — without changing tempo
or key.

## Performance

The target is a solid 30 fps on a 2017 MacBook Air (Intel HD 6000). A full race
is **68-125 draw calls and 63-71k triangles** depending on the circuit.

- **Quality tiers** (`Settings → Graphics quality`) — `auto` sniffs the GPU
  string and core count; known-weak integrated parts land on `low`, which drops
  bloom, halves scenery density, renders at 0.72x scale, and restricts shadow
  casting to the karts alone. Shadows are never fully disabled: a vehicle with
  no shadow reads as hovering however exactly its wheels touch.
- **Adaptive resolution** — the renderer measures the median frame time over a
  45-frame window and walks the internal render scale between 0.5× and the tier
  cap to hold the target frame rate. Nothing else in the frame changes, so the
  handling never shifts underneath you.
- **Batching** — an entire circuit's road, kerbs, run-off, terrain and barriers
  are six merged ribbon meshes; every forest, rock field and city block is one
  `InstancedMesh`; all particles share one pooled `Points` cloud.

## Frame-rate independence

The simulation runs at a **fixed 120 Hz** with an accumulator; rendering
interpolates between the last two physics states, and all smoothing (camera,
steering, body roll) uses `1 - exp(-k·dt)` rather than a fixed lerp factor.
Handling is identical at 30, 60, 120 and 144 Hz. A frame longer than 250 ms is
clamped, and a backlog of more than six steps is dropped rather than
simulated, so an alt-tab can't fling anyone through a wall.

## Assets

Eighteen textures were generated with GPT Image 2 (via the Codex `imagegen`
skill) — ten natural surfaces plus an Apple-hardware set: brushed and
bead-blasted anodised aluminium, black glass, a silicon die, a machined
hex lattice, polished concrete, a solar array and speaker mesh. They were
post-processed by `tools/make_seamless.py`, which cross-fades the wrapping
bands so they tile without a visible seam, flattens the low-frequency lighting
so large tiled surfaces don't blotch, and — importantly — rescales each one in
linear space to a plausible **reflectance** for its material. A generated image
shows a material as it *looks under light*; an albedo map must be what the
renderer then lights. Skipping that step left several textures below 0.04
linear, i.e. rendering as pure black. Normal and roughness maps are
derived from the albedo at load time. The 1024² originals live in
`assets/_source/`; the game ships the compressed JPEGs (4.9 MB total).

Everything else — karts, trees, buildings, sky, audio — is generated
procedurally at runtime.

## Layout

```
index.html            markup + HUD
src/core/             input (rebinding), settings/quality tiers, assets, audio
src/world/            spline path, ribbon geometry, circuits, scenery, sky
src/game/             kart physics, AI, items, particles, race state
src/ui/               HUD, menus, styles
tools/                texture post-processing, headless capture
vendor/               three.js r169 + postprocessing addons
```

## Dev helpers

```bash
tools/shoot.sh out.png "demo=3&skip=1&warp=40"   # headless screenshot
```

URL parameters (results land in the document title, so `--dump-dom` can read
them):

| Param | Effect |
| --- | --- |
| `demo=<0-5>` | all-AI attract race on that circuit |
| `skip=1` | skip the countdown |
| `warp=<s>` | fast-forward the simulation deterministically |
| `diag=1` | report draw calls / triangles / tier |
| `check=1` | validate every circuit for self-overlap, length and min radius |
| `steer=<-1..1>` | hold a fixed steering input from the grid and report which way the kart went |
| `at=<0..1>` | park the kart at a lap fraction and freeze, for systematic screenshots |
| `laps=<s>` | simulate a race headlessly and report lap times and AI behaviour |
| `diff=<0-3>` | difficulty for the demo/pace harness |
| `ride=1` | raycast each rendered wheel onto the road and report the contact gap |
| `side=<s>` | park a ground-level camera beside the kart (visual ride-height check) |

```bash
./tools/setup.sh              # one-off: local "three" shim for the Node tools
node tools/checkall.mjs       # validate every circuit layout
node tools/music_check.mjs    # verify the soundtrack's length and variety
python3 tools/make_seamless.py  # re-derive shipped textures from assets/_source
tools/scan_dark.sh 4 8        # sweep a circuit for near-black viewpoints
```
