# Flyover and lens

The flyover camera (styles, smoothing, pacing) and the « Objectif » lens effects.

## Flyover

- **Playback** (`store.playback { playing, progress, timeS, speed }`): `progress` ∈ [0, 1] along the **first** track, at constant ground
  speed; duration `settings.flyoverDurationS` at ×1 (60 s by default) whatever the length. `timeS` = film
  time (s at ×1, pacing included) when playback or the export sets it, `null` after a move from outside (slider,
  climbs, landmarks: it is then derived from the progress through the pacing). Reaching 1 without a film time pauses, restarting
  from the end rewinds; `requestFit` pauses, removing a track resets to 0.
- **`FlyoverRig`** (in `TerrainLayer`): advances `progress` in `useFrame`, places the marker (unlit white sphere,
  `depthTest: false`, a real size: see "Size on a small view") and drives the camera during playback or when `progress` changes while paused
  (scrub); otherwise the orbit stays free around the marker.
- **Camera** (`src/flyover/camera.ts`, `computeCameraView`): pure function of (progress, film time, settings,
  terrain sampler), with no state from one frame to the next, so the video export can render any frame in isolation.
  Orbit and cinematic (`movesWithTime`) follow the film time (`timeS`, or progress × duration when missing) and therefore keep
  turning during pacing pauses; the other styles depend only on progress. Heading = chord
  [d − w, d + w] (2w = « Lissage des virages » `turnSmoothingM` in metres; 0 = « Auto »: w = 2% of the track,
  150 m–1.5 km, × the `smoothing` multiplier of the presets and older projects), automatic distance 4% of the track (600 m–4 km, × distance).
  **Scaled with the film's ground speed** v = track length / flyover duration (2 km per film second for 540 km in
  4 min 30 s, 280 m for the sample): the heading is that chord averaged along the track over ± 1.5 × « Lissage de la
  caméra » × v (`smoothHeadingAt`; none at 0 s): chord directions tabulated once per path and step, unwrapped along it
  (each against the last chord at least w / 2 long) and weighted by the chord length, so a loop, an out-and-back or a
  GPS star at a rest turns the camera through instead of flipping it (the bare chord swung by up to 180° in a frame
  there: 3,000 °/s); 'sway' measures its turn as the averaged direction w ahead minus w behind. The aim point and the
  camera's point of the track are the track averaged over at least 0.5 s × v (`POSITION_SMOOTHING_S`): the corners of a
  sparse recording (a point every 60 m–2 km) are rounded off instead of jolting the view at each one. With « Lissage de
  la caméra » the camera stands on the track smoothed over a deviation σ = 0.2 × « Lissage de la caméra » × v
  (`cameraLine`: exact mean of the polyline over ± σ through running integrals, then two moving averages, ends continued
  by point symmetry, Catmull-Rom read-back; built once per path, frame and σ, at most 4 windows per path) and the aim on
  one half as wide, at most 6 % of the camera's distance: GPS noise and tight zigzags no longer shake the camera
  (sideways jerk p99 22,000 → 64 m/s³ on a noisy zigzag walk in « Poursuite ») while the marker stays near the centre
  (≤ 0.16 of the half-frame). The heading is never averaged over less than `HEADING_MIN_SMOOTHING_S` = 1 s whatever « Lissage de la caméra » says (see « The camera corrects itself »). `computeCameraView` costs
  ~145–225 µs per call (was ~100) with an analytic sampler, 163–251 terrain samples per call.
  Styles (`settings.camera.style`): `chase` (behind the marker), `sway` (swing toward the outside of bends:
  50° · tanh(0.8 · T / 50°), T = sum of turn angles weighted by a tent over ±2w, continuous and calm), `orbit` (`orbitTurns`
  full turns around the marker over the flight at speed x1, 1 by default, whatever its duration, from the start heading), `top` (≥ 70°, distance × 2.5, north or heading up), `cinematic` (distance × 1.6,
  pitch / 2, lateral sweep ±35° with a 40 s period), `free` (follows nothing: `computeFilmView` takes `freeView` instead of
  the flight camera, below). All flight styles keep 40 m above the ground (the dome, see "Gliding") and climb for the line of sight only where
  the marker would stay hidden 1.5 s or more (`LINE_OF_SIGHT_SAMPLES`, 48 samples); the tests check continuity in progress.
  **Gliding**: the camera and its aim stand on the ground averaged over ± `GROUND_SMOOTHING_S` = 4 s of film
  (`trackGround`, samples at most 150 m apart), so the camera does not rise and fall with each climb of the track;
  the aim keeps a slack (`AIM_SLACK_SHARE`, 12 % of the half-frame, `softClamp`: aim = own ground − softClamp(own ground −
  smoothed ground, slack)), beyond which it follows the marker's own ground again. Under the camera, a dome over the
  terrain (`terrainDomeY`: centre and two rings of 12 samples at R / 2 and R, R = 1 s of track and at least 1 km, each
  sample counted 0.6 · d² / 2R lower, joined by a smooth maximum over 200 m) keeps it 40 m above the ground: it rises
  before a peak instead of riding it, and a sharper tile moves it little (a narrower dome rode the hills of the tests).
  The sight line is measured, not taken (`sightNeedY`, `FlightView.raiseM`, 20 m of clearance all along); `flightAt`
  keeps the need of an instant only inside a run of hidden instants (need over 20 m) of `SIGHT_HOLD_S` = 1.5 s or more,
  then anticipates it (`anticipatedRaise`), and a sharper tile moves the kept raise a little each frame
  (`RaiseTable.lasting`, `RAISE_REFRESH_SHARE`). Shots blending with the flight view start from its 40 m
  (`keepAboveGround` eased from `MIN_TERRAIN_CLEARANCE_M` at the ends of the blend, the shots' ground clearance grown from
  it with the distance stood back). Measured on a 58 km glacier tour flown in 130 s, real exports at 30 fps: the speed of
  the picture over 2 s varies by 3 to 13 % instead of 9 to 39 %. On the steep massif of `markerVisible.test.ts`: never
  more than 1.3 s hidden in a row, 2 % of the switchback flights.
  **Marker kept visible**: the aim is the marker (the time smoothing only averages the progress), so it never leaves the
  frame (`markerVisible.test.ts`: at most 0.15 of the half-frame from its centre over every preset, with stops and speed
  portions); what hides it is the relief. The sight line is checked from the camera to the marker itself (at its
  steady ground height) down to 100 m short of it, at most 1/20 of the line, against the grid ground raised by the
  relief its cells miss (`reliefGround`: each corner by the largest rise of its four cell centres above their corners'
  mean: fixed samples, so a crest narrower than a cell is cleared without riding it), tapering from 80 m under the camera to
  20 m of clearance as the square of the share of the line left (a lift is the shortfall divided by that share, so a linear
  taper asked as much for a bump halfway as for the ground under the camera and raised the camera for relief the line
  cleared: the camera now keeps the tilt asked more often, `markerVisible.test.ts` unchanged);
  48 samples, each grid corner and centre read once per view. Where a metre of ground lifts the camera by more than
  3 m (eased out up to 6), the line is checked against a coarse grid instead (cells ≥ 150 m, each corner the mean of
  2 × 2 samples over a cell when the ground cell is finer), ending on that grid's ground at the marker, never above its
  steady height (see "Steady heights"). When the ground between the marker and the camera
  (gradient over ± half the camera's ground distance, ≥ 150 m, averaged along the track like the heading) rises faster
  than tan(pitch + 10°) − 0.05, the camera turns around the marker away from uphill (`swingAngle`: odd quintic easing,
  continuous with its slope, eased in over 0.2 of excess steepness; straight uphill it climbs instead of picking a
  side). Hidden frames on the steep synthetic tracks over the 12 presets: 0.3 % (up to 8 % for one flight) → 2 of
  21,600 → 0 with the coarse grid near the marker; at most 4 shown ↔ hidden switches per flight; the marker stays within 0.15 of the half-frame (0.2 through stops). Keyframes
  (`keyView`) are untouched.
  **Steady heights** (no frame-to-frame state, so preview and export stay identical): the heights are read from
  terrain samples that stay put while the marker moves, so the camera follows the relief without riding each bump
  or a sight-line sample (whose height counts up to 10× near the marker). Ground radius / cell r = w / 4, at most
  150 m (37.5 m below a 7.5 km track at smoothing 1: scaled with the track, so with the marker's step per frame), and
  at least 0.25 s × v, at most 500 m (`GROUND_SPEED_S`: a fast film no longer rides the relief at a few frames a cell).
  The camera looks at the aim point, not the marker (`marker`, on the draped track): the aim's x / z at
  the smoothed ground with its slack (see "Gliding") + lift;
  `trackGround` = mean of the terrain at fixed track distances (at least 4 a side, at most 150 m apart) over ±r,
  weighted as above. The sight-line measure reads the grid ground: bilinear between the terrain at
  the corners of a fixed r grid of the local frame (exact on a plane, cliffs softened over a cell); the camera is kept
  `MIN_TERRAIN_CLEARANCE_M` (40 m) above the dome over the terrain (see "Gliding"). About 130 terrain samples per frame. On ±15 m bumps 30 m wide, the frame-to-frame height change drops from
  3–35 m to 0.16 m on flat ground, the change of vertical speed from 1–70 m to under 2.5 m on hills.
  **Sharper tiles**: the sampler reads the sharpest tile loaded, so a sharper tile arriving changes the ground
  by a few metres. The camera's own height follows it 1:1 (the aim's mean); the sight-line lift multiplied it by up to
  1 / (share of the line left), 20 near the marker: on the test hills with one height every 150 m blended, the aim moved
  14–17 m and the camera height up to 6.3× that (« Cinéma »). Near the marker the line now reads the coarse grid, its
  end on the same grid, so the change shifts both alike: 2.1× at most (`camera.test.ts`); over 100 m cliffs, the change
  of vertical speed per frame of « Orbite » / « Cinéma » drops from 43 / 70 m to 23 / 7 m. Left as is: the sideways
  swing (`swingAngle`, up to ~120 m for « Cinéma » on the hills) and the far presets on the steep massif (« Cinéma »
  8.9×: there the ground cell is already 150 m, and the change itself varies within 200 m of the marker).
  **Shots, lift** (`shotLift`, `liftedOnTheWay`): the lift a shot's camera needs (glide slope, ground,
  sight line) is a function of the blend `k` only (the views at the ends are given), read at 40 fixed points of it; the camera
  takes the largest of the lifts of the points around, each in full within `SHOT_LIFT_HOLD` = 0.06 of the blend and down to
  nothing at `SHOT_LIFT_REACH` = 0.25 (raised cosine: the same anticipation as the flight's `anticipatedRaise`, in blend
  units), so a crest passing under the line of sight, which asks 2 km in less than half a second, becomes a gentle hump.
  The lift fades toward the end views over `SHOT_EASE_SHARE` = 10% of the blend, longer the higher it is (+ lift / (2 ×
  distance), at most 50%): the glide slope asks 2.5 km above an overview on the steep massif, which a 0.4 s fade dropped at
  6 km/s. The floor takes over from the blend through a `smoothMax` of 20% of the distance (the plain maximum made the
  climb change pace at a point). On the closing of « Descente » over the loops: the second difference 127 m → under 30 m a
  frame; « Balayage » (0.02–0.11 → none), « Satellite » (marker out of the frame by 20% → in).
  **Audit of the film camera** (`src/flyover/filmAudit.ts`, pure): `replayFilm` places the camera of a film every frame
  (30 i/s) and `auditPoses` lists, with their time, the **jolts** (second difference of the camera's or the aim's
  position over the camera's distance, above `AUDIT_JOLT_LIMIT` = 0.025: a calm flight stays under 0.006, where the
  earlier camera reached 0.03–0.11), the **whips** (the view direction turning faster than `AUDIT_WHIP_LIMIT` = 280 deg/s, over the two
  frames around: the jolt under-reports a view that swings round while the positions barely move; a calm flight stays
  under 90, the lively presets at ×4 or turning to a photo pin reach 250, camera keys read on a 6 km heading at 10 km of
  track per film second 315–350; the angular acceleration did not tell them apart, the lively presets reach 2,300 deg/s²),
  the camera **low** (under `MIN_TERRAIN_CLEARANCE_M` above the terrain) and the marker **out** of the frame. The frames next to a change of shot or stop are not read (the marker starts or stops, the camera follows
  at once). `filmAudit.test.ts` holds the guard: the opening and closing of the 12 presets × 4 shot styles on the switchbacks,
  the loops (steep massif, slope 0.8) and a raid over hills: no jolt (but « Saut », a quick move of 0.6 s on purpose), never
  low, the marker never out of the frame. No in-app button yet: the audit reads the terrain it is given, and what the
  engine has loaded is not the terrain of the whole film.
  **The camera corrects itself** (no button, no setting: old projects get it too; every fix is a pure function of the film
  time, so the export still renders any frame alone). The audit replayed whole films (the home page example over hills,
  the switchbacks over the steep massif) beyond the shots; six cases it flagged are fixed at their source, and
  `filmAudit.test.ts` keeps them. (1) **« Lissage de la caméra » at 0 or 0.5 s**: the plain chord heading flips through the
  apex of a switchback and the camera whipped round by up to 1.5 × its distance in a few frames (0.07 at 0.5 s, none from
  1 s): the heading, the sway and the slope the swing reads (`placement`, `computeCameraView`) are averaged over at least
  `HEADING_MIN_SMOOTHING_S` = 1 s of track whatever the slider says (the camera's own line and time smoothing still follow
  it). (2) **Speed portions**: the smoothings scale with the flight's average speed, so at ×4 the sway followed the bends 4 times
  as fast (« Oiseau » 0.055 of the distance a frame). `groundSpeedMps` (`timeSmoothing.ts`, over ± 0.5 s of film time, read in
  `flownAt`) gives `computeCameraView` the marker's speed now; above the average, the heading and the sway are averaged
  over `RUN_TAPS` = 9 points of a tent as wide as the track covered in `RUN_SMOOTHING_S` = 0.7 s of the extra speed
  (`runTaps`: no new table per width, which `headingTable` would build for each one; at the average speed or below nothing
  changes): the camera's own jolt of « Oiseau » on the example at ×4 0.054 → 0.027. The aim is left alone: averaging it the same way took the marker 1.6 half-frames off the middle on
  the switchbacks (`markerVisible.test.ts` holds it under 0.2), and capped at what that allows it did not calm it
  (« Drone rapide » 0.071 → 0.061). (3) **Camera keys**: a blend of two poses knows nothing of the relief between them, and the 80 m clearance
  jumped where a pose lies closer to the ground than that. The keyed camera (`keyedFlight`, `freeView`) is blended
  without a clearance, then raised to `MIN_GROUND_CLEARANCE_M` by smootherstep of its distance from an exact pose
  (`keyClearance`: none at a key, whole from `KEY_CLEARANCE_EDGE` = 0.2 of the way out): 65 to 101 m under the ground on the
  switchbacks → none, and the free style no longer jumps by 0.106 of the distance as it reaches a key. (4) **Photo pins**:
  the turn to a pin ahead of or behind the marker took it out of the frame (1.7 NDC with the default camera on the example,
  behind the camera with the lively presets); `aimTowardsPins` now limits the turn to what keeps the marker within
  `PIN_MARKER_MARGIN` = 0.8 of the frame (`keepMarkerNear`: along the same arc, a soft saturation, so the aim stays smooth; the angle to the marker is rounded off below `MARKER_OFF_ROUNDING_RAD` = 0.08 and the aim's distance follows the turn that is kept: without them the turn jolted 0.04 to 0.08 with « Drone rapide »).
  (5) **Sharper tiles arriving while the film plays** (`flightAt`, `raiseTable`): tiles arriving bump `terrainVersion` every
  frame, and the first stale film instant in time order was the one refreshed (one a frame, so the others starved while the
  bumps went on, then all changed in a row once they stopped): a whole sharper terrain (480 m → 60 m detail on the example)
  made a step of 70 to 135 m in the camera height in one frame (0.13 of the distance). The instant refreshed is now the stale
  one nearest to the film time (the ones that count most come first), and its raise moves toward the sharper terrain's by at most
  `RAISE_REFRESH_SHARE` = 1.2 % of the camera's distance each time (it stays stale until it has got there): the same
  tiles arriving over 3 s give 0.012 at most (0.131 / 0.129 / 0.068 before for the default, « Cinéma » and « Drone rapide »)
  and the camera is exactly the one of the final terrain 2 s after the last tile. All at once (a flip), 0.131 → 0.042 and
  0.129 → 0.023; « Drone rapide » and « Oiseau » keep ~0.06–0.08 there (the aim's ground height follows the terrain 1:1, a
  step of a few tens of metres). Cost: a plain flight is unchanged but for two clock look-ups per frame (the speed) and,
  while tiles arrive, a scan of 16 instants (2 s each side of the frame, one every 0.25 s).
  (6) **Camera keys at speed** (`keyReferenceAt`, `flightAt`: `keyTurn`): a key's heading is measured from the direction of
  travel averaged over ±6 km of track; on a 540 km raid flown in 60 s (9 km of track per film second) over hairpins that
  direction turned 40–50° a kilometre, so the view whipped round at 350 deg/s between two keys 13 km apart (1,750 deg/s²;
  70 deg/s without the keys), which the jolt measured at 0.035. The film now places its keys around the direction averaged
  over at least ± `KEY_REFERENCE_SMOOTHING_S` = 5 s of film at the flight's average speed (wider than 6 km only above 1.2 km
  of track per film second: a film of an ordinary hike is untouched), turned at each key by the angle `keyTurn` between the two
  there (blended from one key to the next like the heading, `keyPoseAt`): at a key the pose is exactly the one measured from
  the plain direction, so a saved key keeps its image (0° and 0 m at the two keys of that raid) and a capture
  (`keyFramingAt`, against the plain direction) stays the inverse; between and around the keys the pose moves with the calm
  direction, and the film stays under 36 deg/s there (70 over the whole film). A film with no key does not change.
  **Left as is**: the aim of the lively presets at ×4 on the switchbacks, the
  sideways swing of the lively presets in a hairpin of a steep slope (`swingAngle` turns twice as fast straight uphill:
  0.03–0.06 with « Drone rapide »), the stage end of « À la suite » with a lively preset (a heading wobble of 0.15 in the last
  third of a second before the cut, only when a stage ends in a switchback), the racers' positions of « En parallèle » /
  « Toutes les traces » (the group centre follows them as they hop), and the terrain level the camera reads: making it
  insensitive to the tiles loaded (a coarse level that never changes) needs the engine to answer at a given zoom.
  **Smoothing in film time** (`src/flyover/timeSmoothing.ts`, applied by `computeFilmView`; still no frame-to-frame
  state): the aim point follows the marker's progress averaged over « Lissage de la visée » `aimSmoothingS` (0 by
  default: on the marker), the camera follows it averaged over « Lissage de la caméra » `cameraSmoothingS` (3 s by
  default), each a raised-cosine window of 21 fixed samples of `clock.progressAtTime` centred on the film time; the
  camera then stands around its own point of the track (`cameraProgress`, heading and sway measured there) at the
  aim's height, looking at the aim (`aimProgress`), the marker staying on its progress. The progress is averaged, not
  the placements: at constant speed it is unchanged (the look of a film stays the same away from speed changes), the
  averaged point stays on the track (no corner cut, no angle to average), and a sample costs a clock look-up, not a
  placement. Speed changes, pacing pauses and stops are anticipated and eased: a stop entered over 1.5 s jerks about
  half as much at 3 s, a quarter at 7.5 s; the start of the flight (the flight view was still during the opening, then
  at full speed) no longer jumps. Edges: the clock holds the progress outside the flight (0 during the opening, 1
  during the closing) and clamps the film time, so the windows reach across the shots without a jump; the shot curves,
  the stop cameras (orbit angle, « Vue large », « Fixe » held motion time) and the keyframes keep the marker's time
  and progress, so a framing pinned for an item is the one seen during it. « Fin en douceur » `endingS` (0 by
  default): over its last seconds the camera time slows down at a constant rate to a stop (`easedEndTimeS`: speed 1 →
  0, held from the end of the flight at half the ease short of it), the time-based motions (orbit, cinema) too; the
  aim keeps following the marker to the finish, so the camera stops and turns to watch it. `filmViewMovesWithTime` is
  true during every stop when one of the three is on (the export then renders those frames instead of repeating one).
  **Anticipated height** (`anticipatedRaise` in `timeSmoothing.ts`, applied by `flightAt` in `filmCamera.ts`): the
  clearance rules above raise the camera by what the relief needs at that very instant, and that raise changed fast as
  the marker and the camera swept the relief (0 → 590 m in half a second down a pass of the sample outing, with a 6 m
  shake on calmer stretches): a camera that followed it would jump and shake. The flight camera takes the raises of the fixed film
  instants every `ANTICIPATION_STEP_S` (0.25 s: a step of 0.5 s lets the raise sag by up to 4 % between two instants, and a crest hides the marker longer) around now: all of the one of now (`ANTICIPATION_HOLD_S`, 0 s), less and less
  out to `ANTICIPATION_REACH_S` (2 s, raised cosine), the largest counting (a longer reach lets one bad
  instant lift a whole stretch: in the mountains the view axis comes out 26 to 56° below the horizon for 15° asked). The camera starts
  climbing 2 s before the relief needs it and comes down as gently after; an instant's raise stays the same from frame
  to frame (its marker and camera stay put), so nothing shakes. The opening and closing shots blend with the flight view
  of the flight's ends, still as before. Cost: the raise of an instant is kept per terrain sampler (`raiseTable`): a
  frame computes the instants that came into reach (about one flight camera every 0.25 s of film) and, while tiles
  arrive (`terrainVersion`, counted by `filmView.ts` from `engine.onChange`), refreshes one instant computed on older
  terrain, so the height follows sharper tiles an instant at a time. On the sample outing over the 12 presets: change of
  vertical speed per frame (max) 16,000–155,000 → under 3,000 m/s², shake 8–110 → under 2.5 m, terrain reads +5 %.
