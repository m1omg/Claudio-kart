# Progress log

## Iteration 1 — playable end to end

Built the whole game: renderer + fixed-timestep loop, spline track system,
six circuits, kart physics with drift/mini-turbo, AI drivers, six items,
nitro, particles, HUD, minimap, menus, remappable controls, synthesised audio.
Generated ten 1024² textures with GPT Image 2 and made them tileable.

Verified headlessly (Chrome + SwiftShader) on circuits 0, 1, 3, 5.
**80 draw calls / 62k triangles** in a 6-kart race.

Bugs found and fixed this iteration:
- `mergeGeos` assumed an index buffer; `IcosahedronGeometry` has none.
- Ribbon winding produced downward normals — every surface was lit from below.
  Now auto-detected and flipped in `buildRibbon`.
- Sky dome sat beyond the camera far plane. It's now a small dome pinned to
  the camera with depth testing off.
- Camera roll was written into `euler.z` after `lookAt`, which mixed with pitch
  and tipped the horizon ~30°. Now applied with `rotateZ` in the local frame.
- Particle `gl_PointSize` had no projection term, so near particles covered a
  quarter of the screen. Sizes are world-space radii now.
- `race.order` was read by the HUD before the first physics step.
- Boost-pad chevrons pointed backwards.
- Props were placed at track height, not terrain height, so they floated over
  the hillsides. `World.groundY` is now shared by the mesh and the scatterer.

## Iteration 2 — steering, ride height, layouts

Three reported bugs, all fixed and verified.

**Steering was mirrored.** `Kart.right()` returned `(cos yaw, 0, -sin yaw)`,
but the true right vector is `forward × up` = `(-cos yaw, 0, sin yaw)`. The
kart's idea of "right" was therefore *left*, and it disagreed with
`TrackPath.right`, which used the correct cross product. Fixing the vector
means `+yaw` is now a left turn, so these all needed the matching flip:

- steering input → yaw rate (`+steer` = right)
- front wheel visual angle
- body roll and camera roll
- AI steering, and its apex side — it had been aiming at the *outside* of
  every corner
- road banking, which was tilting the surface away from the corner centre
  instead of toward it

Verified with a headless harness (`?steer=±1`): `+1 → lateralDelta +14.5 m
(RIGHT)`, `-1 → −10.9 m (LEFT)`.

**Karts hovered.** `World.surfaceY` returned the *centreline* height. Road
vertices are placed at `p + right·lateral`, and `right` is tilted by the
banking, so the real surface height off-centre is `p.y + lateral · right.y`.
That term was missing — the error was `lateral · sin(bank)`, up to ~3 m on the
banked ring and a visible few centimetres everywhere else. Karts now also roll
to match the banking rather than staying level with the horizon.

**Circuits were too round.** They were authored in polar (angle, radius), which
can only make blobs. Rewritten as Cartesian waypoints, which gives real
straights (collinear runs), hairpins and chicanes. Added `?check=1`, which
builds every circuit and verifies no two parts of a lap overlap:

```
sunset-bay   len=2167m clearance=162m minRadius=33m ok
alpine-ridge len=2332m clearance=63m  minRadius=23m ok   (hairpin spur)
dune-circuit len=2448m clearance=238m minRadius=89m ok
neon-city    len=1755m clearance=126m minRadius=21m ok
magma-spire  len=1554m clearance=139m minRadius=42m ok
orbital-ring len=2231m clearance=222m minRadius=98m ok
```

Also dropped the shield bubble's opacity — it was hiding your own kart.

## Iteration 3 — Apple theme, F1 layouts, music, harder AI

**The kart really was levitating — my last fix was wrong.** The `?ride`
harness said the gap was 0.000 m, but it was measuring a body-local point
transformed by the same matrix that contained the bug, so it could never see
it. A ground-level side camera showed the gap immediately.

Cause: `bodyPitch`/`bodyRoll` rotated the *entire kart group*, wheels included,
about an origin at contact-patch level. A 0.08 rad squat lifted the front axle
~9 cm. Real bodies lean on their suspension, so the mesh now has a `chassis`
group that carries lean and squat while the wheel hubs stay put, and each hub
gets its own suspension travel from the track frame. Re-measured against the
*rendered* hub positions: mean gap 0.000 m, worst ±2.5 cm on both a flat and a
banked circuit.

A second contributor showed up once the first was fixed: with pitch removed
from the kart group, the chassis stayed level while the road climbed, so on a
gradient the front and rear axles sat at different heights relative to the
surface. The kart now follows the road's gradient (`roadPitch`, from the track
frame's forward vector) as well as its banking. On Mission Control — the
biggest elevation change in the game — that halved the worst-case gap.

Lesson worth keeping: a harness that shares a transform with the thing it
measures proves nothing.

**All six circuits replaced** with layouts modelled on real F1 tracks —
Silverstone, Suzuka (a genuine figure-of-eight flyover), Monaco, Spa,
Hungaroring, Interlagos. Every layout is validated by `tools/checkall.mjs`
against length, clearance, minimum radius, longest straight, corner count/mix
and gradient. Laps are now 3.0–3.6 km with 9–12 corners each, versus the old
1.5–2.4 km blobs.

**Apple art direction**: eight new GPT Image 2 textures (anodised aluminium,
black glass, silicon die, machined hex lattice, polished concrete, solar array,
speaker mesh), new props (server racks with LED bands, heatsink towers, solar
canopies, glass storefronts), and a driver roster named for the silicon and
finishes.

