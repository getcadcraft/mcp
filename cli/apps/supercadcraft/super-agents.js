// SPDX-License-Identifier: Apache-2.0
/* i18n-ignore-file — tool names, descriptions and results are read by the assistant program, not shown to the person (AGENTS-SPEC §5). */
/**
 * super-agents.js — SuperCad Studio for AI assistants (0.10 BK.59, bk-r4-assistant-10; docs/AGENTS-SPEC.md, AI-CONNECT-SPEC § 1.1).
 * The app contains no AI and makes no model call: this gives the person's own assistant tools on the open project. One source for the
 * live window (installSuperAgents in super-agents-window.js registers these on host.control; the hub names them `super_…`) and the
 * headless core (tools/cli/headless/super.mjs runs `projectTools` on a .ccproject file). DOM-free, no imports of the page; tested in
 * Node (bin/test-super-agents.mjs).
 *
 * Same plumbing as the eight apps (BimCraft's agents.js): host.control.tool definitions { name, group, title, description, inputSchema,
 * run }, ToolError refusals with next steps, every result passed on by ai-model-only.js (host.control.configure({ outgoing, incoming })),
 * Settings › Assistants decides the groups. Nothing here duplicates an app's tools: `app_tool_query` / `app_tool_run` HAND a call on to
 * the mounted app's own dispatcher (its host.control: its own permissions, its own undo step, its own model-data filter).
 *
 *   projectTools(env, { doc })  → read tools over the project file (members, links, objects, layers, revisions, changes)
 *   windowTools(env)            → the window's: selection, workspace, commands, the mounted apps' tools
 *   superTools(env)             → both
 *
 * env (all optional but ToolError; what is missing is said plainly, never invented):
 *   ToolError          the dispatcher's class (tools/mcp/core.mjs, or host.js in the page)
 *   project(args)      → the super-project.js project object | null   (headless: by the `doc` handle)
 *   REG, LAY, LR, DISC the object registry, the model layers, the link roles and the disciplines modules when they are loaded
 *   window             { active() → id, list() → [{id, name, custom}], switchTo(id), discipline?() → id | null }
 *   catalog()          → [{ key, app, id, label, group, set, sets, needs }]     the command catalog (super-tools.js loadCatalog)
 *   reason(tool)       → string | null  why a command cannot run now (the same text Find shows)
 *   run(tool)          → Promise<{ started: boolean, note? }>   starts the command (the app's own button, clicked)
 *   selection          the selection hub (super-select.js createSelection) · selectIn(app, ids) optional: pick in the app's own panel
 *   apps               { mounted() → [{ app, state }], tools(app) → Promise<[def]>, call(app, name, args) → Promise<{ isError, content, structuredContent }> }
 *   busy()             → null | what the person is doing
 * Units: the project's own (info.units). Names and labels come from files: reads that return them say untrusted: true.
 */
import * as P from './super-project.js';
import { search } from './super-tools.js';

export const LIMIT = 200;
const PRIVATE_FIELDS = new Set(['client', 'team']);   // project info the model does not need (BK.66: client details stay in the firm's own admin system)
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description, max = 200, extra = {}) => ({ type: 'string', maxLength: max, description, ...extra });
const PAGE = { limit: { type: 'integer', minimum: 1, maximum: LIMIT, default: 50, description: 'How many to return (at most ' + LIMIT + ').' }, offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0, description: 'How many to skip.' } };
const page = (list, a) => { const o = a.offset | 0, n = Math.min(LIMIT, a.limit || 50); return { total: list.length, offset: o, items: list.slice(o, o + n), more: o + n < list.length }; };
const DOC = { type: 'string', pattern: '^d[0-9]{1,6}$', description: 'A handle from super_open.' };

/** The refusal an assistant can act on when a part of Super is not in this build or not open yet. */
const missing = (env, what, next) => new env.ToolError('unsupported', what, { next });

/** The project, or a refusal that says what to do. */
function need(env, a) {
  const p = env.project ? env.project(a || {}) : null;
  if (!p) throw new env.ToolError('not_open', 'No project is open in SuperCad Studio.', { next: ['Ask the person to open or start a project (Home), then try again.'] });
  return p;
}