- **Lead room and banking** (« Espace devant » `leadRoomPct`, 15 % by default, 0–40; « Inclinaison dans les virages » `bankDeg`,
  0° by default in every preset (the picture stays level unless asked), 0–10°; `camera.ts`, `computeCameraView`): both are part of the view, a pure function of the film time like the
  rest (no state from frame to frame), and both scale with how fast the marker (lead room) and the camera's point of the
  track (bank) move, `motionShares` in `timeSmoothing.ts`: the progress gained over `MOTION_WINDOW_S` (2 s) centred on the
  film time, as a share of a flight's constant pace, so they ease to 0 into a stop, a pause or a shot instead of jumping.
  *Lead room* (`leadRoom`): the aim moves ahead along the smoothed heading, so the marker falls back from the middle of
  the frame by `leadRoomPct` of half its height, whatever the distance, the tilt or the viewing angle (solved exactly
  from the field of view, not a fixed distance; `LEAD_SCREEN_FLOOR` keeps it finite when the travel is along the line of
  sight). At a low tilt (under `LEAD_PAN_PITCH_DEG`, 45°) only the aim moves, so the sight line to the marker and the clearance
  rules are what they were; from `LEAD_MOVE_PITCH_DEG` (75°) the camera moves with it; in between, the two share it.
  None in `orbit`. The view has three more fields: `aim` (the aim before the lead, what the camera keys are placed
  around, so a key keeps its pose whatever the setting), `leadTarget(position)` (the aim for a camera that stands elsewhere:
  `flightAt` calls it once the anticipated height has moved the camera) and `rollRad`. *Banking* (`bankRad`): roll about the
  line of sight, `bankDeg` × tanh(turn rate / `BANK_TURN_RATE_RAD_S`) with the turn rate of the smoothed heading read over
  `BANK_SPAN_SHARE` of the heading window; > 0 = banking right. None in `top` and `orbit`. The roll is carried by `FilmView.rollRad`,
  and `lookAtView` (`filmCamera.ts`) applies it after `lookAt` (the one function the preview, the export, its
  prefetch, the audit and the poster use). The shots, the high views and the camera keys take the view over, so they take the roll
  away in proportion (`computeFlownView`). A camera key captured by hand never carries it (a key stores a position and a
  target), and the hand taking the camera over (`start` of the orbit controls in `FlyoverRig.tsx`) or a fit
  (`CameraRig.tsx`) puts `camera.up` back to level. The audit guard (`filmAudit.test.ts`, `markerVisible.test.ts`)
  runs at the presets and with both at their maximum: no new jolt, the marker within 0.65 of the half-frame.
