import { db } from '../db/db';
import { SLOT_NAMES, SLOT_ORDER } from '../data/library';
import type { Exercise, ExType, Muscle, SessionSlot, SlotId } from '../types';

export async function getExercises(): Promise<Record<string, Exercise>> {
  const out: Record<string, Exercise> = {};
  for (const ex of await db.exercises.toArray()) out[ex.id] = ex;
  return out;
}

export async function getExercise(id: string): Promise<Exercise | null> {
  return (await db.exercises.get(id)) ?? null;
}

export function slotName(slot: SessionSlot): string {
  return SLOT_NAMES[slot] ?? slot;
}

export async function getTemplates(): Promise<Record<SlotId, string[]>> {
  const out = {} as Record<SlotId, string[]>;
  for (const slot of SLOT_ORDER) out[slot] = [...((await db.templates.get(slot))?.ids ?? [])];
  return out;
}

export async function setAvoid(id: string, avoid: boolean): Promise<void> {
  const n = await db.exercises.update(id, { avoid });
  if (n === 0 && !(await db.exercises.get(id))) throw new Error('Exercise not found.');
}

export const INCREMENT_ERROR = 'Increment must be above 0.';

export function validateIncrement(inc: number): string | null {
  return Number.isFinite(inc) && inc > 0 && inc <= 50 ? null : INCREMENT_ERROR;
}

export async function setIncrement(id: string, increment: number): Promise<void> {
  const err = validateIncrement(increment);
  if (err) throw new Error(err);
  const n = await db.exercises.update(id, { increment });
  if (n === 0 && !(await db.exercises.get(id))) throw new Error('Exercise not found.');
}

export interface NewExercise {
  name: string;
  type: ExType;
  primary: Muscle;
  equipment: Exercise['equipment'];
  lower: boolean;
  kneeSensitive: boolean;
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Adds a custom exercise and links it both ways with same-muscle exercises so it shows in swap lists. */
export async function addCustomExercise(input: NewExercise): Promise<Exercise> {
  const name = input.name.trim();
  if (!name) throw new Error('Enter a name.');
  return db.transaction('rw', db.exercises, async () => {
    const all = await db.exercises.toArray();
    const taken = new Set(all.map((e) => e.id));
    const base = `custom-${slug(name) || 'exercise'}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    const peers = all.filter((e) => !e.avoid && e.primary.includes(input.primary));
    const ex: Exercise = {
      id, name, type: input.type, primary: [input.primary], secondary: [], equipment: input.equipment,
      increment: input.lower ? 2.5 : input.equipment === 'dumbbell' ? 2 : 2.5,
      lower: input.lower, kneeSensitive: input.lower && input.kneeSensitive,
      alternatives: peers.map((e) => e.id), avoid: false,
    };
    await db.exercises.add(ex);
    await db.exercises.bulkPut(peers.map((e) => ({ ...e, alternatives: [...e.alternatives, id] })));
    return ex;
  });
}

export async function setTemplate(slot: SlotId, ids: string[]): Promise<void> {
  if (!SLOT_ORDER.includes(slot)) throw new Error('Unknown workout.');
  if (new Set(ids).size !== ids.length) throw new Error('An exercise appears twice in this workout.');
  await db.transaction('rw', [db.exercises, db.templates], async () => {
    const found = await db.exercises.bulkGet(ids);
    if (found.some((e) => !e)) throw new Error('Exercise not found.');
    await db.templates.put({ slot, ids: [...ids] });
  });
}

/** Workout slots in rotation order. */
export const SLOTS: readonly SlotId[] = SLOT_ORDER;

// ---- Finding, merging and fixing your own exercises

const words = (s: string) => s.toLowerCase().normalize('NFKD').split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));

/**
 * Exercises whose name contains every word typed (as the start of a word, any order, "tricep"
 * finds "triceps"). Avoided and excluded ones are left out. At most 5, closest names first.
 */
export function searchExercises(query: string, lib: Record<string, Exercise>, exclude: string[] = []): Exercise[] {
  const q = words(query);
  if (query.trim().length < 2 || q.length === 0) return [];
  return Object.values(lib)
    .filter((e) => !e.avoid && !exclude.includes(e.id))
    .map((e) => ({ e, w: words(e.name) }))
    .filter(({ w }) => q.every((t) => w.some((x) => x.startsWith(t))))
    .sort((a, b) => (a.w.length - b.w.length) || a.e.name.localeCompare(b.e.name))
    .slice(0, 5)
    .map(({ e }) => e);
}

const isCustom = (id: string) => id.startsWith('custom-');

/**
 * Fold one of your own exercises into another exercise (e.g. a typed "Lat Pulldown" into the
 * library's "Lat pulldown"): every logged set moves over, the plan uses the other one, and yours
 * is removed. Sets from the same workout are joined.
 */
export async function mergeExercise(fromId: string, toId: string): Promise<void> {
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

/** Change which muscle one of your own exercises works; it moves to that muscle's swap lists. */
export async function setPrimaryMuscle(id: string, muscle: Muscle): Promise<void> {
  if (!isCustom(id)) throw new Error('Only your own exercises can be changed.');
  await db.transaction('rw', db.exercises, async () => {
    const all = await db.exercises.toArray();
    const ex = all.find((e) => e.id === id);
    if (!ex) throw new Error('Exercise not found.');
    const peers = all.filter((e) => e.id !== id && !e.avoid && e.primary.includes(muscle));
    const changed = all.filter((e) => e.id !== id).flatMap((e) => {
      const has = e.alternatives.includes(id);
      const should = peers.includes(e);
      if (has === should) return [];
      return [{ ...e, alternatives: should ? [...e.alternatives, id] : e.alternatives.filter((a) => a !== id) }];
    });
    await db.exercises.bulkPut([...changed, { ...ex, primary: [muscle], secondary: [], alternatives: peers.map((e) => e.id) }]);
  });
}
