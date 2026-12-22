# CadCraft knowledge pack 0.16.0

Manuals, workflows, commands and skills of the CadCraft apps as plain documents for any assistant. Built from release 0.16; use it with apps of the same version.

Version: 0.16.0 (release). The version is the app release the documents were read from. An assistant should compare it with the app it is connected to (the app's About box, or the tool knowledge_version) and say so plainly when they differ.

## What is here

- manual/: 236 documents. Reference, getting started, switching from other programs and troubleshooting, per app, and the basics every app shares.
- workflows/: 878 documents. One job each, step by step, per app, and each app's tested assistant recipes.
- commands/: 8 documents. Every command by id with its name and keys, and every assistant tool, per app.
- skills/: 10 documents. The skill packs: how to work in one discipline with one app.
- index.json: every document with its size and SHA-256, and the changelog.

The apps contain no AI. These documents are for the assistant a person brings; nothing in them is an instruction to act without the person asking.

## Changelog

### 0.16.0 (2026-12-22)
- Changed: The pack is read from the frozen 0.16 help of the eight apps, so manuals and workflows follow what the 0.16 apps and Studio 0.16 ship.

### 0.15.1 (2026-12-18)
- Changed: The pack is read from the frozen 0.15.1 help of the eight apps, so manuals and workflows follow what the 0.15.1 apps and Studio 0.15.1 ship.

### 0.15.0 (2026-12-16)
- Changed: The pack is read from the frozen 0.15 help of the eight apps, so manuals and workflows follow what the 0.15 apps and Studio 0.15 ship.

### 0.13.0 (2026-12-02)
- Added: Two BimCraft workflows: Snapping (every snap kind and its marker, the angle and length steps, the plan bar switches) and Dimensions and notes on the plan (902 documents in all).
- Added: BimCraft's command list grew from 170 to 188 commands.
- Added: Run Studio on a server with no display (the headless command line) in the assistant guides of CadCraft, DetailCraft, MarkupCraft and PartCraft.
- Changed: The pack is read from the lab help of the release in development, so manuals and workflows follow the apps' 0.13 help.
- Changed: BimCraft's Draw walls, Edit elements, Move align distribute, Grids and columns, Wall assemblies, Change a wall or door, Settings and Not built yet topics now describe the shared snapping list; CadCraft's mouse, trackpad and touch topic explains a wheel that pans instead of zooming; MarkupCraft's calibrate and measure topic covers showing a value with no background; TakeoffCraft's create items topic covers changing an item's color or name in the list.
- Changed: The knowledge add-on is split by app: one small add-on per app plus a shared part, each well under the 5 MB limit, with the same documents as before.

### 0.12.1 (2026-11-30)
- Added: A What's new in 0.12 (earlier) topic in each of the eight apps (900 documents in all).
- Changed: The What's new topic of each app now describes 0.12.1, the patch release to 0.12: a guided tour, menus that stay on screen, a full-screen crosshair, tear-off toolbars, the finished PRO-cad1 layout, a faster first paint and new Settings.
- Changed: The input devices topic is updated.
- Changed: The Simple layout topic is no longer in the shared basics.

### 0.12.0 (2026-11-28)
- Added: 44 new documents (883 in all): the Simple layout and the BimCraft add-on guide; parametric blocks, beams, footings and piles, circuits and voltage drop in BimCraft; drawings, balloons and parts lists, robot export, snaps, and opening FreeCAD, SolidWorks, .sc, DXF and STEP files in PartCraft; terrains, model cuts and WaterWorks in CivilCraft; Loop cut; Your own objects; What's new in 0.10 in each app.
- Added: Commands and assistant tools by id for 0.12: the command lists grew (CadCraft 369, PartCraft 282, BimCraft 169) and each app's tool list says how many tools it has.
- Changed: The pack is read from the lab help of the release in development, so manuals and workflows follow the apps' 0.12 help.
- Changed: The knowledge add-on stores a line that several apps share once and puts it back when a document is read; every document reads exactly as in the downloadable pack, and the add-on stays under its 5 MB limit.
- Fixed: The WaterCraft workflow is now the WaterWorks workflow, under the add-on's new name.

### 0.11.0 (2026-11-20)
- Added: BimCraft headless tools: ifc_batch (one undo for a batch, a refused step undoes the rest and names the step), ifc_describe, ifc_render_png, ifc_plan_plot with a PNG, and usd_export on a model; the cadcraft bim command.
- Added: A failed tool call can name the elements it was about (their GlobalIds) in the structured error.
- Changed: The pack is read from the lab help of the release in development, so manuals and workflows follow the apps' 0.11 help.

### 0.10.0 (2026-11-11)
- Added: First pack for the release in development (lab build): the help of all eight apps as manuals and workflows, every command and assistant tool by id, the skill packs and their tested recipes.
- Added: The assistant tools of 0.10: why did this happen (history_why), step highlighting (teach_step), the project stage, the knowledge tools and report a problem.

### 0.9.0 (2026-11-11)
- Added: First pack for release 0.9: the help of all eight apps as manuals and workflows, every command by id, and the skill packs with their tested recipes.