- **Camera settings**: `settings.camera { style, distance, pitchDeg, headingOffsetDeg, smoothing, northUp, turnSmoothingM,
  aimSmoothingS, cameraSmoothingS, endingS, orbitTurns, leadRoomPct, bankDeg }` (a camera saved before the smoothings,
  `leadRoomPct` or `bankDeg` gets them from `DEFAULT_CAMERA`, `withCameraDefaults` in `SETTING_UPGRADES`: « Auto »
  keeps its multiplier, so the turns look the same; it also drops the `focalMm` of a project saved with the removed « Focale ») and named
  presets (`CAMERA_PRESETS`, 13: Poursuite (chase), Drone rapide, Oiseau, Hélicoptère, Orbite, Cinéma, Drone haut, Planeur, Montgolfière, Avion, Vue du dessus, Satellite, then Libre (style `free`, left out of `markerVisible.test.ts`: it does not follow the marker); kept as data for the gabarits of « Film automatique » (« Cinéma ») and as the corpus of the camera tests, but no longer shown) and the six « Hauteur » stops (`CAMERA_HEIGHTS`: Au ras 0.5 / 20°, Proche 1 / 30° (the default), Hélicoptère 1.3 / 25°, Drone haut 1.8 / 55°, Avion 3 / 35°, Satellite 4 / 85°, the values of the presets of the same vehicle; one slider sets the distance and the tilt, nothing else, and `cameraHeightStop` gives the stop a camera is at or, with `custom`, the nearest one for « Personnalisé »; a project stores camera values, never a preset id) in
  `src/flyover/cameraSettings.ts`; `settings.flyoverDurationS` (15–600 s in 1 s steps, 60 by default) = duration at ×1, the timeline
  speed applies on top. **Duration or speed** (`src/flyover/flightSpeed.ts`, pure; `src/ui/FlightDurationField.tsx`): the one setting
  has two faces, chosen by « Régler par » (panel state only, it opens on « Durée »; nothing new is stored, no format change);
  « Durée » is one slider and its value typed under it (no « − » / « + »). The
  marker's *average* speed is derived: km/h = length ÷ duration (`speedKmh`, the length of the film track: all the stages of
  « À la suite »), « × votre allure réelle » = **moving time** ÷ duration (`speedUpFactor`). The moving time (`movingTimeS`) is the
  track's time minus its stops (`findPauses`, the rule of « Retirer les pauses »: within 15 m for 2 min), every gap of over 10 min between two points (recorder off) and the gaps between
  segments, so a lunch, a bivouac or a night are not counted (a day walked at 2 km/h read × 150 against the 24 h of the file, it
  now reads × 50 for 100 km/h); the duration typed in « Corriger les chiffres » is taken as it is; `movingTotalS` sums the
  stages' own, the nights between days not counted; none for a track without times: km/h only. The panel writes both and the
  average pace walked (`speedKmh(length, moving)`): « Vitesse du marqueur dans le film : 99 km/h, soit × 50 votre allure réelle
  (vous avanciez à 2,0 km/h : 8 h 15 en mouvement… ») on both faces.
  Typing a speed gives the duration back (`durationForKmh`, `durationForSpeedUp`: rounded to a whole second, clamped to the
  range, so the speed shown afterwards may differ by the second's granularity). The speed slider spans the duration range on a
  log scale (`speedPosition`, `durationAtPosition`, 1,000 notches). **What the duration counts**: with « Garder la durée du
  survol » (the default) the stops, slow-motion and speed portions are taken inside it, so the flight (the « Survol » block,
  `clock.flightS`) lasts exactly `flyoverDurationS`; unticked they are added. Always added, whatever « Garder »: the nights
  shown as pauses and the holds between stages (`extra` pauses of the clock). `flightExtras` names what makes the flight longer
  than the duration (nights, stops with « Garder » unticked, the rest) and the panel prints it under the film length: « Film :
  44 s · 1 arrêt » (the main figure), « Ouverture 5 s + survol 33 s + clôture 6 s. Au-delà des 25 s réglées, le survol compte :
  1 nuit (8 s). » (25 s typed give a 33 s block when a 24 h outing crosses a night); a stage with its own
  duration keeps it. "Survol" tab (`src/ui/CameraPanel.tsx`, "Caméra" and "Durée et rythme" sections; the
  smoothing sliders as rows of « Caméra », « Lissage des virages » showing the « Auto » length for
  the first track). While paused, a camera setting change repositions the camera.
  "Cadrer la caméra pendant cet élément" (frame the camera during this item; inspector of a text or a media item): `addItemCamera` places a framing where
  the marker is at the start of the item (selected, to be adjusted) and, if the marker moves during the item, a second one at
  its end that keeps the framing that was there: neighboring framings keep their values (between the end of the item and the
  next framing, the transition is recomputed over the new interval).
  The ◇ of the « Plans » lane header (`toggleKeyframe`) removes the keyframe under the playhead, else adds one (`addKeyframe`, « Ajouter une image clé »): it places
  a keyframe at the marker with the pose of the 3D view as framed (`captureKey`: `FlyoverRig` registers the reader of its
  camera and orbit target, `registerKeyCapture`, so the UI does not load three.js; a keyframe already at that metre takes
  it over), one undo step, selected for the inspector (see "Film and timeline", "Keyframes"). It replaced « Garder ce
  cadrage ici », which stored the film's own framing at the marker (`keyedCamera` of the settings), never the 3D view:
  the camera snapped back to the film's view and the film showed nothing new.
- **Pacing** (`src/flyover/pacing.ts`, pure; `settings.pacing` = `keepDuration` and `transitionS`, "Survol" tab): progress
  remains the distance fraction; only the film time → progress mapping changes. It is made of the film's stops (and the
  nights and junction holds), the speed portions and the speed keys (see "Film and timeline"): each stop adds exactly
  its duration with raised-cosine entry and exit (≤ `transitionS`, 1.5 s by default; the entry is shortened only by the pause before, the exit only by the pause after, so a recap pause a metre before a junction still eases in and the junction out). Tabulated travel time (constant
  speed per step: exact inverse by bisection). `keepDuration` (default) raises the base speed to keep `flyoverDurationS`
  (stops ≤ 50% of the duration), otherwise the film gets longer. Without stop, portion or key: identical to
  `advanceProgress`. `FlyoverRig` advances the film time (`playback.timeS`; during a pause the progress does not move) and
  restarts from `pacing.positionAt` after a slider move or a pacing change; playback stops only at `pacing.totalTime()`,
  final pause included (progress 1 held with a film time, then 1 without a time). `timeAtProgress(1)` = end of the film.
  `useFilmClock` (`src/scene/usePacing.ts`) shares the computation with the panel. The export calls
  `pacing.progressAtTime(t)` over `pacing.totalTime()`. **« Ralentir aux temps forts »** (`pacing.enabled` and its
  `climbs`, `landmarks`, `slowFactor`, `windowM`, `pauseS`: slow-downs and pauses at the climb tops, passes and summits)
  was removed: the stops and the speed portions of the timeline do that, and on a long track it made dozens of tiny
  slow-downs. **Old projects**: `withPacingDefaults` (`SETTING_UPGRADES`, also for presets) drops these fields, so the
  film plays without those slow-downs, and `parseProject` adds a message (`project.doc.pacingRemoved`) when the project
  had it on; `MIGRATIONS[6]` (version 7) gives the films saved before the timeline (`autoMode` `'rythme'` or absent,
  whose automatic stops were these pauses) `autoStops: false` and no stops, the stops of the film's own staying.
