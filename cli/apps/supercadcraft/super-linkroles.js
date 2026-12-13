// SPDX-License-Identifier: Apache-2.0
/**
 * super-linkroles.js — what a cross-app link MEANS (Super 0.1, BK.134). DOM-free; tested in Node (bin/test-super-links.mjs).
 *
 * The project's link table (super-project.js: Data/links.json, spec table `sc_link`) names two ends and a machine `kind`. This file adds the ROLE:
 * a fixed vocabulary of verbs, read "FROM <role> TO":
 *
 *   depicts       a drawing entity or a sheet DEPICTS a model object            (CadCraft line → wall)
 *   marks         a markup, a topic or an issue MARKS an object                 (MarkupCraft cloud, BCF topic → beam)
 *   measures      a takeoff item MEASURES an object, or every object of a class (TakeoffCraft item → wall; class scope by `keys`)
 *   hosts         an object HOSTS another                                       (wall → door, site → tree)
 *   derives-from  a thing was made FROM a source and should follow it           (IFC wall → massing solid, landscape object → drawing line)
 *   massing-of    a push/pull solid is the MASSING OF a building, storey or space
 *   part-of       a member of an assembly, a set or a group
 *   defines       a part's sketches and feature history DEFINE an IFC object    (PartCraft part → placed element)
 *   documents     a note, a sheet or a document is ABOUT an object
 *   same          one thing in two apps (symmetric)
 *   references    anything else (the default when a kind says nothing)
 *
 * Older files have no role: roleOf() derives it from the kind, so nothing has to be rewritten to be read.
 * pointingAt() is the ONE query "everything that points at this object": a markup, a drawing line and a takeoff row all resolve to the same wall.
 */

export const ROLES = ['depicts', 'marks', 'measures', 'hosts', 'derives-from', 'massing-of', 'part-of', 'defines', 'documents', 'same', 'references'];
/** Roles that read the same both ways (the other end "points at" this one too). */
export const SYMMETRIC = new Set(['same']);
/** The role a link of this machine kind has when the file states none. */
const KIND_ROLE = { quantities: 'measures', element: 'same', same: 'same', 'landscape-source': 'derives-from', massing: 'massing-of', developed: 'derives-from', part: 'defines', partlink: 'defines' };   // partlink: 0.11 SU.1814 (super-partlinks.js)

export const isRole = v => typeof v === 'string' && ROLES.includes(v);
export const roleForKind = kind => (Object.hasOwn(KIND_ROLE, String(kind)) ? KIND_ROLE[String(kind)] : 'references');
/** The role of a link: its own when it states a known one, else derived from its kind. */
export const roleOf = link => (link && isRole(link.role) ? link.role : roleForKind(link && link.kind));

const QKEY = /^ifc:([a-z0-9]+):/;
const sameEnd = (e, ref, resolve) => {
  if (!e || !ref || e.app !== ref.app || e.id == null || ref.id == null) return false;
  if (String(e.id) === String(ref.id) && (!e.member || !ref.member || e.member === ref.member)) return true;
  if (!resolve) return false;
  const a = resolve(e), b = resolve(ref);   // two spellings of one registered object
  return a != null && a === b;
};

/**
 * Everything that points at an object. `ref` = { app, id, member?, cls? } in the owning app's own ids (an IFC GlobalId, `<drawing>:<handle>` …);
 * `cls` (an IFC class) also finds the class-scope links: a `measures` link whose keys are `ifc:<class>:<quantity>` measures every object of that class.
 * `resolve(end)` (optional; the object registry's id for an end) lets two spellings of one object match.
 * → [{ link, role, end: 'from'|'to' (which end of the link is the OTHER thing), other: { app, member?, id? }, scope: 'object'|'class', keys? }]
 *   in the link table's order. `incoming` only (the default) = things whose role points AT ref: the link's `to` is ref (or either end for a symmetric role);
 *   with { both: true } links that START at ref are returned too (end: 'to'), so a wall also lists the door it hosts.
 */
