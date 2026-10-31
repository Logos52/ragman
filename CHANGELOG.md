# Patch notes

Newest first. The public demo at logos52.github.io/ragman shows these under Patch notes in the top bar.

## 2026-10-31

- Data sync: the private app commits and pushes the data repo about 20 seconds after the last save, so the layout follows you to another machine. The footer shows SYNCED with the time, PUSHING, PUSH FAILED with a retry, or CONFLICT when a pull needs doing by hand. When a pull brings a layout change from the other machine, the footer shows NEWER LAYOUT · RELOAD and saves are refused until the page reloads, so the old copy in the page cannot write over the new one. The public demo does not sync.

## 2026-10-30

- Public demo: the app now publishes itself to logos52.github.io/ragman on every push, with a demo inventory shaped like the real one (same counts, footprints, loadouts and tasks) but with made-up names, generic colours and no photos.
- Patch notes: this list, opened from the top bar.
- Verify all: one button in the stash header ticks every item in one undo step. Once nothing is left it reads Unverify all.
- Estimated weights: a weight can be marked as a guesstimate. Bag headers, the footer and the card then show a ~ and a count of estimates.

## 2026-10-29

- Clothing tiles show the product photo instead of a rendered icon.
- Furniture never nests: a chair or a drawer unit is refused by every container and lives only in a stash.
- Polish pass: drag ghost and target tints, pin and lock chips, small-tile name rule, 16 px window gutters, phone tab bar, tooltip placement, loading skeletons, empty states.
- Retained stash grids: switching location or opening the Archive takes one frame instead of rebuilding the grid.

## 2026-10-28

- First build of the Inventory app: the placement engine, Gear and Tasks screens, right-click menus, Inspect windows, drag and drop with rotation, containers inside containers, loadouts, sort, undo, stacks, pin and lock, Quick Use, tasks with auto objectives.
