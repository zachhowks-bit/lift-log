import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ensureSeeded } from '../db/db';
import { SLOT_ORDER } from '../data/library';
import { finishSession, logSet, startNextSession } from './session';
import { dismissSkipped, skipNextWorkout, skipOpenWorkout, startSkippedWorkout } from './skip';
import type { Session, SetLog } from '../types';

const set = (o: Partial<SetLog> = {}): SetLog => ({
  weight: 60, fullReps: 8, partialReps: 0, rir: 2, restTakenSec: null, restSkipped: false, kneePain: null, ...o,
});
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const state = async () => (await db.programState.get('main'))!;
const nextSlot = async () => SLOT_ORDER[(await state()).nextSlotIndex];

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureSeeded();
});

async function finishWithASet(s: Session, at: number) {
  await logSet(s.id!, s.entries[0].exerciseId, set(), at + 1);
  await finishSession(s.id!, at + 3_600_000);
}

describe('skipping a workout', () => {
  it('moves on to the next workout and remembers the skipped one', async () => {
    expect(await nextSlot()).toBe('pushA');
    await skipNextWorkout(T0);
    expect(await nextSlot()).toBe('pullA');
    expect((await state()).skipped).toEqual({ slot: 'pushA', at: T0 });
    expect((await state()).sessionsInBlock).toBe(0); // a skip isn't a workout
    expect(await db.sessions.count()).toBe(0);
  });

  it('doing the skipped workout later keeps the rotation where it was', async () => {
    await skipNextWorkout(T0); // skip Push A, next is Pull A
    const s = await startSkippedWorkout(T0 + DAY);
    expect(s.slot).toBe('pushA');
    expect(s.makeUp).toBe(true);
    await finishWithASet(s, T0 + DAY);
    expect(await nextSlot()).toBe('pullA');
    expect((await state()).skipped).toBeNull();
    expect((await state()).sessionsInBlock).toBe(1);
  });

  it('carrying on with the plan keeps the offer open until that workout comes round again', async () => {
    await skipNextWorkout(T0); // skip Push A
    for (let i = 1; i <= 5; i++) {
      await finishWithASet(await startNextSession(T0 + i * DAY), T0 + i * DAY); // Pull A, Legs A, Push B, Pull B, Legs B
      if (i < 5) expect((await state()).skipped?.slot).toBe('pushA');
    }
    // Pull A, Legs A, Push B, Pull B, Legs B done; Push A is next in the rotation now.
    expect(await nextSlot()).toBe('pushA');
    await finishWithASet(await startNextSession(T0 + 6 * DAY), T0 + 6 * DAY);
    expect((await state()).skipped).toBeNull(); // did Push A in the normal rotation
  });

  it('skipping again replaces the older skip; "Forget it" clears it', async () => {
    await skipNextWorkout(T0);
    await skipNextWorkout(T0 + 1);
    expect((await state()).skipped).toEqual({ slot: 'pullA', at: T0 + 1 });
    await dismissSkipped();
    expect((await state()).skipped).toBeNull();
  });

  it('cannot skip while a workout is open; an empty open workout can be skipped instead', async () => {
    const s = await startNextSession(T0);
    await expect(skipNextWorkout(T0)).rejects.toThrow('Finish or skip the open workout first.');
    await skipOpenWorkout(s.id!, T0 + 60_000);
    expect(await db.sessions.count()).toBe(0);
    expect(await nextSlot()).toBe('pullA');
    expect((await state()).skipped?.slot).toBe('pushA');
  });

  it('backing out of a make-up workout leaves the skipped one waiting', async () => {
    await skipNextWorkout(T0);
    const s = await startSkippedWorkout(T0 + DAY);
    await skipOpenWorkout(s.id!, T0 + DAY);
    expect(await nextSlot()).toBe('pullA');
    expect((await state()).skipped?.slot).toBe('pushA');
  });

  it('an open workout with sets logged cannot be skipped', async () => {
    const s = await startNextSession(T0);
    await logSet(s.id!, s.entries[0].exerciseId, set(), T0 + 1);
    await expect(skipOpenWorkout(s.id!, T0)).rejects.toThrow('Sets are logged: finish this workout instead.');
  });

  it('startSkippedWorkout needs a skipped workout', async () => {
    await expect(startSkippedWorkout(T0)).rejects.toThrow('No skipped workout to do.');
  });
});

describe('old empty workouts become skips (one-time cleanup)', () => {
  it('a finished workout with nothing logged is turned into a skip on start', async () => {
    // How the 8 Dec Legs B looked: opened, then finished a minute later with nothing logged.
    await finishWithASet(await startNextSession(T0), T0); // Push A
    const empty = await startNextSession(T0 + DAY); // Pull A
    await finishSession(empty.id!, T0 + DAY + 60_000);
    await finishWithASet(await startNextSession(T0 + DAY + 120_000), T0 + DAY + 120_000); // Legs A
    expect((await state()).sessionsInBlock).toBe(3);

    await ensureSeeded();
    expect(await db.sessions.get(empty.id!)).toBeUndefined();
    expect((await state()).sessionsInBlock).toBe(2);
    expect((await state()).skipped).toEqual({ slot: 'pullA', at: T0 + DAY });
    expect(await nextSlot()).toBe('pushB'); // rotation unchanged
  });
});
