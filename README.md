# Wild Arms 2 - Filgaia Toolkit

Interactive browser viewers for Wild Arms 2 (USA) data. Everything runs
locally in the browser; nothing is uploaded to a server.

[Live Demo](https://haeretici.github.io/wa2/)

## Disclaimer

Wild Arms and Wild Arms 2, including all related names, characters, models,
textures, music, game data, and other intellectual property, are the property of
Sony Interactive Entertainment Inc. and Media.Vision Inc., or their respective
owners.

This is an unofficial, non-commercial fan project for research, preservation,
and educational purposes. It is not affiliated with, sponsored by, endorsed by,
or approved by Sony Interactive Entertainment Inc., Media.Vision Inc., or any
of their subsidiaries or affiliates. No game disc images are included or
distributed by this project; users must supply their own legally owned copy of
the game. All trademarks and copyrights remain with their respective owners.

## Run

Serve this folder with any static web server. For example, from this folder:

```sh
php -S 127.0.0.1:8080 -t .
```

Then open `http://127.0.0.1:8080/`. The landing page links all apps:

- **World Map** — `http://127.0.0.1:8080/map/`
- **Stages** — `http://127.0.0.1:8080/stages/`
- **Models** — `http://127.0.0.1:8080/models/`
- **Monster Album** — `http://127.0.0.1:8080/album/`
- **Character Guide** — `http://127.0.0.1:8080/characters/`
- **Patches** — `http://127.0.0.1:8080/patches/`

The viewers load Three.js from a CDN, and the patches page loads optional custom
fonts from Google Fonts, so the browser needs internet access for those modules.
Use the tool dropdown in the left header (`js/app-nav.js`) to jump between the
apps; add future pages to `APP_PAGES` there.

## Loading data

All apps look for their models in the same order:

1. **Shared `assets/` folder** — static files under `assets/wa2/` are used
   directly when present. The world-map app reads
   `assets/wa2/models/worldmap_filgaia_1.glb` and
   `assets/wa2/models/worldmap_filgaia_2.glb`; the models app and the monster
   album read `assets/wa2/manifest.json` and the GLBs under
   `assets/wa2/models/`. If `assets/wa2/` is absent, the apps continue to the
   local browser sources below.
2. **IndexedDB cache** — the extracted GLBs and manifest already cached in
   this browser are loaded from local storage.
3. **IndexedDB disc image** — if a Wild Arms 2 `.bin` was saved by any app on
   the same site, it is parsed once in the browser to rebuild and cache the
   world maps, stages, and battle models together.
4. **Disc upload** — otherwise, the app opens a drop/upload dialog asking for
   a Wild Arms 2 disc image.

### Importing a disc image

Drop the game `.bin` into the dialog, or click the drop area to choose it with a
normal file picker. Raw `MODE2/2352` images and cooked 2048-byte ISO images are
supported, from either Disc 1 or Disc 2 (both discs carry the same shared world
map, stage, and battle archives).

The disc image is stored in IndexedDB first, under the shared `wa2_shared`
database (`models`, `manifests`, `disc`, and `meta` stores), so other apps on
the same site do not have to ask for it again. Every app uses the same parser,
which runs entirely in your browser and reads `EXE/WILDARM2.EXE`,
`BTL/BATL.BIN`, `STG/STGMAP.BIN`, `STG/OUTMAP.BIN`, and `STG/STGEVT.BIN`. A
single run builds both world maps (terrain, textures, town and landmark props,
and field-search item markers), every stage room, and all BATL models with
their textures and animations, then caches every GLB plus the manifest. Opening
another app reuses that cache without parsing again.

The parser version is saved in IndexedDB with the manifest. When the app code
uses a newer parser version than the cached data, an `Update` button appears in
the bottom-right corner; clicking it reruns the parser from the saved disc
image (or asks for a disc image when none is cached).

Clearing this site's browser data removes the cached disc and models and brings
the import dialog back.

## Shared controls

All three viewers share the same camera controls and model-viewer display
options.

| Control | Behaviour |
| :--- | :--- |
| `Orbit` / `Pan` | Sets what a left-drag does. Shift+left-drag always pans. Wheel still zooms. |
| `W` / `A` / `S` / `D`, `Q` / `E` | Pans the view; hold `Shift` to move faster. |
| `Top` / `T` | Snaps the camera to look straight down. |
| `Front` / `F` | Snaps the camera to the front view. |
| `Reset` / `R` | Fits the whole map or the current model. |
| Orientation gizmo | Click an axis to look along it. |
| Right panel `Display` | Unlit, pixelated, wireframe, double-sided, grid floor, auto-rotate, camera-pivot look, keep-view, and background swatches. |

## World Map app (`map/`)

Shows both versions of the Filgaia world map — Normal (Disc 1) and Changed
(Disc 2) — together with named locations, field-search item spots, encounter
regions, and a coordinate probe.

### Left panel

| Control | Behaviour |
| :--- | :--- |
| `Normal · Disc 1` / `Changed · Disc 2` | Swaps the world-map model. The camera stays put while `Keep View on Model Change` is on (default). |
| Search box | Filters the list by name, nearest place, item description, zone, or formation. |
| `All` | Lists every named location, resolved item spot, and encounter region. |
| `Cities` | Lists the named locations only. |
| `Items` | Lists the Search System item spots only. |
| `Encounters` | Lists the land and sea encounter regions, sorted by nearest named area and region index. |
| `Cities` / `Items` / `Encounters` header | In `All`, folds or unfolds that group. |
| A list row | Frames the camera on that zone. An encounter row also highlights its whole region. Filtering never hides map geometry. |
| Hover the map | Ray-traces the terrain under the pointer and shows the raw `x/y/z`, the OUTMAP block, the nearest named spot, and the nearest free Slot 3 zone. |
| Click the map / `Pin` | Freezes the probe at that point and drops a pink pin marker. |
| `Unpin` / `Esc` | Releases the pin. `Esc` releases the pin before clearing the list selection. |
| `Grid 16` | Toggles 16-unit snapping. On by default; every retail zone is on that grid. |
| `Copy XYZ` / `Copy hex` | Copies `x=… y=… z=…` or the six little-endian `x/y/z` bytes. |

### Map data

`map/data/worldmap.json` drives the sidebar and markers. It carries the named
locations, the Search System reward spots, and the land/sea encounter regions
with each formation's share of that region's rolls. Both world maps share the
same zones and encounter tables, so one list drives either model.

Clicking an encounter region frames its box and draws a green translucent area
over every cell where it can roll. Its row shows the base chance, the possible
formations with their shares, and the number of distinct monsters (hover for
their names). A `no encounter` entry is a weighted field that spawns nothing
and rebuilds the meter. Some regions share one box in pairs; the row names the
partner so the shared highlight is not mistaken for two overlapping rolls.

The coordinate probe reports raw world coordinates (`x` east, `z` north,
`0..20480`). Values snap to `16` by default because every retail zone sits on
that grid; turn `Grid 16` off to read the exact ray hit. `Free zone N` is the
nearest zone whose object flags are `0` and that draws no prop or name.

## Stages app (`stages/`)

Explores one dungeon, town, or castle at a time. Rooms are grouped by their
retail area name (`Withered Ruins`, `Spiral Tower`, ...); rooms without an area
name (event-only rooms) are not listed. It needs only `assets/wa2/manifest.json`
(or the cached manifest) plus `models/data/room_encounters.json`,
`models/data/room_items.json`, and `stages/data/monster_index.json` (monster
name to Monster Album id).

| Area | Behaviour |
| :--- | :--- |
| Left list | Stages with room, item, and monster counts. The search box matches stage name, monster name, or item name; `With monsters` / `With items` filter the list. Opening a stage after searching for a monster lights that monster up. |
| 3D view | Every room of the stage in one scene, snapped together by door coordinates (below). `Whole stage` / `Room + neighbours` / `Room only` (`1` / `2` / `3`), `Spread` pulls rooms apart, and `Labels`, `Outlines`, `Items`, `Doors` toggle overlays. Click a room or an item marker to select it. Outlines are green for rooms with random encounters. |
| Room map | SVG graph of the rooms by BFS depth from a world-map exit. Solid edges are spatially aligned doorways, dashed edges are links only; nodes show `◆` item count, `⚔` fight rate, and `WM` for a world-map exit. |
| Right panel | Stage stats, the selected room's connections, items, and encounters, and tabs: `Overview` (world-map access, connected areas, layout note), `Monsters` (click to light up their rooms; `↗` opens the Album), `Encounters` (rooms with the same table share a pool), `Items` (click to fly to the chest), `Rooms`. |

### Room placement

Every room mesh uses the same compass (`+X` east, `+Z` north, `+Y` down), and a
door trigger in room A and the arrival point in room B name the same spot.
`stages/layout.js` snaps room B to `pos[A] + triggerA - triggerB`:

| Tier | Link | Used to place rooms |
| ---: | :--- | :--- |
| 1 | Both directions are single-destination zones and trigger and arrival agree within 512 units | yes |
| 2 | One direction has trigger and arrival coordinates | yes |
| 3 | The trigger zone leads to several rooms (elevators, warp pads) | no, graph edge only |
| 4 | No trigger coordinates (pitfalls, scripted warps) | no, graph edge only |

Rooms are placed best-first from the largest cluster of aligned rooms. Clusters
no aligned doorway reaches sit on a shelf east of the stage, labeled `Unaligned
rooms`. Cycles in the room graph can disagree by up to a few hundred units
(`Withered Ruins` rooms `#0018`-`#0020` and `#0023`-`#0024`), so a few rooms may
overlap; `Spread` separates them. Retail stores no per-room names, so rooms are
labeled by TOC index (`#0012`).

## Models app (`models/`)

Shows the Wild Arms 2 models: both Filgaia world maps, 3D stages, characters
and monsters, large / guardian models, and battle arenas. Characters, monsters,
arenas, and large models include their BATL animation clips, with timeline
playback and per-slot animation selection. 3D stages also show the placed
chests, crates, crest/duplicator chests, ARM chests, and room encounter tables
for that room.

### Left panel

| Control | Behaviour |
| :--- | :--- |
| Category tabs | `World Maps`, `3D Stages`, `Characters & Monsters`, `Large / Guardians`, `Battle Arenas`. |
| Search box | Filters by model id, TOC index, label, stage area name, placed chest/ARM item name, monster id, or alias name. |
| A list row | Loads that model and selects its first animation clip when present. Stages are labeled with their retail save-file area name (`<Area Name> (#XXXX)`) and list `Room Encounters`, `Room Items`, and clickable `Connected Rooms` in the right panel. Hovering or focusing a connected-room link highlights its trigger hitbox in the 3D stage. |
| `Prev` / `Next` | Steps through the filtered list. |

Stage items come from the room's `STGEVT` object records. Colored markers sit at
each placed item's Slot 3 zone coordinates: gold for chests, orange for crates,
cyan for crest chests, green for duplicator chests, and pink for ARM chests.
The right panel `Room Items` list names each reward and its zone; clicking a row
focuses the camera on that marker. Turn `Item Markers` off under `Display` to
hide the markers while keeping the list.

`Room Encounters` reads the room's 100-byte Slot 16 record. For rooms with a
non-negative gate it shows the base chance per encounter check (`meter / 2`
percent) and each formation's share of encounter rolls, including a
`no encounter` entry when an empty group id can roll. Slot weights are
normalised over the room's six 16-byte slots and each slot's 11 group-id fields
are uniform. Rooms with a negative gate (`-1`) or no weighted slots show `No
random encounters`. When a room carries multiple records or its deduplicated
mesh variants have different tables, each table is labeled with its TOC or
record index. The world-map encounter table lives in the Map app; this panel
uses the separate room Slot 16 export.

### Animation and model shortcuts

| Control | Behaviour |
| :--- | :--- |
| `Space` | Plays or pauses the selected animation. |
| `,` / `.` | Steps one animation frame backward or forward. |
| `←` / `→` | Selects the previous or next model in the current filter. |
| Right panel `Animations` | Rest pose or any animation slot; timeline scrubber, playback speed, and loop toggle. |
| `Reset Camera` | Refits the current model. |

## Monster Album app (`album/`)

Read-only viewer for the retail monster battle records. It follows the same
`356`-byte record fields as the custom monster editor, but it does not create,
edit, export, or patch monsters. `album/data/monsters.json` drives the monster
list and record cards; it is refreshed from
`projects/wa2/docs/data/monsters.json`, matching the 412 album entries by
`(monster_id, album_id, toc_index, slot)` and excluding the 12 playable actor
records and other non-album records.

### Left panel

| Control | Behaviour |
| :--- | :--- |
| Search box | Filters the retail monster list by name. |
| A list row | Shows that monster's model and battle record. |

### Viewer and record cards

The model viewer sits at the top of the page, above the record cards. It loads
the matching character model from the same manifest and IndexedDB cache as the
models app, with animation playback and the shared camera and display controls.

| Card | Contents |
| :--- | :--- |
| `Identity` | Name, monster id, album row, level, HP, gella, EXP, counter chance, TOC index, and a multipart pack indicator when loaded records share a TOC index across slots `34`/`35`/`36`. Slot `34` is the parent and slots `35`/`36` are parts; sibling buttons select the matching monster from the loaded album without another fetch. The counter note gives record byte `+269` and the `rand() % 100 < value` roll; counters only apply to eligible attacks (skill flags low nibble `4` and action scope `< 2`) and do not chain. |
| `Stats` | The nine core stats: `STR, VIT, SOR, RES, ATP, DFP, MGR, EVA, LCK`, plus the instant-death immunity badge. Insta-death immunity shows `Immune` or `Vulnerable` from record byte `+8` bit `0x01`: actor build ORs `0x10` into record byte `+9` (`actor+115`), forcing hit rate `0` against actions whose `action[8]` has bit `0x10` (Guillotine, Arcana 13, Demonangle) and turning `TurnUndead` into magic damage instead of instant KO. Immune monsters also carry an `Immune to insta-death` marker in the list. |
| `Rewards` | Drop item, drop rate, and steal item. |
| `Elements` | Attack, halved, resistant, absorbed, and weakness masks for the eight elements. |
| `Elemental reactions` | Record rules at `+296..+307` with rule index, previous/current masks decoded through the element bits, chosen stat, and percentage. After a matching elemental hit history a rule adds `base_stat * pct / 100` to the chosen stat delta (`prev_mask == 0` matches the current element only when `curr_mask` is non-zero). Rules that can never match (`curr_mask == 0`) or add zero (`pct == 0`) show an `Inert` badge and an explicit explanation. Records without rules show a neutral empty state. |
| `Skills` | All eight skill slots with skill class, elements, full scope labels, full hit-rate labels, and `hit_rate_spec` details: EVA/ARM/special formulas, level-difference tables `8`/`18`, LCK tables `10..17`, and the full visible `Slowdown`/`Speed Down` level-difference table for formula `9` (LCK and Lucky Word do not affect it). Supported support/buff/debuff/no-op/special formulas show `action.effect.summary`; `formula_supported: false` shows an explicit formula slot unlifted note without guessing. Statuses appear as visible badges with chance per bit and ailment/action-flag/status-flag category plus notes when present. A visible Defend badge appears only when a personal Defend skill applies: `Up P Defend` for `physical/ARM` (`flags & 3 == 0`), and `Up M Defend` for `Crest Sorcery` (`1`) with action category `0`/`1`/`8` (party target, battle flag 14 clear); `monster special` (`2`) gets no badge. Damage keeps neutral-target ranges for physical, magic, HP-scaled magic, and heal skills before elemental affinity/Defend; physical/magic variance is `1.00x-1.10x+1`, Defend halves `s1` before defense for category `0` regardless of class. |
| `AI rows` | Rows `0..7` (missing rows disabled) with condition id/text and notes for special conditions such as `0x08` (encounter type 2 and battle flag 37); row `commit_chance_pct` and `no_action_chance_pct`; per-slot raw chance, visible `effective_chance_pct`, targeting, and target mode; aggregated per-skill effective chances and slots when a skill appears in multiple slots; and a visible fallback row from `ai.fallback` (all 8 rows failed -> slot `0`, target mode `0`, with a graceful empty-skill state). A matching row can fail all slot rolls and fall through to later matching rows; only a committing action wins. |
| `Red Power / Skil Drain` | Hidden when `red_power` is empty. Lists each eligible entry (`skill_id`, slot, name, description) and the verified Skil Drain note: eligibility is skill flag `0x10` (`skill.flags & 0x10`), and Marivel's hit chance by LCK `0..4` is `20%, 25%, 33%, 50%, 100%` from hit_fn `17` (target EVA, LCK, and MGR ignored). |

The model viewer supports `Space` play/pause, `,` / `.` frame stepping,
`←` / `→` previous or next filtered monster, and `R` camera reset. The raw
record and animation-slot card from the editor is not shown.

## Character Guide app (`characters/`)

Build sheet and skill formula viewer for the eight playable character records
(`Ashley`, `Brad`, `Lilka`, `Tim`, `Kanon`, `Marivel`, `Anastasia`, `Lucied`).
`characters/data/characters.json` drives the page: character levels, skill
pool ranges, analyzed skill/action rows, items, ARM upgrades and Personal
Skills. The page follows the same model source and IndexedDB cache flow as the
Monster Album.

### Left panel and build cards

| Area | Behaviour |
| :--- | :--- |
| Character list | Selects a character; `←` / `→` step through the roster. |
| Profile | Saves multiple named builds per character in IndexedDB (`wa2_characters`): `New`, `Copy`, `Delete`, level 1–99, equipment, ARM upgrades, Personal Skill ranks and stat bonuses. Ashley's profile also has a **Transform into Knight Blazer / Revert to Ashley** toggle (saved in workspace state) that switches the displayed profile view to the transformed form without touching profile data. |
| Identity | Class, weapon category, skill pool range/stride, model TOC, base HP and default base LCK. In Knight Blazer form: form class, Force ability access (`Access`, Force Lv 4, 100 FP spent), form skill list, model TOC 334 and unchanged HP. |
| Equipment & build | Five equip slots filtered by the item table's equip-character mask and category bit. Gear traits show status wards, elemental halving and special effects. ARM characters choose Power/Hit/Bullet levels 1–10 per ARM (with All Lv 1 / All Lv 10). `Up P Attack` / `Up M Attack` ranks add `[0, 5, 10, 15]` to s1 for low flag bits `0`/`1`. Lilka's profile also has **Crest S** (`×1.5` magic damage on Crest Sorcery) and **Crest E** (`÷2` required FP on Crest Sorcery) flags saved per profile. |
| Stats & caps | For each stat: level base, item Δ, equipped value, editable bonus, and read-only final value capped to the game limit (STR..MGR `0..999`, EVA `0..100` with equipped clamp `0..99`, LCK `0..4`). Item modifiers apply to the level base stat using the retail signed 10-bit rules. In Knight Blazer form an extra column shows `floor(base × 80 / 100)` for STR, VIT, SOR, RES, ATP, DFP, MGR and EVA after equipment; HP and LCK are unchanged. |
| Target & affinity | Monster picker with a name/id text filter loads the Monster Album records and auto-fills target level, DFP, MGR, RES, EVA, LCK, VIT, monster id (Sleep exception) and per-element affinities (`weak ×3`, `halved`, `null`, `absorb`, averaging multi-element hits). All fields remain editable for manual overrides; `+2046`, party gella, defending toggle and a manual affinity override are also available. Saved in IndexedDB with the workspace. |
| Base attack | Normal Attack (skill 232, action 0) with a Power Charge stack input (`0..255`): formula `0x1E`, power 2, hit `100 − target EVA`. A stack above 0 switches to Series Attack (skill 212, action 147, hit `100%`) and applies the retail charge bonus (`+150%` of the post-defense delta per stack, truncating toward zero) before variance, affinity and target Defend. Hidden in Knight Blazer form. |
| Profile comparison | Summary of every saved profile's final stats plus a normal attack + skill × profile damage/heal/drain matrix using the shared target settings. Profile names are clickable. In Knight Blazer form the columns include the form stat bonus and use the form skill rows instead of normal skills/base attack. |

### Skills, formulas and non-damage spells

Every skill card shows the engine class, elements, scope, current hit chance,
formula slot, computed damage/heal range, substituted formula lines and any
retail quirk. Physical/magic variance (`1.00×–1.10×+1`) applies only to action
subtype 0; heals skip variance; Defend halves s1 before defense for subtype 0.
Formula slots that are not lifted are marked and never inferred. Target tags
keep the retail split: **Group** hits every monster of the same type in the
selected enemy group, while **All** hits every enemy group. Every skill card
also shows the **FP required** from the skill record (`+4`, tenths of FP):
ordinary skills require that threshold but do not spend it; Force abilities
show their Force-level cost (25/50/75/100 FP, spent). Lilka's Crest E flag
halves the required FP shown on her Crest Sorcery cards, while Crest S adds
`×1.5` to magic damage raw power before defense.

Hit-rate blocks show the full table with the current profile/target row
highlighted:

- Level-difference tables `8`, `9` and `18` (`attacker level − target level`);
  formula `9` (Slowdown, Speed Down, Armor Down, Irresist, Esc Down, Def Down,
  Power Seal, Dispel) ignores LCK and Lucky Word.
- LCK difference table `12`/`21` (`target LCK − attacker LCK + 4`), including
  Sleep's `0%` exception for target monster ids `348`/`466`.
- Attacker LCK self tables `15`/`17` (Guillotine, Arcana 13, Skil Drain).
- ARM hit curve `7` (`base hit + 2 × (hit Lv − 1)`).

Status cards list each action status bit with category, Stage-1 chance
(`action[19]`), exact Stage-2 PS block rates (`24% / 49% / 74%` by rank),
PS-table bugs (Vile Poison has no PS row; Nightmare has no PS row), Stage-3
gear wards and active-flag guards. The reference card lists status/action-flag
bits 0–27 with readable names and effects (no raw bit masks or flag addresses),
and the Personal Skills table lists all 26 active Personal Skills.
Special formulas handled explicitly include ARM `0x2C`, AM Cluster `0x2F`,
Kanon's STR-scaled `0x22`, Erg Phasor `0x2A`, Life Drain `0x4E`, Canceller
`0x7F`, GellaCrazy `0x37`, TurnUndead `0x49`, Drain/Revive/Full Heal,
Guillotine/Arcana 13/Demonangle instant KO, and the support buff/debuff rows.

The model viewer supports `Space` play/pause, `,` / `.` frame stepping,
`←` / `→` character switching, and `R` camera reset.

### Knight Blazer form (Ashley)

Ashley's profile includes the **Transform into Knight Blazer / Revert to
Ashley** toggle. It changes only the displayed view for that profile (identity,
stats bonus column, skill list, comparison and form notes); equipment, level,
bonuses and saved profiles are shared and the toggle state is saved in the
workspace. The former `characters/knight-blazer.html` URL redirects to
`characters/index.html#character=0`.

| Area | Behaviour |
| :--- | :--- |
| Access | Ashley's Gun Warrior Force ability `Access` (skill 135, Force Lv 4, 100 FP spent); Last Burst reverts to normal form. |
| Model | Transforming loads `character_0334` (`(Ashley) 4`, TOC 334) in the 3D viewer; reverting reloads Ashley's `character_0314` (TOC 314). |
| Form stats | Adds `floor(base × 80 / 100)` of the level base stat to STR, VIT, SOR, RES, ATP, DFP, MGR and EVA after equipment; HP and LCK are unchanged. |
| Form skills | Hot Fencer (`126`/`128`, formula `0x1E`, power 4, 4 FP), Mad Lucied (`80`, `0x1E`, power 6, 4 FP), Gun Blaze (`129`, `0x1E`, Fire, power 8, 25 FP), Banisher (`127`/`130`, formula `0x65`, power 20, all targets, 50 FP, subtype 1) and Last Burst (`131`, formula `0x66`, power 30, 99 FP, sets user HP to 1 and FP to 0). Each card shows the required FP threshold, 100% flat hit check, range and formula lines against the current target. |

## Patches app (`patches/`)

Applies translation and optional gameplay patches to user-supplied Wild Arms 2
(USA) disc images in the browser and downloads the patched images. The static
patch manifests are included under `patches/*/patches.txt` (copies of
`projects/wa2/patches/translation-*/patches.txt`,
`projects/wa2/patches/up-hp-retro/patches.txt`, and
`projects/wa2/patches/ps-skill-reset*/patches.txt`). The optional Custom Font
renderer (`patches/custom-font.js`) is included in the browser; no game data or
disc images are distributed.

| Area | Behaviour |
| :--- | :--- |
| Patch choice | Radio options for **Portuguese translation (`pt/1.8.2`)** and **English translation (`en/v3`)**. Both patch `STG/STGEVT.BIN`, so only one can be selected. `translation-en-v3` replaces the superseded public English bundle. |
| Optional patches | **Up HP retrospective (`up-hp/2.0`)** applies `up-hp-retro`. **PS Skill Reset (`ps-skill-reset/1.2`, or `ps-skill-reset-pt/1.2` with Portuguese translation selected)** requires Up HP retrospective and applies `ps-skill-reset` / `ps-skill-reset-pt` alongside `up-hp-retro`. **Custom Font** has a `None` default and a curated list of open-source Google Fonts grouped by style; selecting a font shows weight and size controls plus a four-line canvas preview rendered with the 8×12 in-game glyphs. |
| Custom Font patch | With a font selected, the browser renders the font into the `SYS/SY0.BIN` section 1 glyph atlas (offset `0x01B00`, size `0x04180`, decoded page `0x8000`) and recompresses it in place with LZSS. The weight selector offers the weights available from Google Fonts for the selected font (defaulting to the catalog weight), and the size selector offers `Auto` or explicit `8..16` px values. For **None** or the **English translation** it replaces the English printable ASCII bands except code `0x40`, which keeps the retail symbol (not `@`); with **Portuguese translation** it replaces ASCII (again preserving `0x40`) and the 26 accented Portuguese glyphs (`0xA0..0xB9`, clearing `0xA0..0xBF`) from the selected font instead of the translation's built-in accented bitmap. The pristine US `SYS/SY0.BIN` checksum is verified before patching. The selected font's CSS/font files are fetched from Google Fonts, so internet access is required when a custom font is selected. |
| Notes | The **Notes** panel links to `patches/notes_en.html`, which fetches `patches/translation-en-v3/corrections.csv` and displays the changed English `en/v1 -> en/v3` correction records grouped into sections/categories (omitting lines identical between `en/v1` and `en/v3`), with Japanese reference, initial English, final English, and disposition notes. The same CSV is downloadable from the panel. |
| Drop zone | Drop one or both discs at once, or drop one after another. Click to use a file picker. Accepts raw `MODE2/2352` `.bin`/`.img` images and cooked 2048 `.iso` images from Disc 1 or Disc 2. |
| Apply and download | Every original byte in the patch is verified against the dropped image before patching. On success the patched image downloads automatically and stays available in **Patched images**. Raw `.bin` downloads also include a matching `.cue` button. |
| EDC/ECC | Raw `MODE2/2352` sectors touched by the patch get regenerated EDC/ECC (`patches/psx_edc.js`). Cooked 2048 `.iso` edits are plain byte edits and need no checksum rewrite. |

Patching happens locally in the browser; nothing is uploaded. A wrong region,
wrong revision, or already-patched image is rejected by the byte check. The
`.cue` sheet itself is not patched; keep the original cue or use the generated
cue with the patched `.bin`.
