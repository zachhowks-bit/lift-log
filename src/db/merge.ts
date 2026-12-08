import type { LiftLogDB } from './db';
import type { Exercise } from '../types';

const isCustom = (id: string) => id.startsWith('custom-');

/**
 * Fold one of your own exercises into another exercise (e.g. a typed "Lat Pulldown" into the
 * library's "Lat pulldown"): every logged set moves over, the plan uses the other one, and yours
 * is removed. Sets from the same workout are joined.
 */
export async function mergeInto(db: LiftLogDB, fromId: string, toId: string): Promise<void> {
  if (!isCustom(fromId)) throw new Error('Only your own exercises can be merged.');
  if (fromId === toId) throw new Error('Pick a different exercise.');
  await db.transaction('rw', [db.exercises, db.templates, db.sessions, db.programState], async () => {
    const [from, to] = await db.exercises.bulkGet([fromId, toId]);
    if (!from || !to) throw new Error('Exercise not found.');
    for (const s of await db.sessions.toArray()) {
      const src = s.entries.find((e) => e.exerciseId === fromId);
      if (!src) continue;
      const dst = s.entries.find((e) => e.exerciseId === toId);
      if (dst) {
        dst.sets.push(...src.sets);
        s.entries = s.entries.filter((e) => e !== src);
      } else {
        src.exerciseId = toId;
        src.prescription = { ...src.prescription, exerciseId: toId };
      }
      await db.sessions.put(s);
    }
    for (const t of await db.templates.toArray()) {
      if (!t.ids.includes(fromId)) continue;
      const ids: string[] = [];
      for (const id of t.ids.map((x) => (x === fromId ? toId : x))) if (!ids.includes(id)) ids.push(id);
      await db.templates.put({ ...t, ids });
    }
    const all = await db.exercises.toArray();
    await db.exercises.bulkPut(all.filter((e) => e.alternatives.includes(fromId))
      .map((e) => ({ ...e, alternatives: e.alternatives.filter((a) => a !== fromId) })));
    await db.exercises.delete(fromId);
    const st = await db.programState.get('main');
    if (st && st.setsByExercise[fromId] !== undefined) {
      const { [fromId]: n, ...rest } = st.setsByExercise;
      await db.programState.put({ ...st, setsByExercise: { ...rest, [toId]: rest[toId] ?? n } });
    }
  });
}


const words = (s: string) => s.toLowerCase().normalize('NFKD').split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
/** Words that only say which equipment: "Tricep pushdown" and "Cable triceps pushdown" are the same move. */
const QUALIFIERS = new Set(['cable', 'machine', 'dumbbell', 'barbell']);

/**
 * The single library exercise that one of your own exercises duplicates, or null. Names must use
 * the same words in any order, apart from equipment words ("Preacher Barbell Curl" = "Preacher curl
 * (barbell)", "Tricep Pushdown" = "Cable triceps pushdown", but "Pec deck" ≠ "Reverse pec deck").
 */
export function duplicateOf(custom: Exercise, all: Exercise[]): Exercise | null {
  const w = new Set(words(custom.name));
  if (w.size === 0) return null;
  const scored = all.flatMap((e) => {
    if (isCustom(e.id) || e.avoid) return [];
    const v = new Set(words(e.name));
    const diff = [...w].filter((x) => !v.has(x)).concat([...v].filter((x) => !w.has(x)));
    return diff.every((x) => QUALIFIERS.has(x)) ? [{ e, d: diff.length }] : [];
  });
  // The closest name wins: "Preacher Barbell Curl" is "Preacher curl (barbell)", not "(machine)".
  const best = Math.min(...scored.map((x) => x.d));
  const hits = scored.filter((x) => x.d === best);
  return hits.length === 1 ? hits[0].e : null;
}

/** Merge every one of your own exercises that duplicates a library one. Returns [from, to] names. */
export async function mergeDuplicates(db: LiftLogDB): Promise<[string, string][]> {
  const all = await db.exercises.toArray();
  const done: [string, string][] = [];
  for (const c of all.filter((e) => isCustom(e.id))) {
    const to = duplicateOf(c, all);
    if (!to) continue;
    await mergeInto(db, c.id, to.id);
    done.push([c.name, to.name]);
  }
  return done;
}