**Generative synthwave soundtrack** (`src/core/music.js`): sectioned song forms
with per-section harmony, a lookahead scheduler, and 3:26 / 3:03 / 1:17 before
anything repeats. `tools/music_check.mjs` proves it.

**Difficulty raised**: four tiers; the old top tier is roughly the new
Standard.

**Fixed: every scenery prop was rendering as a black silhouette** — since
iteration 1. `mergeGeos` never copied the vertex-colour attribute, but the
scenery material sets `vertexColors: true`, so the shader read zero. Trees,
buildings and grandstands in all the earlier screenshots were black cutouts.

Draw calls now 34–70 depending on circuit, 59–63k triangles.

## Iteration 4 — black surfaces, grounding, real difficulty

Three reports, and chasing them down turned up two bugs I had not been told
about — one of them serious.

**Black surfaces: the albedo textures were being double-darkened.** An image
generator produces a picture of a material *as it looks under light*, but an
albedo map has to be its *reflectance*, which the renderer then lights. The
textures were fed in as-is and decoded from sRGB to linear before shading, so
`glass_dark` arrived at **0.003 linear** — pure black — and asphalt at 0.05.
Under a low sun at a grazing angle whole surfaces rendered as a void. Measured
before/after (mean linear albedo):

```
glass_dark  0.0028 -> 0.059     fabric_mesh 0.035 -> 0.099
lava_rock   0.0196 -> 0.068     citytile    0.033 -> 0.099
solar       0.0364 -> 0.059     asphalt     0.050 -> 0.098
```

`tools/make_seamless.py` now rescales each texture in linear space to a
plausible reflectance for its material class. Two further fixes: an
environment map pre-filtered from the sky (so surfaces facing away from the
sun get real ambient instead of nothing), and floodlighting for the night
circuits, which is what a real night race has.

Near-black screen area, worst viewpoint per circuit:

```
Cooling Lattice 45.1% -> 11.2% (the remainder is night sky)
Retina Bay      25.5% ->  0.9%
Silicon Valley  25.0% ->  4.5%
```

**Grounding.** The wheels were provably touching, but the kart still read as
floating for two reasons I had not looked at: its floor pan sat at 0.20 m on
0.42 m wheels — proportionally about twice a real kart's ride height — and it
had no cast shadow at all, because the low quality tier disabled shadows
entirely. The chassis now sits low with sidepods and a floor tray that close
the gap to the road; the low tier keeps shadows on but lets *only karts* cast
into a 512 map; and the contact-shadow blob was rewritten to darken by
multiply, with tyre patches, spilling wider than the bodywork — from the chase
camera a kart hides the shadow directly beneath it, so a shadow confined to
the footprint is invisible in the one view that matters.

**Difficulty — and two bugs behind it.**

1. *The AI was crawling.* Its corner-speed formula read
   `Math.sqrt(Math.min(1.0, 15.5 * cfg.brake) / curvature)`. That stray
   `Math.min` clamped the cornering limit to **1 m/s² instead of ~15**, so the
   whole field drove at about 30 km/h. Fixing it took the AI to ~105 km/h
   average — a 3.5x change, and by far the biggest reason the game was easy.

2. *Laps were never counted.* Crossing the line puts the lap fraction below
   0.25, so the checkpoint index becomes 0 — which is exactly
   `(3 + 1) % 4`, the next checkpoint after the last one. The checkpoint
   advanced *first* and reset itself to 0 an instant before the lap test read
   it, so `checkpoint === 3` could never be true. **No lap was ever counted:
   races could not end, and no lap time was ever recorded.** Reordered so the
   crossing is tested against the checkpoint state on the way in.

3. *Corners cost nothing.* With laps finally measurable it was obvious the AI
   was at full throttle 95-97% of the lap and never braked, on every circuit —
   steering was limited only by a fixed yaw rate, which at 40 m/s permits
   ~70 m/s² of lateral acceleration. Yaw is now grip-limited (`aLat / v`,
   17 m/s² gripping and 21.5 drifting), so fast corners need a lift and tight
   ones need the brakes. Drifting raises the ceiling, which is what makes it
   worth doing.

Difficulty ladder, best lap on Cupertino Ring (3047 m), after all three:

```
Casual  ~113 s    Standard ~104 s    Expert ~99 s    Championship ~98 s
```

**Also fixed: terrain sheeting across the track.** The scenery skirt extended a
fixed 195 m from the centreline, but these circuits pass within 31 m of
themselves (Silicon Valley) — so one leg's terrain rendered as a wall of
lattice flying over another leg's road. The skirt now measures the circuit's
own clearance at build time and stops short of the halfway line.

Draw calls 68-125 depending on circuit, 63-71k triangles.

Published to <https://m1omg.github.io/Claudio-kart/> and verified by running
the live build headlessly, not just by checking that it returns 200.

## Next up (rough priority)

1. **Feel**: the grip limit is a real handling change and needs a human to
   judge. If Standard is still too easy, `SKILL[1].pace` and `.brake` in
   `src/game/ai.js` are the two dials. Add slipstreaming.
2. **Modes**: Grand Prix still behaves like Single Race — needs a season points
   table across circuits. Time Trial needs a ghost.
3. **Look**: kart bodies could use a livery/decal pass. Start-line gantry and
   pit buildings would sell the F1 framing.
4. **Perf**: verify on real hardware. Item boxes are still individual meshes
   and could be instanced.