- **`Timeline`** (`src/ui/Timeline.tsx`, its pieces in `src/ui/timeline/`): film timeline below the view, in film time (see "Film and timeline") —
  play / pause, distance covered, elevation and recorded time at the marker, speed ×0.5 to ×4.
- **Elevation profile** (flyover block of the "Plans" (shots) lane): **recorded** elevations of the track resampled at
  400 constant distance steps (`elevationProfile`), placed in film time (`timeAtProgress`: flat during stops),
  SVG area, played part in light red. Vertical range of at least 100 m so GPS noise is not magnified; profile hidden
  if the track has no elevation.

## View from the summit (« Vue du sommet »)

The stop camera `sommet` (`summitView` in `src/flyover/filmCamera.ts`), a pure function of the film time like the others:

- **Path**: `SUMMIT_MOVE_S` (5 s, a quarter of a short stop at most) along the line of sight down to the eyes, the turn at an
  even pace (`summitTurnShare`), the same time back. The flight's own motions (orbit, cinema) are held meanwhile, as for
  « Fixe ». « Tour d'horizon »: `turnDeg` degrees (30 to 360) clockwise from the bearing `fromDeg`; the way there and the way back
  take the short side, chosen from the heading of the flight while the marker holds (it still turns as it slows down). Without `fromDeg` (older projects, « Tour complet »): a full turn starts from the heading of the flight, a half turn
  (`turnDeg` 180) is centred on the direction of travel (`keyReferenceAt`). « Inclinaison » is hidden and ignored; the free camera ignores the stop.
