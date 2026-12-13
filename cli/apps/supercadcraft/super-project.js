// SPDX-License-Identifier: Apache-2.0
/**
 * super-project.js — the project file (`.ccproject`), DOM-free and tested in Node. Super 0.1, SC.3 first slice.
 *
 * One project is a folder tree (version 2, 2026-11-01, owner: "an organized manner"): a root named for the project holding three folders, saved as
 * a `.ccproject` zip or as a real folder on disk (the same tree both ways):
 *
 *   <Project name>/
 *     Data/            manifest.json, links.json, history.json, process.json, and members that are project data (BCF issue files, Engineer documents)
 *     Drawings/2D/     dwg, dxf, svg and CadCraft's own files
 *     Drawings/3D/     ifc, step, stl, obj, 3dm, 3mf, glb, point clouds and the model, part, civil and detailing files
 *     Documentation/   pdf, xlsx, csv, docx, html, md, txt and TakeoffCraft's / MarkupCraft's files
 *     Documentation/Private notes/  `<uid>.ccnotes`: a person's private notes on a PDF, encrypted with their own passphrase (0.9 NOTES.1). Not read by the core or any plugin; left out of
 *                      the report binder, document exports and project hand-offs. The PDF holds only the uid.
 *     version_history/ OPTIONAL (off by default): `<YYYY-MM-DD_HHMMSS>/Drawings/…`, the previous state of the drawing files, one full copy for the first
 *                      save of each calendar day. The project never depends on it: opening ignores it, nothing names it that must exist, and the
 *                      folder can be deleted whole or in part at any time. See "version history" below.
 *     Data/<PluginId>/ extension data: files a Super plugin keeps in the project (Notes, Tasks, Time, Communications …). The core knows nothing of
 *                      their content: carried untouched, listed in the manifest (`extensions`), never classified, never versioned. See "extension data".
 *
 * `classify()` picks the folder from the member's app and extension. Each member is in its own app's format, untouched, under its own name (a clash adds
 * `-<member id>` before the extension), and a member is never rewritten here: what an app saved is what is stored. The single apps keep opening their own
 * member (take the file out, open it). Version 1 projects (flat `members/<id>/<name>` in a zip) still open; the next save writes version 2.
 *
 *   Data/manifest.json  { format: 'supercadcraft-project', version: 2, revision, name, created, saved, units, info?, workspace?, members: [{ id, app, name, size, role, folder, path }] }
 *                       `version` is the FORMAT version; `revision` counts saves and equals the last history entry's.
 *   Data/links.json     { version: 1, links: [{ id, kind, from: {app, member?, id?}, to: {app, member?}, project?, keys? }] }
 *                       ids are the owning app's own (an IFC GlobalId, `<hash>:<page>` for a sheet, `<drawing>:<handle>`): a link names, it never copies.
 *   Data/history.json   { format: 'supercadcraft-history', version: 1, truncated, entries: [{ revision, saved, formatVersion, build, by?, note?, members: [{ id, app, folder, name, size, sha256 }] }] }
 *                       an append-only LOG of saves (the latest 200), not a copy of any file: it says which files changed, it cannot bring one back.
 *                       An entry with `version: <stamp>, point: true, label?` is a RESTORE POINT (BK.51): version_history/<stamp>/ then holds every member of that save.
 *   Data/registry/rows/ the object registry and the revision rows (BK.50/51, super-registry.js: tables sc_object, sc_meta, ver_revision, ver_change), written at every save.
 *
 * Everything read from a file is untrusted: sizes, counts, names and paths are checked, a path never leaves its member folder,
 * and a member that does not check out is left out and reported. No compression on write (stored entries: the members are already
 * compressed formats and the writer stays small); the reader also takes deflate entries so a project another tool zipped opens.
 */

import * as TM from './super-time.js';
import { isRole } from './super-linkroles.js';   // BK.134: the link table's role vocabulary

export const FORMAT = 'supercadcraft-project';
export const VERSION = 2;
export const EXT = '.ccproject';
/** The SuperCad File Format (a SQLite file, super-supercad.js). Since 2026-11-12 a save writes BOTH files from one counted save, so they can be compared. */
export const EXT_SUPERCAD = '.supercad';
export const PROJECT_EXTS = [EXT_SUPERCAD, EXT];
export const LIMITS = { members: 200, memberBytes: 512 * 1024 * 1024, totalBytes: 1024 * 1024 * 1024, links: 5000, name: 120, versionBytes: 512 * 1024 * 1024, versionFiles: 20000, extFiles: 2000, extFileBytes: 64 * 1024 * 1024, extBytes: 256 * 1024 * 1024 };
export const APPS = ['cadcraft', 'bimcraft', 'modelcraft', 'markupcraft', 'takeoffcraft', 'civilcraft', 'detailcraft', 'partcraft'];
/** Who can own a member or one end of a link: the eight apps, and Engineer (a document of its own in the project, lib/engineer/document.js; it has no panel of its own yet). */
export const MEMBER_APPS = [...APPS, 'engineer'];

const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: false });

/* ---------------------------------------------------------------- names and ids */

