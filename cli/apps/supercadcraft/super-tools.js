// SPDX-License-Identifier: Apache-2.0
/**
 * super-tools.js — every tool of the eight apps as one catalog (SC.2 items 4 and 5). DOM-free; Node-tested.
 *
 * The tools are the apps' own commands: each app's input registry (`input-<slug>.js` COMMANDS, the one list the shell's key,
 * menu and mouse engine runs on) with its label from the app's `lang/en.json` (`input.cmd.<id>`). Nothing is copied: a tool
 * added to an app's registry shows up here. Which tool set (workspace) lists which app groups is SETS below, the first
 * mapping — the owner and the app owners refine it. Running a tool is SC.4's mount adapter; here a click only reports.
 *
 * "Needs" (what greys a tool out, with the reason) is derived here for now: the app's views by default, the 3D views for
 * camera/solid tools, a selection for the tools that act on one. The plan is for each registry to carry a `needs` field
 * (SC.2 item 4: "propose the field"); until an app owner adds it, needsFor() is the one place that says it.
 */

import { appModule, fetchUrl } from './super-paths.js';

export const APPS = ['cadcraft', 'bimcraft', 'modelcraft', 'markupcraft', 'takeoffcraft', 'civilcraft', 'detailcraft', 'partcraft'];

/** Which groups of which app each tool set lists. Owner 2026-10-24: the workspaces ARE the way to the engines, by trade — Layout = CivilCraft;
 *  Build = CadCraft, BimCraft, DetailCraft; Model = ModelCraft, PartCraft; Report and price = MarkupCraft, TakeoffCraft; Finalize and export =
 *  no engine of its own: the sheets, plot sets and every app's exporters. (Supersedes the first mapping in docs/SUPERCADCRAFT-PLAN.md.) */
export const SETS = {
  build:    [['cadcraft', ['draw', 'modify', 'annotate', 'blocks', 'layers', 'parametric', '3d']], ['bimcraft', ['model', 'show']], ['detailcraft', ['place', 'connect']]],
  model:    [['modelcraft', ['draw', 'modify', 'organize', 'camera']], ['partcraft', ['sketch', 'features', 'form', 'assembly', 'generative', 'simulation', 'manufacture']]],
  report:   [['markupcraft', ['draw', 'annotate', 'revise', 'measure', 'review', 'pages']], ['takeoffcraft', ['takeoff', 'scale', 'items', 'markup']]],
  finalize: [['cadcraft', ['sheets']], ['markupcraft', ['annotate']], ['takeoffcraft', ['export']], ['modelcraft', ['export']],
             ['partcraft', ['export', 'drawing', 'illustrate']], ['civilcraft', ['export']], ['detailcraft', ['output']]],
  // Layout and landscape (owner 2026-11-07: one workspace; was Layout + the 0.8 LA.1 Landscape set): CivilCraft's site design, Landscape group (plants, beds,
  // paving, steps, walls, grading, irrigation, schedules, sheets), Surfaces, GIS and View; CadCraft's drawing, annotation, blocks, layers and sheets;
  // BimCraft's model (site, terrain, pads, paving, stairs); ModelCraft's draw and modify. LAST in this list on purpose: a tool's `set` is the FIRST
  // set that lists its group, so Build and Model keep theirs; `sets` (all of them) is what this panel lists.
  layout:   [['civilcraft', ['design', 'landscape', 'surface', 'gis', 'view']], ['cadcraft', ['draw', 'modify', 'annotate', 'blocks', 'layers', 'sheets']],
             ['bimcraft', ['model']], ['modelcraft', ['draw', 'modify']]],
};
/** Which engines each workspace shows (its main area's views), in order: the same mapping. Only the Home/Workflow cards read it; Finalize
 *  has no engine of its own, so its badges are the apps whose exporters its tool set curates. */
export const WORKSPACE_APPS = {
  layout: ['civilcraft', 'cadcraft', 'bimcraft', 'modelcraft'], build: ['cadcraft', 'bimcraft', 'detailcraft'], model: ['modelcraft', 'partcraft'],
  report: ['markupcraft', 'takeoffcraft'], finalize: SETS.finalize.map(([app]) => app) /* the apps whose exporters the Finalize set curates */,
};

/** The panel each app's tools act on: the app's own panel (its 3D, its sheets and its drawing are inside it). */
export const APP_VIEWS = {
  cadcraft: ['cad'], bimcraft: ['bim'], modelcraft: ['model'], markupcraft: ['markup'], takeoffcraft: ['takeoff'],
  civilcraft: ['civil'], detailcraft: ['detail'], partcraft: ['part'],
};
const FREE_GROUPS = new Set(['file', 'export', 'app', 'workspace', 'output', 'sheets']);
const SELECTION = /(^|[.-])(delete|erase|cut|copy|move|rotate|scale|mirror|offset|trim|extend|fillet|chamfer|array|explode|group|duplicate|flip|stretch|align|break|join)([.-]|$)/;

