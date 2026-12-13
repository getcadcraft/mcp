// SPDX-License-Identifier: Apache-2.0
/**
 * super-time.js — time zones for SuperCad Studio, in ONE DOM-free module (owner 2026-11-01: store everything as UTC, show it in the person's own time zone).
 * Tested in Node (bin/test-super-time.mjs). The host (super-plugins.js) hands these to every plugin as `api.time`; the plugins' own data modules import it for
 * their pure date work. It uses only `Intl` (the browser's own zone database), so it knows every IANA zone the browser knows and nothing else.
 *
 * THE RULES
 *   · An INSTANT (a moment: when a note was written, a timer started, a meeting begins) is stored as an ISO 8601 UTC string ending in `Z`: 'YYYY-MM-DDTHH:MM:SS.mmmZ'.
 *   · A DATE (a task's due day, an all-day event) is a calendar day 'YYYY-MM-DD' with NO zone: it means that day wherever the person is. It is never converted.
 *   · What the person sees and types is the wall clock of their chosen zone (Settings › SuperCad Studio › Time zone; default: this computer's zone). These helpers do the conversion both ways.
 *   · A wall-clock time that does not exist (the hour skipped when the clocks go forward) is moved FORWARD by the length of the gap (02:30 becomes 03:30); a wall-clock time
 *     that happens twice (the hour repeated when the clocks go back) means the FIRST one (the earlier instant, still on summer time). parseLocal() says which happened (`adjusted`).
 *   · A floating value from an older or hand-edited file ('YYYY-MM-DDTHH:MM', no Z) is read as a wall clock in the zone passed to toUtcIso() (the callers pass this browser's zone) and
 *     is written back as UTC on the next save.
 */
export const STORE_KEY = 'cc-super-timezone';

const FLOATING = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;
const ZULU = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const HM = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const p2 = n => String(n).padStart(2, '0');
const DAY_MS = 86400000;

/* ---------------------------------------------------------------- zones */

/** The zone this computer is in ('UTC' when the browser will not say). */
export function localZone() {
  try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z && isZone(z)) return z; } catch { /* below */ }
  return 'UTC';
}
const fmtCache = new Map();
function wallFormatter(zone) {
  let f = fmtCache.get(zone);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); fmtCache.set(zone, f); }
  return f;
}
/** Is this an IANA zone name the browser knows? */
export function isZone(z) {
  if (typeof z !== 'string' || !z || z.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(z)) return false;
  try { wallFormatter(z); return true; } catch { return false; }
}
/** The zones the person can pick: the browser's own list, with UTC first. */
export function listZones() {
  let z = []; try { z = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []; } catch { z = []; }
  const out = ['UTC', ...z.filter(x => x !== 'UTC')];
  const here = localZone(); if (!out.includes(here)) out.push(here);
  return out;
}
/** A zone from untrusted text, or the fallback. */
export const zoneOr = (z, fallback = localZone()) => (isZone(z) ? z : fallback);

/* ---------------------------------------------------------------- wall clock of an instant */

/** The wall clock of an instant (ms) in a zone: { y, mo, d, h, mi, s, dow } (dow 0 = Sunday). */
export function parts(zone, ms) {
  const o = {};
  for (const p of wallFormatter(zone).formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = +p.value;
  const h = o.hour === 24 ? 0 : o.hour;
  const dow = new Date(Date.UTC(o.year, o.month - 1, o.day)).getUTCDay();
  return { y: o.year, mo: o.month, d: o.day, h, mi: o.minute, s: o.second, dow };
}
/** Minutes the zone is EAST of UTC at an instant (ms): +330 for India, −300 for New York in winter. */
export function offsetMinutes(zone, ms) {
  const p = parts(zone, Math.floor(ms / 1000) * 1000);
  return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000) / 60000);
}
/** The same as an offset text: '+05:30', '-04:00', 'Z' for 0. */
export function offsetText(minutes, { colon = true } = {}) {
  if (!minutes) return colon ? 'Z' : '+0000';
  const a = Math.abs(minutes), s = minutes < 0 ? '-' : '+';
  return s + p2(Math.floor(a / 60)) + (colon ? ':' : '') + p2(a % 60);
}
/** The calendar day an instant falls on in a zone, 'YYYY-MM-DD'. */
export function dayOf(iso, zone) {
  const ms = Date.parse(iso); if (isNaN(ms)) return '';
  const p = parts(zone, ms); return `${p.y}-${p2(p.mo)}-${p2(p.d)}`;
}
/** Today's date in a zone. */
export const todayIn = (zone, now = Date.now()) => dayOf(new Date(now instanceof Date ? now.getTime() : now).toISOString(), zone);
/** A day plus n days ('YYYY-MM-DD'; pure calendar arithmetic, no zone). */
export function addDays(day, n) { const m = DAY.exec(day); if (!m) return ''; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n)); return d.toISOString().slice(0, 10); }
/** Day of the week of a calendar day: 0 = Sunday. */
export function weekdayOf(day) { const m = DAY.exec(day); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay() : -1; }
/** Is this a real calendar day? */
export function isDay(s) { const m = DAY.exec(String(s ?? '')); if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; }
/** Days from one calendar day to another (to − from). */
export function daysBetween(from, to) { const a = DAY.exec(from), b = DAY.exec(to); if (!a || !b) return NaN; return Math.round((Date.UTC(+b[1], +b[2] - 1, +b[3]) - Date.UTC(+a[1], +a[2] - 1, +a[3])) / DAY_MS); }