- **Eyes** `SUMMIT_EYE_M` = 30 m above the ground, looking level. At the height of a person the slope hides half of the
  horizon, since the highest point of a track is often some metres below the ridge, and the aerial photo is a blur so
  close. 30 m is also what the orbit controls keep above the ground (`FREE_CAMERA_CLEARANCE_M`), so the paused view is the
  film's; `FlyoverRig` lifts their 85° limit during this stop for the same reason.
- **Markers** (lead marker, racers) fade out on the way in. The view carries this with the opacity of the names
  (`markerOpacity`, `skylineOf`, `skylineOpacity`); `FlyoverRig` hands them to `RaceMarkers` and `Labels` through
  `summitShown` (`src/scene/filmView.ts`).
- **Names**: the labels of the flight, plus the distant summits of this stop alone (`LandmarkLabel.skylineOf`), which ignore
  « Portée ». The relief hides them as the others, with more samples (`SKYLINE_SAMPLES`), denser towards the camera; the
  eyes being still during the turn, each line of sight is computed once (`createClearanceMemo`). Where the names come
  from: `data.md`, "Summits on the horizon".
- **Setting**: `SummitDial` (`src/ui/SummitDial.tsx`), a compass in plain SVG; the angles are `sweepOf` and `moveSweep`
  (`src/film/timeline.ts`). One undo step per drag (`beginGesture`). Its dots are the first twelve summits of `inSight` in
  `useSkylineStore`, one per 3°: opening the panel asks for nothing. Only the summits in sight are
  drawn, with the rule of the labels (`summitsInSight` in `scene/labelModel.ts`): the scene finds them once per stop, when
  the film stands there with its tiles loaded (`findSummitsInSight` in `scene/Labels.tsx`, about 10 ms), and again when the
  summits, the relief or the exaggeration change. Until then there is no dot. A label also needs free room in the frame, so
  a summit with a dot may have no name in the film when a more important one stands in front of it.