/** @returns {{views?: string[], selection?: true}|null} null = works anywhere */
export function needsFor(app, cmd) {
  const id = String(cmd.id || ''), group = String(cmd.group || '');
  const needs = {};
  const tail = group && id.startsWith(group + '.') ? id.slice(group.length + 1) : id;   // 'scale.calibrate' is TakeoffCraft's Scale group, not the Scale command
  // the wall tools (wall.offset, wall.boxstretch, wall.alignlock ...) pick their own wall: no selection needed first
  if (SELECTION.test(tail) && group !== 'file' && !id.startsWith('wall.')) needs.selection = true;
  if (!FREE_GROUPS.has(group)) needs.views = APP_VIEWS[app] || [];
  return needs.views || needs.selection ? needs : null;
}

/** The set a tool is listed in (the first that lists its group), or null (found by Ctrl K all the same). */
export function setOf(app, group) {
  return setsOf(app, group)[0] || null;
}
/** Every set that lists the group (Landscape shares groups with Layout, Build and Model). */
export function setsOf(app, group) {
  return Object.entries(SETS).filter(([, lists]) => lists.some(([a, groups]) => a === app && groups.includes(group))).map(([ws]) => ws);
}

/**
 * Build the catalog. `load(slug)` → {commands, groups, labels} (the registry's COMMANDS and GROUPS, the app's en.json).
 * An app whose registry fails to load is skipped and reported in `failed`.
 */
export async function loadCatalog(load) {
  const tools = [], failed = [];
  await Promise.all(APPS.map(async app => {
    try {
      const { commands, labels } = await load(app);
      for (const c of commands) {
        if (!c || typeof c.id !== 'string') continue;
        tools.push({ key: app + ':' + c.id, app, id: c.id, group: c.group || '', icon: c.icon || '', sel: c.sel || '', keys: c.defKeys || [],
          label: (labels && labels[c.label]) || c.id, set: setOf(app, c.group), sets: setsOf(app, c.group), needs: needsFor(app, c),
          ...(c.draw ? { draw: true } : {}) });   // draw: the app's own flag for a command that works in its drawing mode (BimCraft's plan; BK.3 super-front.js gets the plan up first)
      }
    } catch (e) { failed.push({ app, error: String(e && e.message || e) }); }
  }));
  tools.sort((a, b) => APPS.indexOf(a.app) - APPS.indexOf(b.app));
  return { tools, failed };
}

/**
 * Browser loader: the registry module of an app's dev build and its words in the page's language. The language is the page's own
 * (#cc-lang's chain, chosen on the server): each app's file for that locale is laid over its English, so a tool is named in the
 * person's language wherever the app has a translation.
 */
export function browserLoader() {
  let chain = ['en'];
  try { chain = JSON.parse(document.getElementById('cc-lang').textContent).chain || ['en']; } catch { /* English */ }
  const order = [...new Set([...chain].reverse().concat('en'))].sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : 0));   // en first, the most specific last
  return async app => {
    // i18n-ignore: code, not words (a class name, path or pattern)
    const mod = await import(appModule(app, `input-${app}.js`));
    const labels = {};
    await Promise.all(order.map(async (loc, i) => {
      // i18n-ignore: a URL
      try { const r = await fetch(fetchUrl(appModule(app, `lang/${loc}.json`))); if (r.ok) labels[i] = await r.json(); } catch { /* no file in this language */ }
    }));
    return { commands: mod.COMMANDS || [], groups: mod.GROUPS || [], labels: Object.assign({}, ...order.map((_, i) => labels[i] || {})) };
  };
}

/** Ctrl K: words must all appear in the label, id, app or group (case-insensitive); prefix matches first. */
export function search(tools, query, limit = 60) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = [];
  for (const t of tools) {
    const label = t.label.toLowerCase(), hay = `${label} ${t.id} ${t.app} ${t.group}`.toLowerCase();
    if (!words.every(w => hay.includes(w))) continue;
    scored.push([(label.startsWith(words[0]) ? 0 : label.includes(words[0]) ? 1 : 2), t]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].label.localeCompare(b[1].label));
  return scored.slice(0, limit).map(s => s[1]);
}

/* ---------------------------------------------------------------- the curated ribbon */

/**
 * The docked layout's ribbon (workspace-supercadcraft.js): per workspace, the groups a person reaches for, each app's own commands, the primary
 * ones large and the rest in stacks of three. An id is the command's id inside its group (`line` is `draw.line`); the full list of every tool
 * stays in the workspace's tool-set panel and in Find. bin/test-super-window.mjs fails when an id no longer resolves.
 */