/* ---------------------------------------------------------------- local → instant */

/**
 * A wall clock in a zone → the instant. `wall` = { y, mo, d, h, mi, s }. → { ms, adjusted: null | 'gap' | 'ambiguous' }.
 * gap (the time does not exist): moved forward by the gap's length. ambiguous (it happens twice): the first, earlier one.
 */
export function wallToInstant(zone, wall) {
  const guess = Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s || 0);
  const before = offsetMinutes(zone, guess - DAY_MS), after = offsetMinutes(zone, guess + DAY_MS);
  const cands = [];
  for (const off of new Set([before, after])) { const c = guess - off * 60000; if (offsetMinutes(zone, c) === off) cands.push(c); }
  if (cands.length === 1) return { ms: cands[0], adjusted: null };
  if (cands.length > 1) return { ms: Math.min(...cands), adjusted: 'ambiguous' };
  return { ms: guess - before * 60000, adjusted: 'gap' };   // the clocks skipped this time: use the offset from before the change, which lands after the gap
}
/** A date 'YYYY-MM-DD' and a time 'HH:MM' (or HH:MM:SS) typed in a zone → { iso, adjusted } or null when either is not valid. */
export function parseLocal(dateStr, timeStr, zone) {
  const d = DAY.exec(String(dateStr ?? '').trim()), t = HM.exec(String(timeStr ?? '').trim());
  if (!d || !t || !isDay(d[0]) || +t[1] > 23 || +t[2] > 59 || +(t[3] || 0) > 59 || !isZone(zone)) return null;
  const r = wallToInstant(zone, { y: +d[1], mo: +d[2], d: +d[3], h: +t[1], mi: +t[2], s: +(t[3] || 0) });
  return { iso: new Date(r.ms).toISOString(), adjusted: r.adjusted };
}
/** A <input type="datetime-local"> value 'YYYY-MM-DDTHH:MM' typed in a zone → { iso, adjusted } or null. */
export function fromLocalInput(value, zone) {
  const m = FLOATING.exec(String(value ?? '').trim()); if (!m) return null;
  return parseLocal(`${m[1]}-${m[2]}-${m[3]}`, `${m[4]}:${m[5]}:${m[6] || '00'}`, zone);
}
/** An instant → the value for a datetime-local input in a zone ('YYYY-MM-DDTHH:MM'). '' for a bad instant. */
export function toLocalInput(iso, zone) {
  const ms = Date.parse(iso); if (isNaN(ms)) return '';
  const p = parts(zone, ms); return `${p.y}-${p2(p.mo)}-${p2(p.d)}T${p2(p.h)}:${p2(p.mi)}`;
}
/** An instant → 'HH:MM' on the wall clock of a zone. */
export function timeOf(iso, zone) { const v = toLocalInput(iso, zone); return v ? v.slice(11) : ''; }

/**
 * Any time value from a file → an ISO UTC string, or ''. A Z string is normalised; a floating 'YYYY-MM-DDTHH:MM[:SS]' is read as a wall clock in `zone` (callers pass the
 * browser's zone: that is what an older build meant) and is rewritten as UTC on the next save. Anything else is ''.
 */