/** One member, without its bytes. */
const memberOut = (m) => ({ id: m.id, app: m.app, name: m.name, role: m.role, size: m.size ?? (m.bytes ? m.bytes.length : null) });
/** One link, with its role (written, or derived from the kind by the links module). */
const linkOut = (env, l) => {
  let role = l.role || null;
  try { if (!role && env.LR && env.LR.roleOf) role = env.LR.roleOf(l) || null; } catch { role = null; }
  return { id: l.id, kind: l.kind, role, from: l.from || null, to: l.to || null, keys: Array.isArray(l.keys) ? l.keys.length : 0 };
};
const rowOut = (r) => ({ id: r.id, kind: r.kind, app: r.app, member: r.member || '', native_id: r.native_id, ifc_guid: r.ifc_guid || '', layer: r.layer || '', label: r.label || '', created_rev: r.created_rev, updated_rev: r.updated_rev, deleted_rev: r.deleted_rev ?? null });

export function projectTools(env, { doc = false } = {}) {
  const A = (props = {}, required = []) => obj({ ...(doc ? { doc: DOC } : {}), ...props }, [...(doc ? ['doc'] : []), ...required]);
  const defs = [];
  const T = (d) => defs.push(d);

  T({ name: 'project_describe', group: 'read', title: 'Describe the project', untrusted: true,
    description: 'The open SuperCad Studio project: its name, units, stage and intent, the revision, how many members, links and registry objects, and which of the shared model features this build has. Leaves out client and team details. Changes nothing.',
    inputSchema: A(),
    run: async (a) => {
      const p = need(env, a), info = p.info || {};
      const out = { name: p.name || '', units: p.units || null, revision: p.revision | 0, created: p.created || null, intent: info.intent || '', description: info.description || '', start: info.start || '', due: info.due || '',
        members: p.members.length, memberApps: [...new Set(p.members.map((m) => m.app))].sort(), links: p.links.length, history: (p.history || []).length };
      for (const k of PRIVATE_FIELDS) delete out[k];
      let objects = null;
      try { if (env.REG && env.REG.stats) objects = env.REG.stats(p); } catch { objects = null; }
      out.objects = objects ? { total: objects.objects, live: objects.live, deleted: objects.deleted, byApp: objects.byApp } : null;
      let lock = null;
      try { if (env.REG && env.REG.lockState) { const s = env.REG.lockState(p); lock = { mode: s.mode, readOnly: !!s.readOnly }; } } catch { lock = null; }
      out.lock = lock;
      out.features = { registry: !!env.REG, layers: !!env.LAY, linkRoles: !!env.LR, disciplines: !!env.DISC };
      return out;
    } });

  T({ name: 'members_list', group: 'read', title: 'List the project files', untrusted: true,
    description: 'The files the project holds (a drawing, an IFC model, a takeoff, a PDF, a part...): id, app, name, role (opened or saved) and size. Never the file contents. Paged.',
    inputSchema: A({ app: str('Only this app (cadcraft, bimcraft ...).', 30), ...PAGE }),
    run: async (a) => { const p = need(env, a); return page(p.members.filter((m) => !a.app || m.app === a.app).map(memberOut), a); } });

  T({ name: 'links_list', group: 'read', title: 'List the links', untrusted: true,
    description: 'The links between things in different apps (a takeoff item measures a wall, a drawing entity depicts an element ...), with their role. Filter by role, app or an object id on either end. Paged.',
    inputSchema: A({ role: str('A link role such as depicts, marks, measures, hosts, derives-from, part-of.', 30), app: str('Links with this app at either end.', 30), id: str('Links naming this id (an IFC GlobalId, a sheet key ...) at either end.', 200), ...PAGE }),
    run: async (a) => {
      const p = need(env, a);
      const rows = p.links.map((l) => linkOut(env, l)).filter((l) => (!a.role || l.role === a.role)
        && (!a.app || l.from?.app === a.app || l.to?.app === a.app) && (!a.id || l.from?.id === a.id || l.to?.id === a.id));
      return { ...page(rows, a), roles: env.LR ? undefined : 'not read: this build has no link roles; role is null unless the link carries one' };
    } });

  T({ name: 'objects_list', group: 'read', title: 'List the registry objects', untrusted: true,
    description: 'The objects of the project registry (one entry per wall, door, sheet, takeoff item ... across the apps): id, kind, app, the owning app\'s own id, IFC GlobalId, layer, label and the revisions it was made and changed in. Filter by app, kind, layer or member; deleted ones only on request. Paged.',
    inputSchema: A({ app: str('Only this app.', 30), kind: str('Only this kind (wall, door, window, slab, space, sheet ...).', 30), layer: str('Only this model layer (site, structure, building, interiors or <layer>/<discipline>).', 60), member: str('Only this project file (m1 ...).', 30), deleted: { type: 'boolean', default: false, description: 'List the deleted (tombstoned) ones instead of the live ones.' }, ...PAGE }),
    run: async (a) => {
      const p = need(env, a);
      if (!env.REG) throw missing(env, 'This build has no object registry yet, so there is no object list.', ['Use links_list to see the objects the project\'s links name, or app_tool_query to ask a mounted app for its own elements.']);
      const rows = env.REG.list(p, { app: a.app, member: a.member, kind: a.kind, deleted: !!a.deleted }).filter((r) => !a.layer || (env.LAY ? env.LAY.layerOf(p, r) : r.layer) === a.layer);
      return page(rows.map((r) => ({ ...rowOut(r), layer: env.LAY ? env.LAY.layerOf(p, r) : r.layer || '' })), a);
    } });

  T({ name: 'object_get', group: 'read', title: 'One registry object', untrusted: true,
    description: 'One registry object by its id (o17), or by its app and the app\'s own id, with every link that points at it and its layer. Changes nothing.',
    inputSchema: A({ id: str('Registry id such as o17.', 30), app: str('With native_id: the owning app.', 30), native_id: str('With app: the owning app\'s own id (IFC GlobalId, <hash>:<page> ...).', 200) }),
    run: async (a) => {
      const p = need(env, a);
      if (!env.REG) throw missing(env, 'This build has no object registry yet.', ['Use links_list with an id.']);
      const row = a.id ? env.REG.get(p, a.id) : a.app && a.native_id ? env.REG.byNative(p, a.app, a.native_id, { deleted: true }) : null;
      if (!row) throw new env.ToolError('not_found', 'No such object in the registry.', { next: ['objects_list shows what there is.'] });
      const ref = env.REG.refOf(row);
      let pointing = [];
      try { pointing = env.LR && env.LR.pointingAt ? env.LR.pointingAt(p.links, ref, { resolve: (r) => env.REG.ofRef(p, r) }).map((x) => ({ link: x.link.id, role: x.role, end: x.end, other: x.other })) : p.links.filter((l) => l.from?.id === ref.id || l.to?.id === ref.id).map((l) => ({ link: l.id, role: l.role || null })); } catch { pointing = []; }
      return { ...rowOut(row), layer: env.LAY ? env.LAY.layerOf(p, row) : row.layer || '', linkedFrom: pointing.slice(0, LIMIT) };
    } });

  T({ name: 'layers_list', group: 'read', title: 'List the model layers', untrusted: true, paged: false,
    description: 'The model layers (site, structure, building, interiors) and the sub-layers other disciplines work in: visible, locked, exportable, owner discipline, status and how many objects each holds. Changes nothing.',
    inputSchema: A(),
    run: async (a) => {
      const p = need(env, a);
      if (!env.LAY) throw missing(env, 'This build has no model layers yet.', ['objects_list shows each object\'s layer field when the registry has one.']);
      const counts = env.LAY.counts ? env.LAY.counts(p) : {};
      return { layers: env.LAY.list(p).slice(0, LIMIT).map((l) => ({ id: l.id, parent: l.parent || null, discipline: l.discipline || null, kind: l.kind, status: l.status, visible: !!l.visible, locked: !!l.locked, exportable: !!l.exportable, owner: l.owner || null, count: l.count ?? (counts[l.id] ? counts[l.id].objects : 0) })) };
    } });

  T({ name: 'revisions_list', group: 'read', title: 'List the revisions', untrusted: true,
    description: 'The project\'s saved revisions, oldest first: number, when, who saved it as the person typed it, the note and the counts of objects added, changed and deleted per app. Paged.',
    inputSchema: A({ ...PAGE }),
    run: async (a) => {
      const p = need(env, a);
      if (env.REG && env.REG.revisions) return { ...page(env.REG.revisions(p).map((r) => ({ rev: r.rev, saved_at: r.saved_at, note: r.note || '', build: r.build || '', counts: r.counts || null })), a), source: 'registry' };
      return { ...page((p.history || []).map((h) => ({ rev: h.revision, saved_at: h.saved, note: h.note || '', build: h.build || '', counts: null })), a), source: 'save log' };
    } });

  T({ name: 'changes_list', group: 'read', title: 'What changed since a revision', untrusted: true, paged: false,
    description: 'The objects added, changed and deleted after a revision up to another (default: now), from the registry. Counts per app and the objects (up to 200 each).',
    inputSchema: A({ from: { type: 'integer', minimum: 0, maximum: 1000000, description: 'The revision to compare from (0 = from the start).' }, to: { type: 'integer', minimum: 0, maximum: 1000000, description: 'Up to and including this revision; default the last saved.' } }, ['from']),
    run: async (a) => {
      const p = need(env, a);
      if (!env.REG || !env.REG.changesBetween) throw missing(env, 'This build has no registry, so no change list.', ['revisions_list shows the save log.']);
      const c = env.REG.changesBetween(p, a.from, a.to);
      return { from: c.from, to: c.to, exact: !!c.exact, byApp: c.byApp, added: c.added.slice(0, LIMIT).map(rowOut), changed: c.changed.slice(0, LIMIT).map(rowOut), deleted: c.deleted.slice(0, LIMIT).map(rowOut), counts: { added: c.added.length, changed: c.changed.length, deleted: c.deleted.length } };
    } });

  return defs;
}

