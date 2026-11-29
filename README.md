# THE BACKROOMS — Levels 0–2 (sandbox)

A browser first-person liminal exploration sandbox. Three.js, procedural
geometry and textures, WebAudio. No build step, no extra libraries.

This build is **exploration only**. No story, notes, acts, or hostiles except
the Pit Arm that reaches from floor holes. Ready for a new narrative on top.

## Run

ES modules need `http://` (not `file://`):

```bash
cd backrooms
npx serve .
# or
python -m http.server 8080
```

Open the printed URL. **NEW GAME**, then click the view to lock the mouse.

Offline: `vendor/` is included (Three.js r160). No CDN required for the engine.

Add `?debug=1` to the URL for a small debug HUD (zone, level, chunk).
Add `?seed=12345` so **NEW GAME** uses that seed.

Saves use localStorage key `backrooms_save_v1` with payload `version: 4`.
Older saves still load; missing `levelId` is treated as Level 0.

## Controls

| Key | Action |
|---|---|
| `W A S D` | Move |
| Mouse | Look |
| `Shift` | Sprint |
| `C` | Crouch |
| `E` | Pick up a battery, or ride an elevator |
| `F` | Flashlight |
| `V` | Camcorder |
| `Tab` | Inventory |
| `M` | Map |
| `Esc` | Pause (closes inventory / map first) |
| `N` | Noclip fly. Space up, Ctrl down, Shift faster |

## What is here

Walk the maze. Zones still change the halls on **Level 0** (Lights-Out, Manila,
Pillar Hall, Tight Halls, Pit Pockets, Utility). Elevators are set into a wall near spawn and go to
**Level 1** (warehouse) and **Level 2** (pipes). Step inside and press `E`.
The doors close, then you arrive outside the cab on the other floor. Walking
past one does not change floors. Every level links to the other two. Floor
holes in Pit Pockets can grab you. Batteries refill the flashlight. Record if
you want.

Chairs, desks, sofas, shelves, lamps, boxes, screens, and appliances are Kenney models (CC0), each in a few colors. Dead plants are the same pots darkened.
You cannot walk through them. A missing model file falls back to a plain box.
Packs: Furniture Kit, Mini Arcade, Factory Kit — https://kenney.nl

## Graphics

Mono-yellow Level 0: chevron wallpaper, moist yellow carpet, T-bar acoustic
ceiling, recessed fluorescent **grid**. Rooms keep a scatter of furniture along the walls, and the same mesh shows up in mustard, olive, and dark finishes. **Lights-Out** pockets (~2×2 chunks): tighter
halls, sagging 2.15–2.45 m ceilings, dead fixtures, puddles, mold.
**Manila Room**: one tall (~5.5 m) pale hall, dry, table. **Pillar Hall**:
warehouse floor, ~7.5 m ceiling, column grid, dry. **Tight Halls**: 1-cell
corridors, ~2.1 m ceiling, dripping puddles. **Pit Pockets**: lobby rooms with
holes in the carpet. Linger and an arm reaches. Back away. **Utility**:
grey-green service halls, mixed 2.2 / 3.2 m ceilings, pipes, a standing-water
trench you walk through, loud buzz.
Yellow fog/fill so the maze recedes into yellow, not black.
Working fluorescents bake fill onto walls and carpet. Flashlight is the
personal punch in dark pockets. Shadows off.

Default audio is fluorescent **hum-buzz** (60/120 Hz + high whine).

## Voice

Drop files at `assets/voice/<id>.mp3` and register them in
`src/audio/VoiceSystem.js` (`VOICE_LINES`). Missing files fail silently.
The registry ships empty. These ids are already spoken and no-op until
you register them: `zone:<zoneId>` on zone enter, `pocket-linger` the
first time a pit pocket reaches, `pickup:battery` on battery pickup.

## Performance

- 3×3 chunk stream, at most one chunk meshed per frame
- Chunk meshes build on a module worker when the browser allows it, and on the main thread if that worker fails
- Generated chunk data is kept for a 7×7 around you (Chebyshev radius 3), including anything still loaded or waiting to mesh
- `?debug=1` also shows floor-cell count, pending chunks, cached chunks, and mesh compute/upload milliseconds
- Camcorder grain is low-res and throttled (~10 Hz)

## Architecture

```
src/
  core/            Random, EventBus, PlayerController
  world/           LevelGenerator, ChunkMesher, Materials, World, Zones, Levels
  entities/        Entity, PitArm
  systems/         Flashlight, Camcorder, Inventory, Interactables,
                   MapSystem, SaveSystem, Settings
  audio/           AudioSystem, VoiceSystem
  ui/              UIController
  main.js          Loop + wiring
```

Sandbox leftovers: no bundled voice mp3s; no story.