export function toUtcIso(v, zone = localZone()) {
  const s = String(v ?? '').trim();
  if (ZULU.test(s)) { const ms = Date.parse(s); return isNaN(ms) ? '' : new Date(ms).toISOString(); }
  const r = fromLocalInput(s, zone); return r ? r.iso : '';
}
/** Is this a stored instant in the one allowed form (UTC, ending in Z)? */
export const isInstant = v => typeof v === 'string' && ZULU.test(v) && !isNaN(Date.parse(v));

/* ---------------------------------------------------------------- display */

/**
 * An instant → text in a zone, in the person's language. `o` = { locale?, date?: 'full'|'long'|'medium'|'short'|false, time?: 'short'|'medium'|false, zoneName?: bool }.
 * The default is a medium date and a short time. A bad instant comes back as ''.
 */
export function format(iso, zone, o = {}) {
  const ms = Date.parse(iso); if (isNaN(ms)) return '';
  const opt = { timeZone: zoneOr(zone) };
  const date = o.date === undefined ? 'medium' : o.date, time = o.time === undefined ? 'short' : o.time;
  if (date) opt.dateStyle = date;
  if (time) opt.timeStyle = time;
  if (!date && !time) opt.dateStyle = 'medium';
  if (o.zoneName && time) { delete opt.timeStyle; Object.assign(opt, date ? { dateStyle: date } : {}, { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }); }
  try { return new Intl.DateTimeFormat(o.locale || undefined, opt).format(ms); } catch { return new Date(ms).toISOString(); }
}
/** A calendar day (no zone) → text in the person's language ('21 Nov 2026'). */
export function formatDay(day, o = {}) {
  const m = DAY.exec(String(day ?? '')); if (!m) return '';
  try { return new Intl.DateTimeFormat(o.locale || undefined, { timeZone: 'UTC', dateStyle: o.date || 'medium' }).format(Date.UTC(+m[1], +m[2] - 1, +m[3])); } catch { return day; }
}
/** The zone's name for a person: 'Auckland (UTC+13:00)'. */
export function zoneLabel(zone, now = Date.now()) {
  const off = offsetMinutes(zone, now), a = Math.abs(off);
  return `${zone.replace(/_/g, ' ')} (UTC${off < 0 ? '−' : '+'}${p2(Math.floor(a / 60))}:${p2(a % 60)})`;   // i18n-ignore: a zone name and an offset, not words
}

/* ---------------------------------------------------------------- the person's chosen zone (kept by the host) */

/**
 * The chosen zone: a storage-like { getItem, setItem } holds the person's choice ('' or missing = this computer's zone). Returns { get(), choice(), set(z), onChange(fn) }.
 * get() is always a real zone (a bad stored value falls back to this computer's zone); choice() is what was chosen ('' = this computer's). set('') goes back to this computer's zone.
 */
export function createZone(storage) {
  const listeners = new Set();
  const stored = () => { try { const v = storage && storage.getItem(STORE_KEY); return typeof v === 'string' && isZone(v) ? v : ''; } catch { return ''; } };
  return {
    get: () => stored() || localZone(),
    choice: () => stored(),
    set(z) {
      const v = z === '' || z == null ? '' : String(z);
      if (v && !isZone(v)) return false;
      try { if (storage) { if (v) storage.setItem(STORE_KEY, v); else if (storage.removeItem) storage.removeItem(STORE_KEY); else storage.setItem(STORE_KEY, ''); } } catch { /* this tab keeps it until reload */ }
      for (const f of [...listeners]) { try { f(); } catch { /* a listener must not stop the others */ } }
      return true;
    },
    onChange(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/* ---------------------------------------------------------------- reading older or hand-edited files */

/** The keys that hold an INSTANT in the plugins' files (a floating value under one of them is read as a wall clock, see toUtcIso). Text fields are never touched. */
export const TIME_KEYS = new Set(['time', 'editedAt', 'removedAt', 'at', 'start', 'end', 'pausedAt', 'seen', 'doneAt']);
/** A JSON.parse reviver: a floating 'YYYY-MM-DDTHH:MM' under a time key becomes ISO UTC (read in THIS BROWSER's zone: what the build that wrote it meant); everything else is left alone. */
export function reviveTimes(key, value) {
  if (typeof value === 'string' && TIME_KEYS.has(key) && FLOATING.test(value)) { const iso = toUtcIso(value, localZone()); return iso || value; }
  return value;
}