/** A file name that is safe inside a zip path and on any disk: no separators, no control characters, not empty, not hidden, not too long. */
export function safeName(name, fallback = 'file') {
  let n = String(name ?? '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, LIMITS.name);
  return n || fallback;
}
const MEMBER_ID = /^m[0-9]{1,4}$/;
const LINK_KIND = /^[a-z][a-z0-9-]{0,39}$/;
const str = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/* ---------------------------------------------------------------- the project (plain data) */

/** The one living process model (0.8 CH.4) rides in the project as process.json: the `cadcraft-process` block as text (lib/process/model.js). Super only carries
 *  and checks its outline; the P&ID in CadCraft and Plant in BimCraft read it with their own copy of the engine. */
export const PROCESS_PATH = 'process.json', PROCESS_MAX = 4 * 1024 * 1024;
export function processProblem(text) {
  if (typeof text !== 'string' || !text || text.length > PROCESS_MAX) return 'the process model is empty or too large';   // i18n-ignore: a developer's message
  let o; try { o = JSON.parse(text); } catch { return 'the process model is not JSON'; }   // i18n-ignore: a developer's message
  if (!o || o.format !== 'cadcraft-process' || !(o.version >= 1) || typeof o.flowsheet !== 'object' || !o.flowsheet || typeof o.links !== 'object') return 'not a process model';   // i18n-ignore: a developer's message
  return null;
}
/** Keep (or with null drop) the project's process model; → null, or the reason it was refused. */
export function setProcess(p, text) {
  if (text == null) { delete p.process; return null; }
  const why = processProblem(text); if (why) return why;
  p.process = text; return null;
}

/* ---------------------------------------------------------------- project setup (info) */

/** What a project is for, as chosen on the New project page. */
export const INTENTS = ['design', 'documentation', 'estimate', 'review', 'study', 'other'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const okDay = v => DAY.test(String(v)) && !Number.isNaN(Date.parse(String(v) + 'T00:00:00Z')) && new Date(String(v) + 'T00:00:00Z').toISOString().slice(0, 10) === String(v);
export const emptyInfo = () => ({ description: '', intent: '', client: '', team: null, start: '', due: '' });
/** Any value → a clean info block: text cut and flattened, an unknown intent dropped, dates only as real YYYY-MM-DD days, a due day before the start day dropped. */
export function cleanInfo(v) {
  const o = v && typeof v === 'object' ? v : {};
  const team = o.team && typeof o.team === 'object' && str(o.team.name, 120) ? { name: str(o.team.name, 120), ...(/^[0-9a-f-]{36}$/i.test(String(o.team.uuid || '')) ? { uuid: String(o.team.uuid).toLowerCase() } : {}) } : null;
  const start = okDay(o.start) ? String(o.start) : '', due = okDay(o.due) && (!start || String(o.due) >= start) ? String(o.due) : '';
  return { description: String(o.description ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 2000), intent: INTENTS.includes(o.intent) ? o.intent : '', client: str(o.client, 120), team, start, due };
}
export const hasInfo = i => !!i && (i.description || i.intent || i.client || i.team || i.start || i.due);
/** Set the project's setup details. Emits `info`. */
export function setInfo(p, info, source = 'super') { p.info = cleanInfo(info); emit(p, { id: 'info', op: 'update', source }); return p.info; }

export function newProject(name = '') {
  return { name: str(name, LIMITS.name), created: new Date().toISOString(), info: emptyInfo(), members: [], links: [], seq: 1, units: { ...DEFAULT_UNITS }, revision: 0, history: [], truncated: 0,
    ext: new Map(),   // extension data: `<plugin>/<relPath>` → bytes (what a Super plugin keeps in Data/<plugin>/)
    vh: { on: false, last: null, files: new Map() },   // version history: the switch, the last save it saw, and (zip) the copies carried in memory
    baseline: new Map() };   // id → { path, bytes } as of the last save or open: what a version copy is made from
}

/* ---------------------------------------------------------------- units */

/** Length units a project can state (millimetres per unit). The project's unit is what quantities handed between apps are in. */
export const LENGTH_UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export const DEFAULT_UNITS = { length: 'm' };
const SYMBOL = { 1: '', 2: '²', 3: '³' };
/** Set the project's length unit; throws on an unknown one. Emits `units`. */
export function setUnits(p, { length }, source = 'super') {
  if (!Object.hasOwn(LENGTH_UNITS, length)) throw new Error('unknown unit ' + length);   // i18n-ignore: a developer's message
  p.units = { ...(p.units || DEFAULT_UNITS), length };
  emit(p, { id: 'units', op: 'update', source });
  return p.units;
}
/** A number in `from` units (length dimension 1, area 2, volume 3) as `to` units: 2500 mm² → 0.0025 m². */
export function convert(value, dim, from, to) {
  if (!Object.hasOwn(LENGTH_UNITS, from) || !Object.hasOwn(LENGTH_UNITS, to)) throw new Error('unknown unit');   // i18n-ignore: a developer's message
  if (![1, 2, 3].includes(dim)) throw new Error('dimension is 1, 2 or 3');   // i18n-ignore: a developer's message
  return Number(value) * Math.pow(LENGTH_UNITS[from] / LENGTH_UNITS[to], dim);
}
/** The label of a quantity in the project's unit: (2, 'ft') → 'ft²'. */
export const unitLabel = (dim, length) => `${length}${SYMBOL[dim] || ''}`;

/**
 * The length unit an IFC file states (IFCSIUNIT … .LENGTHUNIT. with a prefix, or a conversion-based foot / inch), read from the file's own
 * text, or null when it says nothing usable. `bytes` is the whole file or its first part (the units come in the header's first few KB of data).
 */
export function ifcLengthUnit(bytes) {
  const text = dec.decode(bytes.subarray(0, Math.min(bytes.length, 2_000_000)));
  const si = /IFCSIUNIT\(\*,\.LENGTHUNIT\.,\s*(\$|\.(?:MILLI|CENTI|DECI|KILO)\.)\s*,\s*\.METRE\.\)/i.exec(text);
  if (si) return { '$': 'm', '.MILLI.': 'mm', '.CENTI.': 'cm' }[si[1].toUpperCase()] || null;   // deci and kilo are not units a model uses
  const cb = /IFCCONVERSIONBASEDUNIT\([^;]*\.LENGTHUNIT\.\s*,\s*'([A-Za-z ]+)'/i.exec(text);
  if (cb) return /^(foot|feet)$/i.test(cb[1].trim()) ? 'ft' : /^inch(es)?$/i.test(cb[1].trim()) ? 'in' : null;
  return null;
}
/**
 * The units an IFC file's QUANTITIES are in, per dimension: { length, area, volume }, each the length unit whose power the numbers are (area 'm' = square metres).
 * A file states them apart: a model drawn in millimetres normally has IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.), so its areas are m², not mm². An area or volume
 * unit the file does not state follows the length unit. null when the file states no usable length unit. (FX bk-r4-links: the live link took the length unit for all three.)
 */
export function ifcQuantityUnits(bytes) {
  const length = ifcLengthUnit(bytes); if (!length) return null;
  const text = dec.decode(bytes.subarray(0, Math.min(bytes.length, 2_000_000)));
  const of = (type, base, words) => {
    const si = new RegExp(`IFCSIUNIT\\(\\*,\\.${type}\\.,\\s*(\\$|\\.(?:MILLI|CENTI)\\.)\\s*,\\s*\\.${base}\\.\\)`, 'i').exec(text);
    if (si) return { '$': 'm', '.MILLI.': 'mm', '.CENTI.': 'cm' }[si[1].toUpperCase()];
    const cb = new RegExp(`IFCCONVERSIONBASEDUNIT\\([^;]*\\.${type}\\.\\s*,\\s*'([A-Za-z ]+)'`, 'i').exec(text);
    if (cb) { const n = cb[1].trim().toLowerCase(); if (words.ft.test(n)) return 'ft'; if (words.in.test(n)) return 'in'; }
    return length;
  };
  return { length, area: of('AREAUNIT', 'SQUARE_METRE', { ft: /^square (foot|feet)$/, in: /^square inch(es)?$/ }), volume: of('VOLUMEUNIT', 'CUBIC_METRE', { ft: /^cubic (foot|feet)$/, in: /^cubic inch(es)?$/ }) };
}

/* ---------------------------------------------------------------- save hooks (BK.51: the object registry commits a revision at every save) */

const BEFORE_SAVE = new Set();
/** Run fn(p, { rev, when, by, note, build, mode, point }) at the top of every save (projectFiles), before the files are listed; it may return { note }. → the unsubscribe. */
export const onBeforeSave = fn => { BEFORE_SAVE.add(fn); return () => BEFORE_SAVE.delete(fn); };

/* ---------------------------------------------------------------- change events */

const LISTENERS = new WeakMap();
/** Listen to the project: fn({ id, op: 'add'|'update'|'remove', source }) — id is a member id ('m1'), a link id ('l1') or 'units'. Returns the unsubscribe. */
export function onChange(p, fn) {
  let set = LISTENERS.get(p); if (!set) LISTENERS.set(p, set = new Set());
  set.add(fn); return () => set.delete(fn);
}
function emit(p, ev) {
  for (const fn of [...(LISTENERS.get(p) || [])]) { try { fn(ev); } catch { /* a listener's mistake is its own */ } }
}

/* ---------------------------------------------------------------- ids */

/** Ids are the owning app's own, never invented here: an IFC GlobalId, `<hash>:<page>` for a sheet, `<drawing>:<handle>` for a 2D entity. */
export const ID_KINDS = { element: /^[0-9A-Za-z_$]{22}$/, sheet: /^[0-9a-f]{6,64}:[0-9]{1,5}$/, entity: /^[A-Za-z0-9_.-]{1,60}:[0-9A-Fa-f]{1,16}$/, item: /^[a-z0-9][a-z0-9:._-]{0,79}$/i };
export const sheetId = (hash, page) => `${hash}:${page}`;
export const entityId = (drawing, handle) => `${drawing}:${handle}`;
/** Which kind an id is (first match, most specific first), or null. */
export function idKind(id) {
  const s = String(id ?? '');
  for (const k of ['element', 'sheet', 'entity', 'item']) if (ID_KINDS[k].test(s)) return k;
  return null;
}
/** One string for a reference, for sets and maps: `app/member/id`. */
export const refKey = r => `${r.app}/${r.member || ''}/${r.id ?? ''}`;
/** Add a member (bytes: Uint8Array). The same app and name replaces the older copy (a saved copy supersedes the opened one). */
export function addMember(p, { app, name, bytes, role = 'opened', source = 'super' }) {
  if (!MEMBER_APPS.includes(app)) throw new Error('unknown app ' + app);   // i18n-ignore: a developer's message
  if (!(bytes instanceof Uint8Array)) throw new Error('bytes must be a Uint8Array');   // i18n-ignore: a developer's message
  const n = safeName(name);
  const old = p.members.find(m => m.app === app && m.name === n);
  if (old) { old.bytes = bytes; old.size = bytes.length; old.role = role; emit(p, { id: old.id, op: 'update', source }); return old; }
  if (p.members.length >= LIMITS.members) throw new Error('too many members');   // i18n-ignore: a developer's message
  const m = { id: 'm' + p.seq++, app, name: n, role: role === 'saved' ? 'saved' : 'opened', size: bytes.length, bytes };
  p.members.push(m); emit(p, { id: m.id, op: 'add', source }); return m;
}
/** SC.3: the file types that ARE an app's own document (what its Save writes back). BimCraft and MarkupCraft are not here on purpose: they save a copy beside the
 *  file they opened ("… (edited).ifc", "… (marked up).pdf") and the project keeps both. */
export const OWN_EXT = { cadcraft: ['dwg', 'dxf'], modelcraft: ['modelcraft'], takeoffcraft: ['json', 'takeoffcraft'], civilcraft: ['json'], detailcraft: ['json'], partcraft: ['json'] };
export const isOwnFile = (app, name) => (OWN_EXT[app] || []).includes(extOf(name));
/**
 * SC.3: what an app's own Save wrote, into the project. An app names its file after its document ("Hillside garden.civilcraft.json"), not after the file that was
 * opened ("site.civilcraft.json"): when `open` (the member open in that app's view) is the same app's own document under another name, the saved file TAKES ITS
 * PLACE: same member id (links that name the member still hold), new name, new bytes. Otherwise it is added like any member (the same name replaces).
 * → the member
 */
export function addSaved(p, { app, name, bytes, open = null, source = app }) {
  const n = safeName(name), o = open ? p.members.find(m => m.id === open) : null;
  if (o && o.app === app && o.name !== n && bytes instanceof Uint8Array && isOwnFile(app, n) && isOwnFile(app, o.name) && extOf(o.name) === extOf(n) && !p.members.some(m => m.app === app && m.name === n)) {
    o.name = n; o.bytes = bytes; o.size = bytes.length; o.role = 'saved'; emit(p, { id: o.id, op: 'update', source }); return o;
  }
  return addMember(p, { app, name, bytes, role: 'saved', source });
}
export function removeMember(p, id, source = 'super') {
  const had = p.members.some(m => m.id === id);
  p.members = p.members.filter(m => m.id !== id);
  const gone = p.links.filter(l => l.from?.member === id || l.to?.member === id);
  p.links = p.links.filter(l => !gone.includes(l));
  if (had) emit(p, { id, op: 'remove', source });
  for (const l of gone) emit(p, { id: l.id, op: 'remove', source });
}
/** Remove a link by id; true when there was one. */
export function removeLink(p, id, source = 'super') {
  const n = p.links.length; p.links = p.links.filter(l => l.id !== id);
  if (p.links.length === n) return false;
  emit(p, { id, op: 'remove', source }); return true;
}
/** Links matching every given field: { kind, app (either end), member (either end), id (either end) }. */
export function queryLinks(p, { kind, role, app, member, id } = {}) {
  const end = e => e && (app == null || e.app === app) && (member == null || e.member === member) && (id == null || e.id === id);
  return p.links.filter(l => (kind == null || l.kind === kind) && (role == null || l.role === role) && (end(l.from) || end(l.to)));
}
export function addLink(p, link, source = 'super') {
  // BK.134: a link id is never used twice in a project (`linkSeq` is the high-water mark, kept in links.json), so a row of sc_link keeps meaning one link
  const nextId = () => { let n = Math.max(p.links.length, p.linkSeq | 0) + 1; while (p.links.some(x => x.id === 'l' + n)) n++; return 'l' + n; };
  if (link.role != null && !isRole(link.role)) throw new Error('unknown link role ' + link.role);   // i18n-ignore: a developer's message
  const l = { id: nextId(), kind: String(link.kind), ...(link.role ? { role: link.role } : {}), from: link.from, to: link.to, ...(link.project ? { project: str(link.project) } : {}), ...(link.keys ? { keys: link.keys.slice(0, 500).map(k => str(k, 80)) } : {}) };
  const same = p.links.findIndex(x => x.kind === l.kind && JSON.stringify(x.from) === JSON.stringify(l.from) && JSON.stringify(x.to) === JSON.stringify(l.to));
  if (same >= 0) { p.links[same] = { ...l, id: p.links[same].id }; emit(p, { id: p.links[same].id, op: 'update', source }); return p.links[same]; }
  p.links.push(l); p.linkSeq = Math.max(p.linkSeq | 0, Number(l.id.slice(1)) || 0); emit(p, { id: l.id, op: 'add', source }); return l;
}
/** Links that name this id (an element's GlobalId, a sheet key…) on either end. */
export const linksOf = (p, app, id) => p.links.filter(l => (l.from?.app === app && l.from?.id === id) || (l.to?.app === app && l.to?.id === id));

/* ---------------------------------------------------------------- crc32 + zip */

let CRC_T = null;
function crc32(bytes) {
  if (!CRC_T) { CRC_T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_T[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const dosTime = d => ({ time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), date: (((d.getUTCFullYear() - 1980) & 0x7f) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() });

/** entries: [{path, bytes}] → Uint8Array (a zip, stored). Paths are checked: relative, "/"-separated, no "..". */
export function zipStore(entries, when = new Date()) {
  const { time, date } = dosTime(when);
  const parts = [], central = [];
  let offset = 0;
  for (const { path, bytes } of entries) {
    if (!/^[^/\\\u0000-\u001f][^\\\u0000-\u001f]*$/.test(path) || path.split('/').some(s => s === '..' || s === '.' || s === '')) throw new Error('bad path ' + path);   // i18n-ignore: a developer's message
    const name = enc.encode(path), crc = crc32(bytes), size = bytes.length;
    if (size > 0xfffffffe || offset > 0xfffffffe) throw new Error('too large for this zip');   // i18n-ignore: a developer's message
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, time, true); lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, bytes);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + size;
  }
  const cdSize = central.reduce((s, a) => s + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let o = 0; for (const a of all) { out.set(a, o); o += a.length; }
  return out;
}

async function inflateRaw(bytes, expect) {
  if (typeof DecompressionStream === 'undefined') throw new Error('no deflate here');   // i18n-ignore: a developer's message
  const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter();
  w.write(bytes).catch(() => {}); w.close().catch(() => {});
  const chunks = []; let n = 0;
  const r = ds.readable.getReader();
  for (;;) { const { value, done } = await r.read(); if (done) break; n += value.length; if (n > Math.max(expect, 0) + 1024) throw new Error('entry is larger than it says'); chunks.push(value); }   // i18n-ignore: a developer's message
  const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** → Map path → {bytes} for a zip (stored or deflated); throws on anything that does not check out. Reads the central directory. */
export async function unzip(bytes, { maxEntries = 2000, maxEntryBytes = LIMITS.memberBytes, maxTotal = LIMITS.totalBytes, soft = null, maxSoftEntries = 20000, maxSoftBytes = LIMITS.versionBytes } = {}) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip');   // i18n-ignore: a developer's message
  const count = v.getUint16(e + 10, true), cdSize = v.getUint32(e + 12, true), cdOff = v.getUint32(e + 16, true);
  if (count > (soft ? 200000 : maxEntries) || cdOff + cdSize > bytes.length) throw new Error('damaged zip');   // i18n-ignore: a developer's message
  const out = new Map(); let p = cdOff, total = 0, hard = 0, softN = 0, softTotal = 0; out.softSkipped = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip');   // i18n-ignore: a developer's message
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
    const path = dec.decode(bytes.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (flags & 1) throw new Error('encrypted entry');   // i18n-ignore: a developer's message
    if (path.endsWith('/')) continue;
    // `soft` entries (the version history) are optional: too many, too big or damaged ones are skipped and counted, never fatal
    const isSoft = !!(soft && soft.test(path));
    if (isSoft) { if (++softN > maxSoftEntries || usize > maxEntryBytes || (softTotal += usize) > maxSoftBytes) { out.softSkipped++; continue; } }
    else if (++hard > maxEntries || usize > maxEntryBytes || (total += usize) > maxTotal) throw new Error('too large');   // i18n-ignore: a developer's message
    try {
      if (lo + 30 > bytes.length || v.getUint32(lo, true) !== 0x04034b50) throw new Error('damaged zip');   // i18n-ignore: a developer's message
      const start = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true);
      if (start + csize > bytes.length) throw new Error('damaged zip');   // i18n-ignore: a developer's message
      const raw = bytes.subarray(start, start + csize);
      const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw, usize) : null;
      if (!data) throw new Error('unsupported method ' + method);   // i18n-ignore: a developer's message
      if (data.length !== usize || crc32(data) !== crc) throw new Error('entry fails its check: ' + path);   // i18n-ignore: a developer's message
      out.set(path, { bytes: data });
    } catch (e) { if (!isSoft) throw e; out.softSkipped++; }
  }
  return out;
}


/* ---------------------------------------------------------------- sha256 (small, synchronous: a save stays one synchronous step) */

const K256 = Uint32Array.from('428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da 983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2'.split(' ').map(h => parseInt(h, 16)));
const HEX = n => (n >>> 0).toString(16).padStart(8, '0');
/** The SHA-256 of bytes, as 64 lower-case hex characters. */
export function sha256(bytes) {
  const h = Uint32Array.of(0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19), w = new Uint32Array(64);
  const n = bytes.length, total = ((n + 9 + 63) >> 6) << 6, last = new Uint8Array(total - (n - (n % 64)));
  last.set(bytes.subarray(n - (n % 64))); last[n % 64] = 0x80;
  const dv = new DataView(last.buffer); dv.setUint32(last.length - 8, Math.floor((n * 8) / 4294967296), false); dv.setUint32(last.length - 4, (n * 8) >>> 0, false);
  const block = (v, o) => {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = (w[i - 16] + (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) + w[i - 7] + (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) >>> 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  };
  const v0 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), whole = n - (n % 64);
  for (let o = 0; o < whole; o += 64) block(v0, o);
  for (let o = 0; o < last.length; o += 64) block(dv, o);
  return Array.from(h, HEX).join('');
}
const HASHES = new WeakMap();   // bytes → sha256: a member that did not change is not read again at the next save
export const shaOf = bytes => { let x = HASHES.get(bytes); if (!x) HASHES.set(bytes, x = sha256(bytes)); return x; };

/* ---------------------------------------------------------------- extension data (Super plugins: Data/<PluginId>/…) */

export const PLUGIN_ID = /^[a-z][a-z0-9-]{0,31}$/;
/** A path inside a plugin's own folder (`notes.json`, `2026/week-44.json`): 1 to 6 parts, none empty, dotted or with a separator. Else null. */
function cleanExtRel(v) {
  const seg = String(v ?? '').split('/');
  if (seg.length < 1 || seg.length > 6 || seg.some(x => !x || x === '.' || x === '..' || x !== safeName(x))) return null;
  return seg.join('/');
}
const extTotal = p => { let n = 0; for (const b of p.ext.values()) n += b.length; return n; };
/** The bytes of a plugin's file, or null when there is none. The core never reads them; they are the plugin's own. */
export function extGet(p, plugin, relPath) {
  const rel = PLUGIN_ID.test(String(plugin)) ? cleanExtRel(relPath) : null;
  return rel ? p.ext.get(`${plugin}/${rel}`) || null : null;
}
/**
 * Keep (or with null remove) a plugin's file. Throws when the plugin id or the path is not allowed (a path never leaves `Data/<plugin>/`), when the bytes are
 * not a Uint8Array, or when a limit would be passed (LIMITS.extFiles, extFileBytes, extBytes). Emits `ext:<plugin>/<path>`; saved with the project, untouched.
 */
/** Files that are written once and then never replaced or removed by any path: the issued sets of the `issue` plug-in (BK.139: Data/issue/sets/…). */
export const FROZEN_EXT = /^issue\/sets\//;
export function extSet(p, plugin, relPath, bytes, source = plugin) {
  if (!PLUGIN_ID.test(String(plugin))) throw new Error('bad plugin id');   // i18n-ignore: a developer's message
  const rel = cleanExtRel(relPath); if (!rel) throw new Error('bad path');   // i18n-ignore: a developer's message
  const key = `${plugin}/${rel}`;
  if (FROZEN_EXT.test(key) && p.ext.has(key)) throw Object.assign(new Error('frozen'), { code: 'frozen' });   // i18n-ignore: a developer's message; an issued set is never replaced or removed (BK.139)
  if (bytes == null) { if (p.ext.delete(key)) emit(p, { id: 'ext:' + key, op: 'remove', source }); return; }
  if (!(bytes instanceof Uint8Array)) throw new Error('bytes must be a Uint8Array');   // i18n-ignore: a developer's message
  if (bytes.length > LIMITS.extFileBytes) throw new Error('file too large');   // i18n-ignore: a developer's message
  const had = p.ext.get(key);
  if (!had && p.ext.size >= LIMITS.extFiles) throw new Error('too many files');   // i18n-ignore: a developer's message
  if (extTotal(p) - (had ? had.length : 0) + bytes.length > LIMITS.extBytes) throw new Error('too much data');   // i18n-ignore: a developer's message
  p.ext.set(key, bytes); emit(p, { id: 'ext:' + key, op: had ? 'update' : 'add', source });
}
/** The files a plugin keeps: [{ path, size }] sorted by path. */
export function extList(p, plugin) {
  if (!PLUGIN_ID.test(String(plugin))) return [];
  const pre = plugin + '/';
  return [...p.ext].filter(([k]) => k.startsWith(pre)).map(([k, b]) => ({ path: k.slice(pre.length), size: b.length })).sort((a, b) => (a.path < b.path ? -1 : 1));
}
const extPaths = p => [...p.ext.keys()].sort().map(k => ({ key: k, path: 'Data/' + k }));

/* ---------------------------------------------------------------- which folder a member goes in */

export const FOLDERS = ['Data', 'Drawings', 'Documentation'];
const EXT_2D = new Set(['dwg', 'dxf', 'svg', 'dwf', 'plt', 'dgn']);
const EXT_3D = new Set(['ifc', 'ifczip', 'ifcxml', 'step', 'stp', 'iges', 'igs', 'stl', 'obj', '3dm', '3mf', 'glb', 'gltf', 'fbx', 'dae', 'usd', 'usda', 'usdc', 'usdz', 'ply', 'pcd', 'ptx', 'las', 'laz', 'e57', 'skp', 'modelcraft', 'landxml']);
const EXT_DOC = new Set(['pdf', 'xlsx', 'xls', 'csv', 'tsv', 'docx', 'doc', 'odt', 'ods', 'rtf', 'txt', 'md', 'html', 'htm', 'pptx']);
const EXT_DATA = new Set(['bcf', 'bcfzip', 'ccengineer', 'ccproject', 'supercad', 'zip']);
const APP_DEFAULT = { cadcraft: 'Drawings/2D', bimcraft: 'Drawings/3D', modelcraft: 'Drawings/3D', partcraft: 'Drawings/3D', detailcraft: 'Drawings/3D', civilcraft: 'Drawings/3D', markupcraft: 'Documentation', takeoffcraft: 'Documentation', engineer: 'Data' };
export const extOf = name => { const m = /\.([A-Za-z0-9]{1,12})$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
/**
 * The folder a member is stored in: `{ folder: 'Data'|'Drawings'|'Documentation', sub: ''|'2D'|'3D', dir }` (dir = 'Drawings/3D'). By extension first (a BCF is
 * communication, so Data; an IFC is a 3D drawing; a PDF is documentation), then the owning app (an app's own `.json` project goes where its app belongs).
 */
export function classify({ app, name }) {
  const x = extOf(name);
  let dir;
  if (x === PRIVATE_NOTES_EXT) dir = PRIVATE_NOTES_DIR;
  else if (EXT_DATA.has(x)) dir = 'Data';
  else if (app === 'civilcraft' && /^(csv|txt|pnezd|penz|nez|xyz)$/.test(x)) dir = 'Data';   // survey point files are project data, not a report
  else if (EXT_2D.has(x)) dir = 'Drawings/2D';
  else if (EXT_3D.has(x)) dir = 'Drawings/3D';
  else if (EXT_DOC.has(x)) dir = 'Documentation';
  else dir = APP_DEFAULT[app] || 'Data';
  const [folder, sub = ''] = dir.split('/');
  return { folder, sub, dir };
}

/* ---------------------------------------------------------------- private notes (0.9 NOTES.1): MarkupCraft's sealed blobs, filed per PDF. window.ccPrivateNotesStore is made of these */
export const PRIVATE_NOTES_EXT = 'ccnotes', PRIVATE_NOTES_DIR = 'Documentation/Private notes', PRIVATE_NOTES_FORMAT = 'cc-private-notes-file';
const NOTES_UID = /^[0-9a-f]{32}$/;
export const isPrivateNotes = m => extOf(m && m.name) === PRIVATE_NOTES_EXT;
/** The sealed blobs filed under a uid; [] when none or unreadable. Untrusted: the reader checks each blob. */
export function privateNotesGet(p, uid) {
  if (!NOTES_UID.test(uid)) return [];
  const m = p.members.find(x => x.name === `${uid}.${PRIVATE_NOTES_EXT}`);
  try { const v = JSON.parse(new TextDecoder().decode(m.bytes)); return v.format === PRIVATE_NOTES_FORMAT && Array.isArray(v.sealed) ? v.sealed.slice(0, 200) : []; } catch { return []; }
}
/** File them; none left removes the file. */
export function privateNotesSet(p, uid, sealed) {
  if (!NOTES_UID.test(uid)) throw new Error('bad notes id');   // i18n-ignore: a developer's message
  const name = `${uid}.${PRIVATE_NOTES_EXT}`;
  if (!sealed.length) { const m = p.members.find(x => x.name === name); if (m) removeMember(p, m.id, 'markupcraft'); return; }
  addMember(p, { app: 'markupcraft', name, bytes: new TextEncoder().encode(JSON.stringify({ format: PRIVATE_NOTES_FORMAT, version: 1, sealed })), role: 'saved', source: 'markupcraft' });
}

/* ---------------------------------------------------------------- the save log (Data/history.json) */

export const HISTORY_PATH = 'Data/history.json', HISTORY_FORMAT = 'supercadcraft-history', HISTORY_MAX = 200, HISTORY_BYTES = 4 * 1024 * 1024;
const SHA = /^[0-9a-f]{64}$/;
const DIR = /^(?:Data|Drawings|Documentation)(?:\/[A-Za-z0-9 ._-]{1,30})?$/;
const isoOk = v => typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));

function memberRecord(m, dir) { return { id: m.id, app: m.app, folder: dir, name: m.name, size: m.bytes.length, sha256: shaOf(m.bytes) }; }
function capHistory(p) {
  if (p.history.length > HISTORY_MAX) { const drop = p.history.length - HISTORY_MAX; p.history = p.history.slice(drop); p.truncated = (p.truncated | 0) + drop; }
}
/** One entry of the log, checked; null when it is not usable. Unknown fields are not kept. */
function cleanEntry(e) {
  if (!e || typeof e !== 'object' || !Number.isInteger(e.revision) || e.revision < 1 || !isoOk(e.saved) || !Array.isArray(e.members)) return null;
  const members = [];
  for (const m of e.members.slice(0, LIMITS.members)) {
    if (!m || !MEMBER_ID.test(String(m.id)) || !MEMBER_APPS.includes(m.app) || !SHA.test(String(m.sha256)) || !Number.isInteger(m.size) || m.size < 0 || !DIR.test(String(m.folder))) return null;
    members.push({ id: m.id, app: m.app, folder: m.folder, name: safeName(m.name), size: m.size, sha256: m.sha256 });
  }
  return { revision: e.revision, saved: e.saved, formatVersion: Number.isInteger(e.formatVersion) ? e.formatVersion : 0, build: str(e.build, 40),
    ...(e.by ? { by: str(e.by, 80) } : {}), ...(e.note ? { note: str(e.note, 200) } : {}), ...(typeof e.version === 'string' && VERSION_STAMP.test(e.version) ? { version: e.version, ...(e.point === true ? { point: true, ...(e.label ? { label: str(e.label, 80) } : {}) } : {}) } : {}), members,
    ...(Array.isArray(e.extensions) ? { extensions: e.extensions.slice(0, LIMITS.extFiles).filter(x => x && PLUGIN_ID.test(String(x.plugin)) && /^Data\//.test(String(x.path)) && cleanExtRel(String(x.path).replace(/^Data\/[^/]+\//, '')) && SHA.test(String(x.sha256)) && Number.isInteger(x.size) && x.size >= 0).map(x => ({ plugin: x.plugin, path: String(x.path), size: x.size, sha256: x.sha256 })) } : {}) };
}
/** Parse a history file's text: { entries, truncated, skipped: [reason…] }. Never throws; a file that is too big or not JSON gives an empty log and a reason. */
export function readHistory(bytes) {
  const out = { entries: [], truncated: 0, skipped: [] };
  if (!bytes) return out;
  if (bytes.length > HISTORY_BYTES) { out.skipped.push('history.json (too large)'); return out; }   // i18n-ignore: named for the log
  let h; try { h = JSON.parse(dec.decode(bytes)); } catch { out.skipped.push('history.json'); return out; }
  if (!h || h.format !== HISTORY_FORMAT || !Array.isArray(h.entries)) { out.skipped.push('history.json'); return out; }
  out.truncated = Number.isInteger(h.truncated) && h.truncated > 0 ? Math.min(h.truncated, 1e9) : 0;
  const all = h.entries.slice(-HISTORY_MAX * 2);
  if (h.entries.length > all.length) out.truncated += h.entries.length - all.length;
  let bad = 0;
  for (const e of all) { const c = cleanEntry(e); if (c) out.entries.push(c); else bad++; }
  out.entries.sort((a, b) => a.revision - b.revision);
  out.entries = out.entries.filter((e, i, a) => i === 0 || e.revision > a[i - 1].revision);   // revisions only go up
  if (out.entries.length > HISTORY_MAX) { out.truncated += out.entries.length - HISTORY_MAX; out.entries = out.entries.slice(-HISTORY_MAX); }
  if (bad) out.skipped.push(bad + ' history ' + (bad === 1 ? 'entry' : 'entries'));   // i18n-ignore: named for the log
  return out;
}

/* ---------------------------------------------------------------- the project as files */

/** A member's name made unique inside its folder (a clash adds `-<id>` before the extension). */
function layoutPaths(p) {
  const used = new Set([...new Set([...p.ext.keys()].map(k => 'data/' + k.split('/')[0]))]), paths = new Map();   // a plugin's folder name is taken
  for (const m of p.members) {
    const { dir } = classify(m), name = safeName(m.name);
    let rel = `${dir}/${name}`;
    if (used.has(rel.toLowerCase())) { const x = /^(.*?)(\.[^.]*)?$/.exec(name); rel = `${dir}/${x[1]}-${m.id}${x[2] || ''}`; }
    used.add(rel.toLowerCase()); paths.set(m.id, rel);
  }
  return paths;
}
export const rootName = p => safeName(p.name, 'project');

/* ---------------------------------------------------------------- version history (optional, off by default) */

export const VERSION_DIR = 'version_history', VERSION_STAMP = /^\d{4}-\d{2}-\d{2}_\d{6}(?:_\d{1,3})?$/, VERSION_ZIP_WARN = 500 * 1024 * 1024;
const pad2 = n => String(n).padStart(2, '0');
/** The calendar day in the machine's own time zone, `2026-11-01`: the version rule counts local days. */
let zoneOf = () => null;
/** The page gives the person's chosen time zone (Settings › Time zone) so "the first save of the day" is a day in THEIR zone; without it (tests, no page) this browser's own zone is used. */
export const useZone = fn => { zoneOf = typeof fn === 'function' ? fn : () => null; };
export const localDay = d => { const z = zoneOf(); if (z && TM.isZone(z) && !isNaN(d)) return TM.dayOf(d.toISOString(), z); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const stampOf = d => `${localDay(d)}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
/** The path of a version copy of the drawing at `rel` (`Drawings/3D/a.ifc`) made at stamp `ts`. */
export const versionPath = (ts, rel) => `${VERSION_DIR}/${ts}/${rel}`;

/**
 * The version copy this save makes, or null. The rule (owner, 2026-11-01): with the switch on, the FIRST save of each calendar day (local date) is a full
 * version: the Drawings/ files as they were at the previous save or open are copied to `version_history/<YYYY-MM-DD_HHMMSS>/Drawings/…`, same tree, same bytes.
 * Later saves the same day add nothing. Only drawings are versioned (Data/ and Documentation/ are not). Nothing to copy (a project never saved) → null.
 */
/** BK.51 restore point: every member as THIS save writes it, copied to `version_history/<stamp>/<its path>` (same tree, same bytes). Made on request only,
 *  whatever the version history switch says; the save log entry carries `version: <stamp>, point: true, label`. */
function pointCopies(p, kept, paths, when, taken = null, label = '') {
  if (!kept.length) return null;
  let ts = stampOf(when), n = 1;
  const used = t => t === taken || [...p.vh.files.keys()].some(k => k.startsWith(`${VERSION_DIR}/${t}/`));
  while (used(ts) && n < 100) ts = `${stampOf(when)}_${++n}`;
  return { ts, label: str(label, 80), files: kept.map(m => ({ path: versionPath(ts, paths.get(m.id)), bytes: m.bytes })) };
}
function versionDue(p, when) {
  if (!p.vh || !p.vh.on) return null;
  if (p.vh.last && localDay(new Date(p.vh.last)) === localDay(when)) return null;
  const entries = [];
  for (const b of p.baseline.values()) if (b.path.startsWith('Drawings/')) entries.push({ rel: b.path, bytes: b.bytes });
  if (!entries.length) return null;
  let ts = stampOf(when), n = 1;
  const taken = t => [...p.vh.files.keys()].some(k => k.startsWith(`${VERSION_DIR}/${t}/`));
  while (taken(ts) && n < 100) ts = `${stampOf(when)}_${++n}`;
  return { ts, files: entries.map(e => ({ path: versionPath(ts, e.rel), bytes: e.bytes })) };
}
/** What a zip save would weigh, and why: { total, members, versions, due } (bytes; `due` = the version copy this save would add). For the size warning. */
export function zipEstimate(p, { now = new Date() } = {}) {
  const members = p.members.reduce((n, m) => n + m.bytes.length, 0);
  let carried = 0; for (const b of p.vh.files.values()) carried += b.length;
  const due = versionDue(p, now), dueBytes = due ? due.files.reduce((n, f) => n + f.bytes.length, 0) : 0;
  return { members, versions: carried + dueBytes, due: dueBytes, total: members + carried + dueBytes + 20000 };
}

/**
 * One SAVE: counts it in the log and returns the files of the project, root-relative (`Data/manifest.json`, `Drawings/3D/shop.ifc` …). The zip and the
 * folder are both written from this, so they hold the same tree. Appends one entry to the save log (the log is carried in `p`, so a project opened and
 * saved again keeps it). `by` is the saver's display name when the app knows it; `build` the SuperCad Studio build; `note` an optional short text.
 * `mode` 'zip' also returns the carried and new version copies in `files`; 'folder' returns only the NEW ones in `versionNew` (the old ones are on disk).
 * `leaveOutVersions` leaves the version history out of this save altogether (nothing carried, nothing added, the day not used up).
 */
export function projectFiles(p, { workspace = null, build = '', by = '', note = '', mode = 'zip', now = new Date(), leaveOutVersions = false, leaveOutPrivate = false, restorePoint = null } = {}) {
  const when = now.toISOString();
  // BK.51: the object registry (super-registry.js) commits this save as one revision before the files are listed; a hook may give the save's note when the person gave none
  for (const fn of [...BEFORE_SAVE]) { try { const r = fn(p, { rev: (p.revision | 0) + 1, when, by, note, build, mode, point: restorePoint && !leaveOutVersions ? str(restorePoint.label, 80) || true : null }); if (r && r.note && !note) note = str(r.note, 200); } catch { /* a hook's mistake never stops a save */ } }
  const paths = layoutPaths(p);
  const kept = leaveOutPrivate ? p.members.filter(m => !isPrivateNotes(m)) : p.members;   // a hand-off carries nobody's private notes, not even sealed
  const due = leaveOutVersions ? null : versionDue(p, now);
  const point = restorePoint && !leaveOutVersions ? pointCopies(p, kept, paths, now, due && due.ts, restorePoint.label) : null;   // BK.51: a restore point = a full copy of every member as this save writes it
  p.revision = (p.revision | 0) + 1;
  const members = kept.map(m => memberRecord(m, paths.get(m.id).replace(/\/[^/]+$/, '')));
  const exts = extPaths(p);
  p.history.push({ revision: p.revision, saved: when, formatVersion: VERSION, build: str(build, 40), ...(by ? { by: str(by, 80) } : {}), ...(note ? { note: str(note, 200) } : {}), ...(point ? { version: point.ts, point: true, ...(point.label ? { label: point.label } : {}) } : due ? { version: due.ts } : {}), members,
    ...(exts.length ? { extensions: exts.map(x => ({ plugin: x.key.split('/')[0], path: x.path, size: p.ext.get(x.key).length, sha256: shaOf(p.ext.get(x.key)) })) } : {}) });
  capHistory(p);
  if (p.vh.on && !leaveOutVersions) p.vh.last = when;
  const manifest = { format: FORMAT, version: VERSION, revision: p.revision, name: p.name, created: p.created, saved: when,
    units: { length: Object.hasOwn(LENGTH_UNITS, p.units?.length) ? p.units.length : DEFAULT_UNITS.length }, ...(hasInfo(p.info) ? { info: cleanInfo(p.info) } : {}), ...(workspace ? { workspace: String(workspace).slice(0, 60) } : {}),
    versionHistory: { on: !!p.vh.on, ...(p.vh.last ? { last: p.vh.last } : {}) },
    ...(exts.length ? { extensions: exts.map(x => ({ plugin: x.key.split('/')[0], path: x.path, size: p.ext.get(x.key).length })) } : {}),
    members: kept.map(m => ({ id: m.id, app: m.app, name: m.name, size: m.bytes.length, role: m.role, folder: paths.get(m.id).replace(/\/[^/]+$/, ''), path: paths.get(m.id) })) };
  const links = { version: 1, ...(p.linkSeq ? { next: (p.linkSeq | 0) + 1 } : {}), links: p.links.slice(0, LIMITS.links) };
  const history = { format: HISTORY_FORMAT, version: 1, truncated: p.truncated | 0, entries: p.history };
  const files = [
    { path: 'Data/manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 1)) },
    { path: 'Data/links.json', bytes: enc.encode(JSON.stringify(links, null, 1)) },
    { path: HISTORY_PATH, bytes: enc.encode(JSON.stringify(history, null, 1)) },
    ...(p.process && !processProblem(p.process) ? [{ path: 'Data/' + PROCESS_PATH, bytes: enc.encode(p.process) }] : []),
    ...kept.map(m => ({ path: paths.get(m.id), bytes: m.bytes })),
    ...exts.map(x => ({ path: x.path, bytes: p.ext.get(x.key) }))];
  const versionNew = [...(due ? due.files : []), ...(point ? point.files : [])];
  if (mode === 'zip') for (const f of versionNew) p.vh.files.set(f.path, f.bytes);   // the zip carries every copy, so the project keeps them in memory
  if (mode === 'zip' && !leaveOutVersions) for (const [path, bytes] of p.vh.files) files.push({ path, bytes });
  // what the next save's version copy is made from: this save's drawings (references, not copies)
  p.baseline = new Map(p.members.map(m => [m.id, { path: paths.get(m.id), bytes: m.bytes }]));
  return { root: rootName(p), files, versionNew };
}

/** The .ccproject of one counted save (`set` = what projectFiles() returned): the tree under a root folder named for the project (stored entries). */
export const zipOfSet = set => zipStore(set.files.map(f => ({ path: `${set.root}/${f.path}`, bytes: f.bytes })));
/** → Uint8Array, the .ccproject. Counts a save; to write the .supercad of the SAME save call projectFiles() once and hand the set to zipOfSet() and super-supercad.js. */
export function toBytes(p, opts = {}) { return zipOfSet(projectFiles(p, { ...opts, mode: 'zip' })); }

/**
 * Write the same tree as real files and folders: `parent` is a directory handle (the File System Access API's showDirectoryPicker() result, or anything with
 * getDirectoryHandle / getFileHandle / createWritable). Creates `<parent>/<project name>/` and the three folders. Files from an earlier save that are no longer
 * in the project are left alone (a person may keep their own files there); the manifest says what the project is.
 */
export async function writeFolder(p, parent, opts = {}) {
  const set = projectFiles(p, { ...opts, mode: 'folder' }), { root, files, versionNew } = set;
  const dir = await parent.getDirectoryHandle(root, { create: true });
  const put = async (path, bytes) => {
    const parts = path.split('/'); let d = dir;
    for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg, { create: true });
    const w = await (await d.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
    await w.write(bytes); await w.close();
  };
  for (const f of files) await put(f.path, f.bytes);
  // the version copies (real timestamped folders), after the project itself: if they fail the project is saved all the same
  let versions = 0, versionError = false;
  try {
    for (const [path, bytes] of p.vh.files) { await put(path, bytes); versions++; }   // copies carried in from a zip are now on disk
    p.vh.files = new Map();
    for (const f of versionNew) { await put(f.path, f.bytes); versions++; }
  } catch { versionError = true; }
  return { root, count: files.length, versions, versionError, versionStamp: versionNew.length ? versionNew[0].path.split('/')[1] : null, set };
}

/** The size in bytes of `<project folder>/version_history`, or null when there is none or it cannot be read. `dir` is the project folder's handle. */
export async function folderVersionSize(dir) {
  let root; try { root = await dir.getDirectoryHandle(VERSION_DIR); } catch { return null; }
  let total = 0, seen = 0;
  const walk = async (d, depth) => {
    for await (const [, h] of d.entries()) {
      if (++seen > 100000 || depth > 8) return;
      if (h.kind === 'directory') await walk(h, depth + 1); else { try { total += (await h.getFile()).size; } catch { /* unreadable: not counted */ } }
    }
  };
  try { await walk(root, 0); } catch { return null; }
  return total;
}
/** Delete the version history: the `version_history` folder of the project folder `dir` (and nothing else), and whatever the zip path carries in memory. */
export async function deleteVersionHistory(p, dir = null) {
  p.vh.files = new Map();
  if (!dir) return true;
  try { await dir.removeEntry(VERSION_DIR, { recursive: true }); return true; } catch (e) { return !!(e && e.name === 'NotFoundError'); }
}

const cleanEnd = (e) => (e && typeof e === 'object' && MEMBER_APPS.includes(e.app) ? { app: e.app, ...(typeof e.member === 'string' && MEMBER_ID.test(e.member) ? { member: e.member } : {}), ...(e.id != null ? { id: str(e.id, 120) } : {}) } : null);
/** A path from a version 2 manifest: `<Folder>[/<sub>…]/<name>`, 2 to 4 parts, the first one of FOLDERS, no part empty, dotted or with a separator. Else null. */
function cleanRel(v) {
  const seg = String(v ?? '').split('/');
  if (seg.length < 2 || seg.length > 4 || !FOLDERS.includes(seg[0]) || seg.some(x => !x || x === '.' || x === '..' || x !== safeName(x))) return null;
  return seg.join('/');
}

/**
 * → { project, workspace, skipped: [reason…] } or throws when this is not a project. `get(path)` gives the bytes of a root-relative path (or null): the zip and
 * the folder reader both come here. Members and log entries that do not check out are skipped and named; the log never blocks opening.
 */
async function readProject(get, versions = null) {
  let mfb = await get('Data/manifest.json');
  if (!mfb) mfb = await get('manifest.json');   // a version 1 project keeps its files at the top
  if (!mfb) throw new Error('no manifest');   // i18n-ignore: a developer's message
  let m; try { m = JSON.parse(dec.decode(mfb)); } catch { throw new Error('manifest is not JSON'); }   // i18n-ignore: a developer's message
  if (!m || m.format !== FORMAT) throw new Error('not a SuperCad Studio project');   // i18n-ignore: a developer's message
  if (!(m.version >= 1) || m.version > VERSION) throw new Error('newer than this version');   // i18n-ignore: a developer's message
  const v2 = m.version >= 2, at = n => (v2 ? 'Data/' + n : n);
  const p = newProject(m.name); p.created = typeof m.created === 'string' ? str(m.created, 40) : p.created;
  if (m.units && typeof m.units.length === 'string' && Object.hasOwn(LENGTH_UNITS, m.units.length)) p.units = { length: m.units.length };
  if (m.info && typeof m.info === 'object') p.info = cleanInfo(m.info);
  const skipped = [];
  const memberPath = new Map();
  for (const e of (Array.isArray(m.members) ? m.members : []).slice(0, LIMITS.members)) {
    if (!e || !MEMBER_APPS.includes(e.app) || !MEMBER_ID.test(String(e.id))) { skipped.push('member ' + str(e && e.id, 20)); continue; }
    // i18n-ignore: a path inside the project
    const want = v2 ? cleanRel(e.path) : `members/${e.id}/${safeName(e.name)}`;
    if (!want) { skipped.push(str(e.name, 60) + ' (bad path)'); continue; }   // i18n-ignore: named for the log
    let bytes = null; try { bytes = await get(want); } catch { bytes = null; }
    if (!bytes) { skipped.push(str(e.name, 60) + ' (missing)'); continue; }
    const n = Number(String(e.id).slice(1)); if (n >= p.seq) p.seq = n + 1;
    p.members.push({ id: e.id, app: e.app, name: safeName(e.name), role: e.role === 'saved' ? 'saved' : 'opened', size: bytes.length, bytes });
    if (v2) memberPath.set(e.id, want);
  }
  const lf = await get(at('links.json'));
  if (lf) {
    let l = null; try { l = JSON.parse(dec.decode(lf)); } catch { skipped.push('links.json'); }
    if (l && Number.isInteger(l.next) && l.next > 1 && l.next <= 1e7) p.linkSeq = l.next - 1;
    for (const x of (l && Array.isArray(l.links) ? l.links : []).slice(0, LIMITS.links)) {
      const from = cleanEnd(x && x.from), to = cleanEnd(x && x.to);
      if (!from || !to || !LINK_KIND.test(String(x.kind))) { skipped.push('a link'); continue; }
      // i18n-ignore: named for the log, the window only counts them
      if ([from, to].some(e => e.member && !p.members.some(mm => mm.id === e.member))) { skipped.push('a link to a missing member'); continue; }
      // BK.134: a link keeps the id its file gives it (unique, `l<n>`), else the next free one; a role outside the vocabulary is dropped (it is then derived from the kind)
      let lid = typeof x.id === 'string' && /^l[1-9][0-9]{0,6}$/.test(x.id) && !p.links.some(y => y.id === x.id) ? x.id : null;
      if (!lid) { let n = p.links.length + 1; while (p.links.some(y => y.id === 'l' + n)) n++; lid = 'l' + n; }
      p.linkSeq = Math.max(p.linkSeq | 0, Number(lid.slice(1)));
      p.links.push({ id: lid, kind: x.kind, ...(isRole(x.role) ? { role: x.role } : {}), from, to, ...(x.project ? { project: str(x.project) } : {}), ...(Array.isArray(x.keys) ? { keys: x.keys.slice(0, 500).map(k => str(k, 80)) } : {}) });
    }
  }
  const pf = await get(at(PROCESS_PATH));
  if (pf) { const text = dec.decode(pf), why = processProblem(text); if (why) skipped.push(PROCESS_PATH); else p.process = text; }
  // extension data (version 2): what the manifest lists, each inside its own Data/<plugin>/ folder, within the limits; a bad one is skipped and named
  if (v2 && Array.isArray(m.extensions)) {
    let total = 0;
    for (const e of m.extensions.slice(0, LIMITS.extFiles * 2)) {
      const plugin = e && String(e.plugin), pre = `Data/${plugin}/`, rel = e && typeof e.path === 'string' && e.path.startsWith(pre) ? cleanExtRel(e.path.slice(pre.length)) : null;   // i18n-ignore: a path, not words
      if (!e || !PLUGIN_ID.test(plugin) || !rel) { skipped.push('extension ' + str(e && e.path, 60)); continue; }   // i18n-ignore: named for the log
      if (p.ext.size >= LIMITS.extFiles) { skipped.push('extension ' + str(e.path, 60) + ' (too many)'); continue; }   // i18n-ignore: named for the log
      let bytes = null, big = false; try { bytes = await get(pre + rel, LIMITS.extFileBytes); } catch (x) { big = /too large/.test(String(x && x.message)); }
      if (!bytes) { skipped.push('extension ' + str(e.path, 60) + (big ? ' (too large)' : ' (missing)')); continue; }   // i18n-ignore: named for the log
      if (bytes.length > LIMITS.extFileBytes || (total += bytes.length) > LIMITS.extBytes) { skipped.push('extension ' + str(e.path, 60) + ' (too large)'); total -= bytes.length; continue; }   // i18n-ignore: named for the log
      p.ext.set(`${plugin}/${rel}`, bytes);
    }
  }
  // the save log: carried forward; a version 1 project starts one with the entry that says it was converted
  if (v2) {
    let hb = null; try { hb = await get(HISTORY_PATH); } catch { hb = null; }
    const h = readHistory(hb); skipped.push(...h.skipped);
    p.history = h.entries; p.truncated = h.truncated;
    const last = p.history.length ? p.history[p.history.length - 1].revision : 0;
    p.revision = Math.max(last, Number.isInteger(m.revision) && m.revision >= 0 && m.revision <= 1e9 ? m.revision : 0);
    const vh = m.versionHistory;   // the project's own choice, kept with it; anything but a clear yes is off
    if (vh && typeof vh === 'object') { p.vh.on = vh.on === true; p.vh.last = isoOk(vh.last) ? vh.last : null; }
  } else {
    const paths = layoutPaths(p);
    p.revision = 1;
    p.history = [{ revision: 1, saved: isoOk(m.saved) ? m.saved : p.created, formatVersion: 1, build: '', note: 'converted from v1', members: p.members.map(mm => memberRecord(mm, paths.get(mm.id).replace(/\/[^/]+$/, ''))) }];   // i18n-ignore: a log entry
  }
  // what the next version copy is made from: the members as they are opened (version 1: where the next save will put them)
  const lay = layoutPaths(p);
  p.baseline = new Map(p.members.map(mm => [mm.id, { path: memberPath.get(mm.id) || lay.get(mm.id), bytes: mm.bytes }]));
  if (versions) { p.vh.files = versions.files; if (versions.odd) skipped.push(versions.odd + ' optional ' + (versions.odd === 1 ? 'file' : 'files')); }   // i18n-ignore: named for the log
  return { project: p, workspace: typeof m.workspace === 'string' ? m.workspace : null, skipped };
}

/** A restore point (BK.51) copies members of every folder; of Data/ only a member directly in it, never the project's own files or a plug-in's folder. */
const OWN_DATA = new Set(['manifest.json', 'links.json', 'history.json', PROCESS_PATH, 'lock.json']);
/** Is `rel` a clean path of a version copy (`version_history/<stamp>/<Folder>/…`)? The zip reader and the .supercad reader both ask. */
export function versionRelOk(rel) {
  const seg = String(rel ?? '').split('/');
  return !(seg.length < 4 || seg.length > 8 || seg[0] !== VERSION_DIR || !VERSION_STAMP.test(seg[1]) || !FOLDERS.includes(seg[2]) || (seg[2] === 'Data' && (seg.length !== 4 || OWN_DATA.has(seg[3].toLowerCase()))) || seg.some(x => !x || x === '.' || x === '..' || x !== safeName(x)));
}
/** The project of a tree of files however it was stored: `get(path)` → bytes or null, `versions` = { files: Map, odd } or null. Every check of the zip reader applies (super-supercad.js opens a .supercad through this). */
export const fromFiles = (get, versions = null) => readProject(get, versions);
/** → { project, workspace, skipped } for a .ccproject (version 1 or 2, stored or deflated), or throws when this is not a project. */
export async function fromBytes(bytes) {
  const files = await unzip(bytes, { soft: /^(?:[^/]+\/)?(?:version_history\/|Data\/[a-z][a-z0-9-]{0,31}\/)/ });
  const key = [...files.keys()].find(k => /^(?:[^/]+\/)?Data\/manifest\.json$/.test(k));
  const base = key ? key.slice(0, key.length - 'Data/manifest.json'.length) : '';
  // the version history rides along when it is clean: `version_history/<stamp>/Drawings/<path>` only; anything else, or too much, is left out (never fatal)
  const vfiles = new Map(); let odd = files.softSkipped | 0;
  for (const [k, f] of files) {
    if (!k.startsWith(base + VERSION_DIR + '/')) continue;
    const rel = k.slice(base.length);
    if (!versionRelOk(rel) || vfiles.size >= LIMITS.versionFiles) { odd++; continue; }
    vfiles.set(rel, f.bytes);
  }
  return readProject(async path => { const f = files.get(base + path); return f ? f.bytes : null; }, { files: vfiles, odd });
}

/**
 * → the same as fromBytes, from a project FOLDER: `dir` is a directory handle (showDirectoryPicker) of the project folder, or of a folder that holds one.
 * Only the files the manifest names are read, each checked against the size limits.
 */
export async function fromFolder(dir) {
  const sub = async (d, name) => { try { return await d.getDirectoryHandle(name); } catch { return null; } };
  const hasManifest = async d => { const data = d && await sub(d, 'Data'); if (!data) return false; try { await data.getFileHandle('manifest.json'); return true; } catch { return false; } };
  let base = dir;
  if (!(await hasManifest(base))) {
    base = null; let seen = 0;
    for await (const [, h] of dir.entries()) { if (++seen > 50) break; if (h.kind === 'directory' && await hasManifest(h)) { base = h; break; } }
    if (!base) throw new Error('not a project folder');   // i18n-ignore: a developer's message
  }
  let total = 0;
  const get = async (path, limit = LIMITS.memberBytes) => {
    const seg = path.split('/'); let d = base;
    for (const s of seg.slice(0, -1)) { d = await sub(d, s); if (!d) return null; }
    let fh; try { fh = await d.getFileHandle(seg[seg.length - 1]); } catch { return null; }
    const f = await fh.getFile();
    if (f.size > limit || (total += f.size) > LIMITS.totalBytes) throw new Error('too large');   // i18n-ignore: a developer's message
    return new Uint8Array(await f.arrayBuffer());
  };
  const r = await readProject(get);
  r.folder = base;   // the project folder itself (the picked one, or the one inside it): the version history lives beside Data/
  return r;
}

/** Is this a project file? (name or first bytes: a zip). */
export const isProjectName = name => PROJECT_EXTS.some(x => String(name || '').toLowerCase().endsWith(x));
export const isSupercadName = name => String(name || '').toLowerCase().endsWith(EXT_SUPERCAD);
