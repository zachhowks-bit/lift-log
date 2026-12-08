import { db } from '../db/db';
import { SLOT_ORDER } from '../data/library';
import type { ProgramState, Session } from '../types';
import { getActiveSession, startSession } from './session';

/**
 * Skipping a workout: the rotation moves on to the next one and the skipped workout is remembered,
 * so Home can offer it again ("Do Legs B now"). Only the most recent skip is kept. A skip is not a
 * workout: it doesn't count toward the block.
 */

async function state(): Promise<ProgramState> {
  const s = await db.programState.get('main');
  if (!s) throw new Error('App data is missing. Reopen the app.');
  return s;
}

function moveOn(s: ProgramState, now: number): ProgramState {
  return {
    ...s,
    skipped: { slot: SLOT_ORDER[s.nextSlotIndex % SLOT_ORDER.length], at: now },
    nextSlotIndex: (s.nextSlotIndex + 1) % SLOT_ORDER.length,
  };
}

/** Skip the next workout in the rotation. */
export async function skipNextWorkout(now: number): Promise<ProgramState> {
  return db.transaction('rw', [db.sessions, db.programState], async () => {
    if (await getActiveSession()) throw new Error('Finish or skip the open workout first.');
    const next = moveOn(await state(), now);
    await db.programState.put(next);
    return next;
  });
}

/**
 * Skip a workout that was opened but has nothing logged. It is thrown away; for a normal workout
 * the rotation moves on and it is remembered as skipped. Backing out of a make-up workout just
 * leaves the skipped one waiting.
 */
export async function skipOpenWorkout(sessionId: number, now: number): Promise<ProgramState> {
  return db.transaction('rw', [db.sessions, db.programState], async () => {
    const s: Session | undefined = await db.sessions.get(sessionId);
    if (!s || s.finishedAt !== null) throw new Error('That workout is not open any more.');
    if (s.entries.some((e) => e.sets.length > 0)) throw new Error('Sets are logged: finish this workout instead.');
    await db.sessions.delete(sessionId);
    const cur = await state();
    if (s.makeUp) return cur;
    // An open normal workout is always the rotation's current slot, so moving on skips exactly it.
    const next = moveOn(cur, now);
    await db.programState.put(next);
    return next;
  });
}

/** Start the skipped workout now. Finishing it doesn't move the rotation. */
export async function startSkippedWorkout(now: number): Promise<Session> {
  return startSession(now, true);
}

/** Forget the skipped workout ("Carry on with the plan"). */
export async function dismissSkipped(): Promise<void> {
  await db.transaction('rw', db.programState, async () => {
    await db.programState.put({ ...(await state()), skipped: null });
  });
}
