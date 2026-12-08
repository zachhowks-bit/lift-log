import { EXERCISES, LEGACY_SLOTS, SLOT_ORDER, TEMPLATES, initialProgramState } from '../data/library';
import type { LegacySlotId, Muscle, ProgramState, Session, SessionSlot } from '../types';
import type { LiftLogDB } from './db';
import { mergeDuplicates } from './merge';

/** Where the new rotation continues after the last workout done on the old Upper/Lower plan. */
const NEXT_AFTER_LEGACY: Record<LegacySlotId, number> = {
  upperA: SLOT_ORDER.indexOf('pullA'), // last was push-heavy → pull next
  upperB: SLOT_ORDER.indexOf('legsA'), // last was pull-heavy → legs next
  lowerA: SLOT_ORDER.indexOf('pushA'),
  lowerB: SLOT_ORDER.indexOf('pushA'),
};

const isLegacy = (s: SessionSlot): s is LegacySlotId => (LEGACY_SLOTS as string[]).includes(s);

/**
 * v1 → v2: adds the new exercises (keeps the owner's edits and custom ones), replaces the
 * Upper/Lower templates with Push/Pull/Legs A/B, and continues the rotation sensibly.
 * Logged workouts are never changed. Safe to run more than once. Call inside a rw transaction
 * on exercises, templates, programState, settings, sessions.
 */
export async function migrateToV2(db: LiftLogDB): Promise<boolean> {
  const settings = await db.settings.get('main');
  if (settings && settings.schemaVersion >= 2) return false;

  const have = new Set((await db.exercises.toArray()).map((e) => e.id));
  await db.exercises.bulkAdd(EXERCISES.filter((e) => !have.has(e.id)));
  const row = await db.exercises.get('chestSupportedRow');
  if (row && row.name === 'Chest-supported row') await db.exercises.update(row.id, { name: 'Chest-supported T-bar row' });
  // Link the new gym exercises into existing swap lists.
  for (const id of ['machineChestPress', 'latPulldown', 'legPress', 'chestSupportedRow']) {
    const cur = await db.exercises.get(id);
    const def = EXERCISES.find((e) => e.id === id);
    if (!cur || !def) continue;
    const merged = [...new Set([...cur.alternatives, ...def.alternatives])];
    if (merged.length !== cur.alternatives.length) await db.exercises.update(id, { alternatives: merged });
  }

  await db.templates.bulkDelete(LEGACY_SLOTS as unknown as never[]);
  await db.templates.bulkPut(SLOT_ORDER.map((slot) => ({ slot, ids: [...TEMPLATES[slot]] })));

  const prev = await db.programState.get('main');
  const fresh = initialProgramState();
  if (prev) {
    const finished = (await db.sessions.toArray()).filter((s: Session) => s.finishedAt !== null)
      .sort((a, b) => b.startedAt - a.startedAt);
    const last = finished[0]?.slot;
    const volumeTargets = { ...fresh.volumeTargets } as Record<Muscle, number>;
    const next: ProgramState = {
      ...prev,
      volumeTargets,
      nextSlotIndex: last && isLegacy(last) ? NEXT_AFTER_LEGACY[last] : 0,
    };
    await db.programState.put(next);
  } else {
    await db.programState.put(fresh);
  }
  await db.settings.put({ lastBackupAt: null, ...settings, id: 'main', schemaVersion: 2 });
  return true;
}

/** v2 → v3: merge own exercises that duplicate a library exercise (once; later ones are left alone). */
export async function migrateToV3(db: LiftLogDB): Promise<[string, string][]> {
  const settings = await db.settings.get('main');
  if (!settings || settings.schemaVersion >= 3) return [];
  const merged = await mergeDuplicates(db);
  await db.settings.put({ ...settings, schemaVersion: 3 });
  return merged;
}

/**
 * Before skipping existed, the only way past a workout was to open it and finish it with nothing
 * logged. Each such empty finished workout becomes a skip: it is removed (it never counted as
 * training), the block count it added is taken back, and the latest one whose workout hasn't been
 * done since is offered again on Home. The rotation is not touched. Safe to run on every start.
 */
export async function emptyWorkoutsToSkips(db: LiftLogDB): Promise<number> {
  const all = (await db.sessions.toArray()).sort((a, b) => a.startedAt - b.startedAt);
  const active = new Set<string>(SLOT_ORDER);
  const empty = all.filter((s) => s.finishedAt !== null && active.has(s.slot) && s.entries.every((e) => e.sets.length === 0));
  if (empty.length === 0) return 0;
  const state = await db.programState.get('main');
  if (!state) return 0;
  let sessionsInBlock = state.sessionsInBlock;
  for (const s of empty) {
    await db.sessions.delete(s.id!);
    if (s.blockNumber === state.blockNumber && sessionsInBlock > 0) sessionsInBlock--;
  }
  let skipped = state.skipped ?? null;
  if (!skipped) {
    const gone = new Set(empty.map((s) => s.id));
    const kept = all.filter((s) => !gone.has(s.id) && s.finishedAt !== null);
    for (const s of [...empty].reverse()) {
      if (!kept.some((k) => k.slot === s.slot && k.startedAt > s.startedAt)) {
        skipped = { slot: s.slot as (typeof SLOT_ORDER)[number], at: s.startedAt };
        break;
      }
    }
  }
  await db.programState.put({ ...state, sessionsInBlock, skipped });
  return empty.length;
}