export const RIBBON = {
  layout: [
    { app: 'civilcraft', group: 'design', large: ['alignment', 'pad', 'pipe'], small: ['profile', 'pvi-add'] },
    { app: 'civilcraft', group: 'landscape', large: ['plant', 'paving', 'steps'], small: ['bed', 'hedge', 'path', 'wall', 'kerb', 'ramp', 'platform', 'berm', 'swale', 'area', 'spot', 'contour', 'slope', 'flow', 'check', 'size', 'labels', 'schedule', 'sheets'] },
    { app: 'civilcraft', group: 'surface', large: ['scan-start', 'breakline', 'boundary'], small: ['feature', 'sections', 'mass', 'landscape', 'grades', 'cad-open'] },
    { app: 'civilcraft', group: 'gis', large: [], small: ['crs', 'import', 'basemap'] },
    { app: 'civilcraft', group: 'view', large: ['select'], small: ['fit', 'view3d'] },
    { app: 'cadcraft', group: 'draw', large: ['line', 'pline', 'circle'], small: ['arc', 'rectang', 'hatch', 'text'] },
    { app: 'cadcraft', group: 'modify', large: ['move', 'copy', 'rotate'], small: ['trim', 'offset', 'mirror'] },
    { app: 'cadcraft', group: 'annotate', large: ['dimlinear'], small: ['mleader'] },
    { app: 'cadcraft', group: 'blocks', large: ['make', 'insert'], small: ['library'] },
    { app: 'bimcraft', group: 'model', large: ['wall', 'floor'], small: ['select', 'build.terrain', 'build.pad', 'build.paving', 'build.stair', 'build.railing'] },
    { app: 'modelcraft', group: 'draw', large: ['line', 'rect', 'circle'], small: ['polygon', 'arc'] },
    { app: 'modelcraft', group: 'modify', large: ['select', 'push', 'move'], small: ['follow', 'offset', 'rotate'] },
    { app: 'cadcraft', group: 'sheets', large: ['layout'], small: ['mview'] },
  ],
  build: [
    { app: 'cadcraft', group: 'draw', large: ['line', 'pline', 'circle'], small: ['arc', 'rectang', 'polygon', 'ellipse', 'text', 'mtext', 'hatch', 'point', 'xline',
      'wall.line', 'wall.rect', 'wall.polygon', 'wall.arccentre', 'wall.pick', 'wall.trace'] },   // plan walls (wall tool specification, WT.2)
    { app: 'cadcraft', group: 'modify', large: ['move', 'copy', 'rotate'], small: ['scale', 'mirror', 'stretch', 'offset', 'trim', 'extend', 'fillet', 'chamfer', 'explode', 'erase', 'array', 'join',
      'wall.split', 'wall.connect', 'wall.offset', 'wall.editdim', 'wall.boxstretch', 'wall.alignlock', 'wall.joinstyle', 'wall.disallow'] },   // plan walls (WT.3-WT.5, FX.70)
    { app: 'cadcraft', group: 'annotate', large: ['dimlinear'], small: ['dimaligned', 'dimangular', 'dimradius', 'dimdiameter', 'mleader', 'revcloud'] },
    { app: 'cadcraft', group: 'blocks', large: ['make', 'insert'], small: ['library', 'bedit', 'xattach', 'count'] },
    { app: 'cadcraft', group: 'layers', large: [], small: ['iso', 'uniso', 'off', 'frz', 'mcur', 'rename'] },
    { app: 'bimcraft', group: 'model', large: ['wall', 'door', 'window', 'floor'], small: ['select', 'ceiling', 'roof', 'build.stair', 'build.railing', 'build.foundation', 'build.framing', 'build.electrical', 'build.terrain', 'build.pad', 'build.paving', 'build.section',
      // the wall tool (Duncan's wall tool specification, WT.2-WT.6, FX.70): BimCraft's own wall.* commands, so they are one click away in Build
      'wall.rect', 'wall.polygon', 'wall.arccentre', 'wall.pick', 'wall.trace', 'wall.split', 'wall.connect', 'wall.offset', 'wall.boxstretch', 'wall.alignlock',
      'wall.joinstyle', 'wall.disallow', 'wall.layerpriority', 'wall.attach', 'wall.profile', 'wall.slant', 'wall.opening'] },
    { app: 'detailcraft', group: 'place', large: ['beam', 'column'], small: ['select', 'brace', 'plate', 'footing', 'stair'] },
    { app: 'detailcraft', group: 'connect', large: ['endplates', 'baseplate'], small: ['sheartabs', 'splice', 'gusset', 'similar'] },
  ],
  model: [
    { app: 'modelcraft', group: 'draw', large: ['line', 'rect', 'circle'], small: ['polygon', 'arc', 'arcc', 'curve', 'text3d'] },
    { app: 'modelcraft', group: 'modify', large: ['select', 'push', 'move'], small: ['follow', 'paint', 'offset', 'rotate', 'scale', 'erase', 'tape', 'protractor', 'divide', 'dim'] },
    { app: 'modelcraft', group: 'organize', large: ['component', 'group'], small: ['explode', 'union', 'subtract', 'intersect'] },
    { app: 'modelcraft', group: 'camera', large: ['orbit', 'pan', 'zoom'], small: ['extents', 'section', 'iso', 'top', 'front', 'right', 'persp', 'present', 'vr'] },
    { app: 'partcraft', group: 'sketch', large: ['new', 'line', 'rect', 'circle'], small: ['arc', 'spline', 'trim', 'dimension', 'fillet', 'offset'] },
    { app: 'partcraft', group: 'features', large: ['feature.extrude', 'feature.revolve', 'feature.hole'], small: ['feature.cut', 'feature.fillet', 'feature.chamfer', 'feature.shell', 'feature.lpattern', 'feature.cpattern', 'feature.mirror', 'feature.sweep', 'feature.loft'] },
    { app: 'partcraft', group: 'form', large: ['box', 'sphere'], small: ['plane', 'edit', 'extrude', 'loop', 'crease', 'display', 'finish'] },
    { app: 'partcraft', group: 'assembly', large: ['asm.new'], small: ['asm.insert-file', 'asm.insert-copy', 'asm.joint', 'asm.check'] },
  ],
  report: [
    { app: 'markupcraft', group: 'draw', large: ['tool.pen', 'tool.line', 'tool.rect'], small: ['tool.highlight', 'tool.arrow', 'tool.arc', 'tool.ellipse', 'tool.polyline', 'tool.polygon'] },
    { app: 'markupcraft', group: 'annotate', large: ['tool.callout', 'tool.text'], small: ['tool.note', 'tool.stamp', 'tool.cloud', 'tool.cloudrect'] },
    { app: 'markupcraft', group: 'measure', large: [], small: ['tool.measure', 'tool.angle', 'tool.area', 'tool.count', 'tool.calibrate'] },
    { app: 'markupcraft', group: 'review', large: [], small: ['markups.csv', 'markups.summary', 'markups.bcf', 'punch.add', 'compare.start'] },
    { app: 'takeoffcraft', group: 'takeoff', large: ['linear', 'area', 'count'], small: ['select', 'circle', 'room', 'arc', 'deduct', 'cutout', 'autocount', 'cad-geom', 'cad-count'] },
    { app: 'takeoffcraft', group: 'scale', large: ['calibrate'], small: ['check'] },
    { app: 'takeoffcraft', group: 'items', large: ['new', 'library'], small: [] },
  ],
  finalize: [
    { app: 'cadcraft', group: 'sheets', large: ['layout', 'mview'], small: [] },
    { app: 'markupcraft', group: 'annotate', large: ['tool.stamp'], small: [] },
    { app: 'takeoffcraft', group: 'export', large: ['xlsx', 'pdf'], small: ['csv', 'materials', 'spots', 'embed', 'bid', 'level'] },
    { app: 'modelcraft', group: 'export', large: [], small: ['glb', 'obj', 'stl', 'ifc', 'dwg', 'png', 'pdf', 'render', 'video'] },
    { app: 'partcraft', group: 'export', large: [], small: ['step', 'stl', '3mf', 'ifc', 'dxf', 'bom'] },
    { app: 'partcraft', group: 'drawing', large: [], small: ['open', 'pdf'] },
    { app: 'civilcraft', group: 'export', large: [], small: ['landxml', 'dxf', 'dwg', 'pdf'] },
    { app: 'detailcraft', group: 'output', large: [], small: ['ifc', 'nc', 'shop', 'drawings', 'bom', 'report'] },
  ],
};

/** → {group: {app, group}, large: [key], stacks: [[key]], missing: [id]} for each curated group of a workspace that has tools. */
export function ribbonGroups(ws, tools) {
  const by = new Map(tools.map(t => [t.key, t]));
  return (RIBBON[ws] || []).map(g => {
    const find = rel => { const a = `${g.app}:${g.group}.${rel}`, b = `${g.app}:${rel}`; return by.has(a) ? a : by.has(b) ? b : null; };
    const missing = [], pick = ids => ids.map(r => { const k = find(r); if (!k) missing.push(`${g.app}:${g.group}.${r}`); return k; }).filter(Boolean);
    const large = pick(g.large), small = pick(g.small), stacks = [];
    for (let i = 0; i < small.length; i += 3) stacks.push(small.slice(i, i + 3));
    return { group: { app: g.app, group: g.group }, large, stacks, missing };
  }).filter(g => g.large.length || g.stacks.length);
}