## Lens (« Objectif »)

- **Setting** `settings.lens` (`src/scene/lens.ts`, pure and tested): `shutter`, `bloom`, `bloomRadius`, `flare`,
  `depthOfField`, all 0..1 and off (0) by default (`bloomRadius` 0.6). `SETTING_CHECKS`: `isValidLens`;
  `SETTING_UPGRADES`: `withLensDefaults`; projects saved before it load with every effect off. In the "carte" preset
  family. "Objectif" tab (`src/ui/LensPanel.tsx`; "Non" at 0; motion blur, bloom and depth of field open, flare and the bloom
  radius as rows). The vignette stays in "Couleurs" (it is part of the grading presets).
- **Chain** (`useLensEffects`): an effect exists only while its amount is above 0 (switching it on or off rebuilds the
  pass; a slider only sets uniforms). With the atmosphere, bloom, depth of field and flare are merged into the pass
  of the SMAA and the grading (after the SMAA, before the grading; `EffectPass` sorts depth effects first), on
  tone-mapped linear colours. Without the atmosphere, `GradingComposer` mounts its composer as soon as an effect is
  on (`lensActive`), grading effect included even at "Naturel" so the output is laid over the sky gradient and opaque.
  The motion blur is a last `EffectPass` of its own: it averages the finished image. Updated every frame at priority
  0.75 (after the sun, the camera and the marker, before the composer); priority 0 while every effect is off, since
  a positive priority takes the rendering over from R3F.
