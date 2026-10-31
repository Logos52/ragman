# Ragman

An EFT inspired inventory management system.

Ragman is a personal catalog of everything you own, laid out like the Escape from Tarkov inventory screen: the person with equipped slots on the left, carried containers in the middle, the Stash grid on the right. It exists to give a bird's-eye view of every item so nothing is wasted or bought twice, and to make packing for a trip feel like building a loadout.

Named after the Tarkov trader who sells clothing and gear. On screen the app is called "Inventory".

## Layout of this repo

| Path | Holds |
| --- | --- |
| `schema/inventory.schema.json` | the formal schema for `inventory.json` |
| `data/demo/` | demo data for the public build, pre-approved items only |
| `docs/` | the PRD and design notes |
| `src/` | the app: `model/` (types, store contract, engine, persistence), `ui/` (screens, drag, menus, windows), `styles/` (tokens, fonts) |
| `scripts/` | `serve.mjs` (production server), `shots.mjs` (Playwright proof), `icon-fit.py`, `link-grok.py`, `import_export.py` |
| `refs/` | local screenshots and references, gitignored |

The real inventory lives in the private `ragman-data` repo and is never committed here.

## Running it

Needs Node 22 and a clone of the private `ragman-data` repo beside this one (`../ragman-data`, or set `RAGMAN_DATA`).

```
npm install
npm run dev          # http://localhost:5173, serves ../ragman-data at /data/*, saves in place
npm run build && npm run serve   # production build with the same data endpoints
npm run build:public # public demo build (bundles data/demo, edits reset on reload)
npm test             # engine, store, real-data and UI-rule tests
npm run typecheck
npm run shots        # Playwright proof: refs/proof/*.png at 1440 and 390, perf.json, tests.txt
```

The dev and production servers refuse any path containing `prices` or `..`, and only `inventory.json`, `images/*` and `sync` are reachable. Every mutation is in memory; the file is written in the background and the footer badge shows the save state.

Both servers also commit and push the data repo, so the layout follows you between machines. At startup they commit any uncommitted changes, pull with rebase and push. After each save they wait for a quiet period, then do the same again. Files whose name contains `prices`, and leftover `.tmp` files, are never staged, and nothing is ever force-pushed.

| Variable | Default | Meaning |
| --- | --- | --- |
| `RAGMAN_DATA` | `../ragman-data` | the data folder |
| `RAGMAN_SYNC` | on | `0` turns the commit and push off |
| `RAGMAN_SYNC_DELAY_MS` | `20000` | quiet time after the last save before a sync |

Sync is off, with one line in the server log saying why, when `RAGMAN_SYNC=0`, when the data folder is not the top of a git repo, or when its branch has no upstream. The footer shows the sync state right of the save badge:

| Footer | Meaning |
| --- | --- |
| nothing | sync is off, or a sync is waiting for the quiet period |
| `SYNCED 12:04` | the last sync finished at that local time |
| `PUSHING` | a sync is running |
| `PUSH FAILED · RETRY` | git failed (no network, push rejected); the commit stays local, and the next save or RETRY tries again |
| `CONFLICT · PULL BY HAND` | the pull hit a conflict; the rebase was undone and automatic syncs stop. Pull in the data folder by hand, then restart the server and reload the page |
| `NEWER LAYOUT · RELOAD` | a pull brought a change to `inventory.json` from the other machine. The server refuses this page's saves until it reloads, so the page cannot write its old copy over that change. RELOAD reloads the page; changes made since the pull are lost |

Data helpers, run from this folder with `python -I`:

- `scripts/link-grok.py ../ragman-data` links `images/grok/<slug>.*` files to items (`images.grok`); files whose name is not the slug are listed in the script by hand.
- `scripts/icon-fit.py <slug> <image> --footprint WxH --data ../ragman-data` cuts the background, fits the art to the footprint canvas and sets `images.icon`; see `docs/icons.md`.

See `docs/DESIGN.md` for the look ("Departures") and `docs/ARCHITECTURE.md` for the engine rules, slot rules, sort modes and the EFT inventory fields.

## License and affiliation

Ragman is licensed under the GNU Affero General Public License v3.0; see `LICENSE`. The author holds the copyright and may offer other licenses separately. Outside code contributions are not accepted yet; see `CONTRIBUTING.md`.

Ragman is a fan-made personal tool inspired by the inventory screen of Escape from Tarkov. It is not affiliated with, endorsed by, or connected to Battlestate Games, and it contains none of the game's assets, icons, fonts or artwork.

## Principles

- Nothing is guessed. A value with no source stays blank.
- No prices, no buying decisions.
- Status describes use, never purchase.
- Snappy like a video game. No interaction waits on the network.
- Layout very close to EFT, slightly brighter palette.