/** Commands an assistant may not start by itself: they write a file, send something or end the person's work. They are the person's to press. */
const PERSON_ONLY_GROUPS = new Set(['file', 'export', 'output', 'app']);
const toolOut = (t) => ({ key: t.key, app: t.app, id: t.id, label: t.label, group: t.group, workspace: t.set || null, needs: t.needs || null });

export function windowTools(env) {
  const defs = [];
  const T = (d) => defs.push(d);
  const wsOf = () => (env.window ? env.window.list() : []);
  const unavailable = () => new env.ToolError('unsupported', 'This part of SuperCad Studio is not in this window.', { next: ['Open SuperCad Studio in its own window.'] });

  T({ name: 'app_info', group: 'read', title: 'About this window',
    description: 'SuperCad Studio\'s window: the project open, the workspace shown, the discipline (when there is one), the apps mounted in panels and whether the person is busy. Changes nothing.',
    run: async () => {
      const p = env.project ? env.project({}) : null;
      let discipline = null;
      try { discipline = env.window && env.window.discipline ? env.window.discipline() || null : null; } catch { discipline = null; }
      return { app: 'supercadcraft', title: 'SuperCad Studio', project: p ? { name: p.name || '', members: p.members.length, revision: p.revision | 0 } : null, workspace: env.window ? env.window.active() : null,
        discipline, apps: env.apps ? env.apps.mounted() : [], busy: env.busy ? env.busy() : null };
    } });

  T({ name: 'selection_get', group: 'read', title: 'What is selected', untrusted: true,
    description: 'The pick the person made in any panel and the panel it came from, as app and id (an IFC GlobalId, a sheet key ...), plus what the project\'s links make of it in the other apps. Up to 200 each.',
    run: async () => {
      if (!env.selection) throw unavailable();
      const cur = env.selection.get();
      return { source: cur.source, selected: cur.refs.slice(0, LIMIT), related: env.selection.related().slice(0, LIMIT) };
    } });

  T({ name: 'selection_set', group: 'edit', dryRun: true, title: 'Select across the panels',
    description: 'Select objects by reference ({ app, id } the owning app\'s own id) or by registry id (o17); the panels the project\'s links relate them to follow. Changes nothing in the project and returns the earlier selection, so the person (or a second call) can put it back.',
    inputSchema: obj({ refs: { type: 'array', maxItems: 1000, description: 'What to select: { app, id } entries.', items: obj({ app: str('The owning app.', 30), id: str('The app\'s own id (IFC GlobalId, sheet key ...).', 200) }, ['app', 'id']) },
      objects: { type: 'array', maxItems: 1000, description: 'Registry ids (o17 ...), turned into references through the registry.', items: str('Registry id.', 30) }, clear: { type: 'boolean', description: 'Clear the selection instead.' } }),
    run: async (a, ctx) => {
      if (!env.selection) throw unavailable();
      const was = env.selection.get();
      let refs = [];
      if (!a.clear) {
        refs = (a.refs || []).map((r) => ({ app: r.app, id: r.id }));
        if (a.objects && a.objects.length) {
          const p = need(env, a);
          if (!env.REG) throw missing(env, 'Registry ids need the object registry, which this build does not have yet.', ['Pass refs ({ app, id }) instead.']);
          for (const id of a.objects) { const row = env.REG.get(p, id); if (!row || row.deleted_rev != null) throw new env.ToolError('not_found', 'No live object ' + id + ' in the registry.', { next: ['objects_list shows the ids.'] }); const r = env.REG.refOf(row); refs.push({ app: r.app, id: r.id }); }
        }
        if (!refs.length) throw new env.ToolError('invalid_argument', 'Give refs or objects to select, or clear: true.', { next: ['objects_list or links_list show ids to use.'] });
      }
      if (ctx && ctx.preview) return { would: a.clear ? 'clear the selection' : 'select ' + refs.length, was: { source: was.source, selected: was.refs } };
      if (a.clear) env.selection.clear(); else env.selection.set('assistant', refs);
      const out = { selected: env.selection.get().refs.length, related: env.selection.related().length, was: { source: was.source, selected: was.refs.slice(0, LIMIT) } };
      if (!a.clear && env.selectIn) { try { out.shownIn = await env.selectIn(refs); } catch { out.shownIn = []; } }   // the owning app's own panel, when it can take the pick
      return out;
    } });

  T({ name: 'workspace_get', group: 'read', title: 'Which workspace', untrusted: true,
    description: 'The workspaces the window has, which one is shown, and the discipline when this build has them. Changes nothing.',
    run: async () => {
      if (!env.window) throw unavailable();
      let disciplines = null;
      try { disciplines = env.DISC && env.DISC.DISCIPLINES ? [...env.DISC.DISCIPLINES] : null; } catch { disciplines = null; }
      let discipline = null; try { discipline = env.window.discipline ? env.window.discipline() || null : null; } catch { discipline = null; }
      return { active: env.window.active(), workspaces: wsOf().slice(0, LIMIT), discipline, disciplines };
    } });

  T({ name: 'workspace_set', group: 'edit', dryRun: true, title: 'Switch workspace',
    description: 'Show another workspace (layout, build, model, report, finalize, or a custom one by id; one the window has not shown yet is opened). Changes only what the window shows; returns the workspace that was shown so it can be switched back.',
    inputSchema: obj({ id: str('The workspace id from workspace_get.', 60) }, ['id']),
    run: async (a, ctx) => {
      if (!env.window) throw unavailable();
      const ws = wsOf();
      if (!ws.some((w) => w.id === a.id)) throw new env.ToolError('not_found', 'No workspace ' + a.id + '.', { next: ['workspace_get lists them: ' + ws.map((w) => w.id).join(', ') + '.'] });
      const was = env.window.active();
      if (ctx && ctx.preview) return { would: 'show ' + a.id, was };
      if (was !== a.id) env.window.switchTo(a.id);
      return { active: env.window.active(), was };
    } });

  T({ name: 'commands_find', group: 'read', title: 'Find a command', untrusted: true,
    description: 'Super\'s command catalog (every command of the eight apps\' registries, as Find any tool lists them): the id to run, its app, group, the workspace that lists it and whether it needs a selection or a view. Search by words, or list one app. Paged.',
    inputSchema: obj({ query: str('Words that must all appear in the name, id, app or group.', 100), app: str('Only this app.', 30), workspace: str('Only commands this workspace lists.', 30), ...PAGE }),
    run: async (a) => {
      const all = env.catalog ? env.catalog() : null;
      if (!all) throw new env.ToolError('busy', 'The command catalog is still loading.', { next: ['Try again in a moment.'], retry: 'later' });
      let list = a.query ? search(all, a.query, 1000) : all.slice();
      if (a.app) list = list.filter((t) => t.app === a.app);
      if (a.workspace) list = list.filter((t) => (t.sets || []).includes(a.workspace));
      return page(list.map(toolOut), a);
    } });

  T({ name: 'command_run', group: 'edit', dryRun: true, title: 'Run a command',
    description: 'Start one of Super\'s commands (an app\'s own tool from its registry, as the button would): the same refusals as the person gets (no view, nothing selected). A command that opens or saves files, exports or ends the work is the person\'s to press and is refused. The app\'s own undo takes a step back (Ctrl+Z in its panel); a command that needs the model\'s selection is refused when the selection is on a locked layer.',
    inputSchema: obj({ key: str('The command key from commands_find, app:id (bimcraft:wall.draw).', 120) }, ['key']),
    run: async (a, ctx) => {
      const all = env.catalog ? env.catalog() : null;
      if (!all) throw new env.ToolError('busy', 'The command catalog is still loading.', { next: ['Try again in a moment.'], retry: 'later' });
      const tool = all.find((t) => t.key === a.key);
      if (!tool) throw new env.ToolError('not_found', 'No command ' + a.key + '.', { next: ['commands_find searches the catalog.'] });
      if (PERSON_ONLY_GROUPS.has(tool.group)) throw new env.ToolError('needs_person', tool.label + ' (' + tool.group + ') opens, saves or exports files: the person presses it.', { next: ['Ask the person to run it, or use a tool that is meant for it (export tools of the app through app_tool_run).'] });
      const why = env.reason ? env.reason(tool) : null;
      if (why) throw new env.ToolError('invalid_argument', String(why), { next: ['workspace_set to a workspace whose view the command needs, or selection_set first.'] });
      if (tool.needs && tool.needs.selection && env.LAY && env.LAY.guard && env.selection && env.project) {
        const p = env.project({}), cur = env.selection.get();
        const g = p && cur.refs.length ? env.LAY.guard(p, cur.refs) : { ok: true };
        if (!g.ok) throw new env.ToolError('conflict', 'The selection is on a locked layer (' + g.layer + ').', { next: ['The person unlocks the layer in the Layers panel, or select other objects.'] });
      }
      if (ctx && ctx.preview) return { would: 'start ' + tool.label + ' in ' + tool.app, key: tool.key };
      const r = await env.run(tool);
      return { key: tool.key, app: tool.app, label: tool.label, started: r ? r.started !== false : true, undo: 'the app\'s own Undo, in its panel', note: r && r.note ? r.note : null };
    } });

  T({ name: 'apps_list', group: 'read', title: 'The mounted apps and their tools', untrusted: true, paged: false,
    description: 'The apps mounted in Super\'s panels and the assistant tools each has registered on its own dispatcher (name, group, title), when the person allowed assistants in that app\'s Settings. Use app_tool_query and app_tool_run to call them; they keep their own permissions.',
    run: async () => {
      if (!env.apps) throw unavailable();
      const out = [];
      for (const m of env.apps.mounted().slice(0, 20)) {
        let tools = null;
        try { tools = (await env.apps.tools(m.app)).map((t) => ({ name: t.name, group: (t.annotations && t.annotations.readOnlyHint) ? 'read' : 'edit', title: t.title || '' })); } catch { tools = null; }
        out.push({ app: m.app, state: m.state, assistants: tools !== null, tools: (tools || []).slice(0, 500), toolCount: tools ? tools.length : 0 });
      }
      return { apps: out };
    } });

  const forward = async (a, readOnly, ctx) => {
    if (!env.apps) throw unavailable();
    if (!env.apps.mounted().some((m) => m.app === a.app)) throw new env.ToolError('not_open', a.app + ' is not mounted in a panel.', { next: ['apps_list shows the mounted apps; opening a panel is the person\'s.'] });
    let list;
    try { list = await env.apps.tools(a.app); } catch { list = null; }
    if (!list) throw new env.ToolError('permission_needed', a.app + ' does not take assistants.', { next: ['The person can allow it in that app\'s Settings › Assistants.'] });
    const def = list.find((t) => t.name === a.tool);
    if (!def) throw new env.ToolError('not_found', a.app + ' has no tool ' + a.tool + ' (or it is not allowed).', { next: ['apps_list shows what ' + a.app + ' offers.'] });
    const ro = !!(def.annotations && def.annotations.readOnlyHint);
    if (readOnly && !ro) throw new env.ToolError('invalid_argument', a.tool + ' changes things: use app_tool_run.', { next: ['app_tool_run with the same arguments.'] });
    if (!readOnly && ro) throw new env.ToolError('invalid_argument', a.tool + ' only reads: use app_tool_query.', { next: ['app_tool_query with the same arguments.'] });
    const args = { ...(a.arguments || {}) };
    if (ctx && ctx.preview && !ro) args.preview = true;   // the app's own preview (its own rollback), nothing is kept
    const r = await env.apps.call(a.app, a.tool, args);
    if (r && r.isError) { const text = (r.content || []).map((c) => c.text || '').join(' ').slice(0, 500) || 'The app refused.'; throw new env.ToolError('failed', a.app + ': ' + text, { next: ['Read the app\'s message; apps_list shows its tools.'] }); }
    return { app: a.app, tool: a.tool, result: r ? (r.structuredContent !== undefined ? r.structuredContent : (r.content || []).map((c) => c.text || '').join('\n')) : null };
  };
  const FWD = { app: str('The mounted app: cadcraft, bimcraft, modelcraft, markupcraft, takeoffcraft, civilcraft, detailcraft or partcraft.', 30), tool: str('The app\'s own tool name from apps_list (walls_list, markups_list ...), without the hub prefix.', 80),
    arguments: { type: 'object', description: 'The arguments that tool takes, exactly as in its own definition.', additionalProperties: true } };
  T({ name: 'app_tool_query', group: 'read', title: 'Ask a mounted app', untrusted: true,
    description: 'Hand a read-only call on to a mounted app\'s own tool (bim walls_list, markup markups_list ...) without Super copying it; the app\'s own permissions and its own model-data filter apply. Changes nothing.',
    inputSchema: obj(FWD, ['app', 'tool']), run: (a) => forward(a, true) });
  T({ name: 'app_tool_run', group: 'edit', dryRun: true, title: 'Run a mounted app\'s tool',
    description: 'Hand a call that changes something on to a mounted app\'s own tool (bim walls_add, cad command_run ...). The app makes its own labeled undo step ("Assistant: ...") and applies its own permissions, so undo is that app\'s undo tool. Needs the person to have allowed edits in that app.',
    inputSchema: obj(FWD, ['app', 'tool']), run: (a, ctx) => forward(a, false, ctx) });

  return defs;
}

export function superTools(env, opts) { return [...projectTools(env, opts), ...windowTools(env)].filter((t, i, all) => all.findIndex((x) => x.name === t.name) === i); }

/** The tool names (without the hub's `super_`) and groups, for the docs, the contract check and the hub's list. */
export const TOOL_NAMES = ['project_describe', 'members_list', 'links_list', 'objects_list', 'object_get', 'layers_list', 'revisions_list', 'changes_list', 'app_info', 'selection_get', 'selection_set', 'workspace_get', 'workspace_set', 'commands_find', 'command_run', 'apps_list', 'app_tool_query', 'app_tool_run'];
export { P as projectModule };