- **Bloom**: `BloomEffect` of postprocessing (mipmap blur), threshold 0.6 linear luminance (sun, snow, glittering
  water after tone mapping), intensity 2.5 × amount, radius 0.2–0.95. Without and with the atmosphere.
- **Depth of field**: `DepthOfFieldEffect` of postprocessing (handles the logarithmic depth buffer). Focus distance =
  camera to the progress marker (`flyover-marker`), so a function of the film time like the camera; the orbit target,
  else 1 km, without a marker. Full blur at 2× (amount 0) to 0.5× (amount 1) the focus distance from it; bokeh
  6 px × amount at 1080p, scaled with the frame height (same look at 4K). The marker sprite writes no depth: it
  takes the depth of the ground behind it, sharp.
- **Lens flare** (atmosphere only, the slider is disabled without it): `FlareEffect`, custom, no dependency. The sun
  direction of the atmosphere (ECEF) is brought into the scene frame and projected; the effect reads five taps of
  its pass input over the sun disc: the disc saturates the tone mapping unless the relief or a volumetric cloud
  (which writes no depth) hides it, so occlusion needs no extra pass. Glare, a horizontal streak, a faint ring and six
  ghosts along the line from the sun through the centre (tinted with the palette's glacier, light moss and light
  amber), faded over the last 5% of the frame; none when the sun is off screen. Five texture reads per pixel.