export function pointingAt(links, ref, { resolve = null, both = false } = {}) {
  const out = [];
  if (!ref || typeof ref.app !== 'string') return out;
  const cls = typeof ref.cls === 'string' && ref.cls ? ref.cls.toLowerCase() : null;
  for (const l of Array.isArray(links) ? links : []) {
    if (!l || !l.from || !l.to) continue;
    const role = roleOf(l);
    const atTo = sameEnd(l.to, ref, resolve), atFrom = sameEnd(l.from, ref, resolve);
    if (atTo) out.push({ link: l, role, end: 'from', other: { ...l.from }, scope: 'object' });
    else if (atFrom && (both || SYMMETRIC.has(role))) out.push({ link: l, role, end: 'to', other: { ...l.to }, scope: 'object' });
    else if (cls && role === 'measures' && Array.isArray(l.keys)) {
      // a class-scope link: the model's app is one end with no id, the measuring app the other; the keys name the class
      const model = l.from.app === ref.app && l.from.id == null ? 'from' : l.to.app === ref.app && l.to.id == null ? 'to' : null;
      if (!model) continue;
      const keys = l.keys.filter(k => { const m = QKEY.exec(String(k)); return m && m[1] === cls; });
      if (keys.length) out.push({ link: l, role, end: model === 'from' ? 'to' : 'from', other: { ...(model === 'from' ? l.to : l.from) }, scope: 'class', keys });
    }
  }
  return out;
}

/** The same answer grouped by role, in ROLES order: [{ role, items: [...] }] (roles nobody uses are left out). */
export function pointingByRole(links, ref, opts) {
  const all = pointingAt(links, ref, opts);
  return ROLES.map(role => ({ role, items: all.filter(x => x.role === role) })).filter(g => g.items.length);
}

/* ---------------------------------------------------------------- the table (sc_link) */

/** One link → its `sc_link` row. `objectOf(end)` (optional) = the registry's object id for an end, else ''. */
export function linkRow(link, { rev = 0, objectOf = null, was = null } = {}) {
  const end = (e, k) => ({ [`${k}_app`]: e.app, [`${k}_member`]: e.member || '', [`${k}_id`]: e.id != null ? String(e.id) : '', [`${k}_object`]: (objectOf && objectOf(e)) || '' });
  const row = { id: link.id, kind: link.kind, role: roleOf(link), ...end(link.from, 'from'), ...end(link.to, 'to'), project: link.project || '', keys: Array.isArray(link.keys) ? link.keys.slice() : null,
    created_rev: was && Number.isInteger(was.created_rev) ? was.created_rev : rev, updated_rev: rev, deleted_rev: null };
  if (was && sameRow(was, row)) row.updated_rev = was.updated_rev;   // nothing changed: the row keeps the revision it last changed in
  return row;
}
const CONTENT = ['kind', 'role', 'from_app', 'from_member', 'from_id', 'from_object', 'to_app', 'to_member', 'to_id', 'to_object', 'project'];
const sameRow = (a, b) => a.deleted_rev == null && CONTENT.every(k => (a[k] ?? '') === (b[k] ?? '')) && JSON.stringify(a.keys ?? null) === JSON.stringify(b.keys ?? null);

/**
 * The table as it should be after this save: every live link as a row; a row whose link is gone is kept and TOMBSTONED (deleted_rev), never removed.
 * `before` = the rows as stored ({ id → row }). → { rows: { id → row }, written: [ids that changed], tombstoned: [ids] }
 */
export function linkTable(links, before = {}, { rev = 0, objectOf = null } = {}) {
  const rows = {}, written = [], tombstoned = [], live = new Set();
  for (const l of links) {
    if (!l || !l.id) continue;
    live.add(l.id);
    const was = Object.hasOwn(before, l.id) ? before[l.id] : null, row = linkRow(l, { rev, objectOf, was });
    rows[l.id] = row;
    if (!was || row.updated_rev !== was.updated_rev || was.deleted_rev != null) written.push(l.id);
  }
  for (const [id, was] of Object.entries(before)) {
    if (live.has(id) || !was || typeof was !== 'object') continue;
    if (was.deleted_rev == null) { rows[id] = { ...was, deleted_rev: rev, updated_rev: rev }; written.push(id); tombstoned.push(id); } else rows[id] = was;
  }
  return { rows, written, tombstoned };
}

/** A stored row → the link shape (for a project whose links.json is missing: the table alone opens). null for a tombstone or a row that does not check out. */
export function rowToLink(row) {
  if (!row || typeof row !== 'object' || row.deleted_rev != null || typeof row.kind !== 'string' || typeof row.from_app !== 'string' || typeof row.to_app !== 'string') return null;
  const end = k => ({ app: row[`${k}_app`], ...(row[`${k}_member`] ? { member: row[`${k}_member`] } : {}), ...(row[`${k}_id`] !== '' && row[`${k}_id`] != null ? { id: String(row[`${k}_id`]) } : {}) });
  return { kind: row.kind, ...(isRole(row.role) ? { role: row.role } : {}), from: end('from'), to: end('to'), ...(row.project ? { project: row.project } : {}), ...(Array.isArray(row.keys) ? { keys: row.keys } : {}) };
}