- **Motion blur**, export (exact and deterministic): each film frame is rendered up to `SHUTTER_SUBFRAMES` = 8 times at
  instants stratified over ± shutter / 2 frame intervals around it (`shutterSamples`, progress and film time
  interpolated between neighbouring frames of the schedule; an instant in another clock phase, i.e. across the cut of
  an opening or closing shot, is replaced by the frame itself). `ExportController` sets the sub-frame
  (`setShutterSubFrame`) and renders each with `renderSettledFrame`; `ShutterEffect` keeps the running mean in half
  floats, **weighted per pixel by the radial mask** (below): sub-frame k weighs mix(c_k, 1, m(r)), c_k a narrow bell of
  its offset in the shutter (`shutterCentreWeights`, σ = 0.05 of the window: in the centre only the sub-frames nearest to
  the frame instant, the two middle ones for an even count; in the corners the plain mean). The weights are a function
  of (k, r), so the shader sums them (uniform array of c_k) and updates the mean by w_k / W_k, with no weight buffer
  and nothing in the alpha channel (a sub-frame rendered again while tiles load restarts from the previous mean); the canvas
  then holds the mean and is composed as usual (overlay sharp, on top). Same capture for WebCodecs and the desktop's
  native encoder. Held frames are reused when the progress of every sub-frame is unchanged. The volumetric clouds do
  not average their 16/24/32 noise slices on every sub-frame: `subFrameSlices` gives each sub-frame its own share
  (2/3/4), so a frame still averages all of them, now spread over the shutter. Cost: up to × 8 for the scene and the
  other passes, the clouds unchanged. Stills and posters are never blurred.
  - *Adaptive count* (`adaptiveShutterSamples`, a pure function of the film time: same film, same counts). `viewMotionPx`
    places the film (`filmViewAt`, **without** the terrain, so the tiles loaded never change a count) at the first and
    the last of the 8 reference renders and takes the largest on-screen move (pixels of the video frame) of the marker
    and of fixed points of the relief seen at the centre and the four corners, at the aim distance and at a quarter of
    it (`NEAR_FRACTION`, a deliberately pessimistic near-relief parallax; translation and rotation both count). The
    shutter window is 8/7 of that span (max / (max − 1) with a lower export-quality cap `max`, `Export quality tiers`); count = clamp(⌈window / `SHUTTER_STEP_PX`⌉, 1, max = 8), 1 px being the step at which
    shifted images still average into a continuous blur (vs the 8 renders: ≤ 10% of the contrast on a hard edge, ≤ 3%
    rms on pixel-scale detail, tested on a synthetic displacement model). Fewer renders are the evenly spaced centred
    ones (`shutterSamples` with that count); 8 are the former ones bit for bit; 1 (stops, held frames, distant or slow
    cameras) leaves the radial blur alone, which works with a single render. `subFrameSlices` splits the cloud slices
    exactly, so the clouds' quality does not change. Not counted: an animated figurine, the drift of the clouds, the
    ripples of the water (a figurine's legs are sharp while the camera stands still). Fast, low flights stay at 8; slow
    ones, stops and high cameras (« Satellite », « Avion », « Montgolfière ») fall to 1–4. 4K counts twice the pixels.
- **Radial speed blur** (same "Flou de bougé" slider, preview and export alike): the speed effect of the user's
  request, edges streaked and centre sharp. The same mask serves the three parts of the motion blur (streaks, export
  sub-frames, preview trail): `radialMask` in `lens.ts`, one GLSL helper in `shutterEffect.ts`. The shutter blur alone only gives it for a camera flying straight towards
  its aim (focus of expansion on the aim point); in chase it mostly shifts the whole frame. So `ShutterEffect` first
  blurs each render along the ray to a centre, in the same blend draw (10 fixed taps). Centre: the direction of
  travel projected on the frame (camera placements of the film at t and t − 1/fps, `filmViewAt`) when it lies ahead
  and inside the central 70%, else the frame centre (the aim). Profile (the mask m(r) = smoothstep(0.3, 1, r)): streak = length × m, r
  the distance to the centre in frame units over the distance to the farthest corner (sharp inside 0.3, full in the
  corners); taps from the pixel towards the centre. Length = shutter × min(0.15, 0.1 s × relative speed), relative
  speed = distance the camera moved / aim distance / interval (1/s), 0 below 0.02/s: nothing during stops and held
  shots (a default 60 s flight in chase: about 0.6/s, length 0.06; a 15 s one reaches the cap). A pure function of the
  film time, so a paused preview shows the blur of its frame like the export does; none when the camera is farther
  than 5% of the aim distance from the film's placement (moved by hand, poster overview; the rig's own camera drifts
  by metres from a placement recomputed later, ground lift and finer tiles). Cost: two
  `computeFilmView` per frame on the CPU, 10 texture reads per pixel outside the central zone.
- **Motion blur**, preview: no motion vectors; while the film plays, `ShutterEffect` keeps a weight w · m(r) of the previous
  output (`previewShutterWeight`: the lag Δt·w/(1−w) of the trail equals half the exported shutter time, at any
  preview frame rate; no trail in the sharp centre, full towards the sides). Paused or scrubbing: the image as is. An approximation (a trailing smear, not the centred
  blur of the export). Cost: one blend per frame.
- **Field of view**: the film is always shot with `CAMERA_FOV_DEG` = 50° vertical (`cameraSettings.ts`); the lens is not a setting
  (« Focale », `camera.focalMm`, 18–135 mm, 26 by default, was dropped as not useful to an ordinary person): a
  project saved with it opens without it, and `project.doc.focalRemoved` says so when it was not 26 mm. `FlyoverCanvas`
  creates the scene camera with this field of view, the marker's radius (`placeMarker`) is scaled by tan(fov / 2) / tan(25°)
  (so it keeps its size if the field of view ever changes), the film's framings read `TAN_HALF_FOV` (`filmCamera.ts`) and the
  audit camera (`filmAudit.ts`) and the offline tile plan (`offline/plan.ts`) use the same field of view. Audit:
  `filmAudit.test.ts` runs every preset × shot style, at the maximum lead room and bank too, once.
- Verified: unit tests (setting, sub-frame instants, trail weight, mask and sub-frame weights, slice sharing) and SwiftShader screenshots;
  inferred: the cost and the look on a real GPU (the manual checks of `docs/handbook/index.html`).
