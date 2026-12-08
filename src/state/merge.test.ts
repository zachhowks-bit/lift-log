import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ensureSeeded } from '../db/db';
import { addCustomExercise, getExercises, mergeExercise, searchExercises, setPrimaryMuscle } from './library';
import { finishSession, logSet, startNextSession, swapExercise } from './session';
import type { SetLog } from '../types';

const set = (o: Partial<SetLog> = {}): SetLog => ({
  weight: 15, fullReps: 9, partialReps: 0, rir: 1, restTakenSec: null, restSkipped: false, kneePain: null, ...o,
});
const T0 = 1_700_000_000_000;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureSeeded();
});

describe('searchExercises', () => {
  it('finds what you typed even with small spelling differences', async () => {
    const lib = await getExercises();
    const names = (q: string) => searchExercises(q, lib).map((e) => e.name);
    expect(names('Lat Pulldown')).toContain('Lat pulldown');
    expect(names('hammer curl')).toEqual(['Hammer curl']);
    expect(names('Tricep Pushdown')).toContain('Cable triceps pushdown'); // tricep ~ triceps
    expect(names('Preacher Barbell Curl')).toContain('Preacher curl (barbell)'); // any word order
    expect(names('pec deck')).toContain('Reverse pec deck');
    expect(names('x')).toEqual([]); // too short to search
    expect(searchExercises('curl', lib, ['hammerCurl']).map((e) => e.id)).not.toContain('hammerCurl');
    expect(searchExercises('curl', lib).length).toBeLessThanOrEqual(5);
  });
});

describe('mergeExercise', () => {
  it('moves a duplicate custom exercise into the real one: history, plan and swap lists', async () => {
    // How "Hammer Curl" was made: typed under Other while swapping Face pull (so it got rear delts).
    const s = await startNextSession(T0); // Push A
    const custom = await addCustomExercise({ name: 'Hammer Curl', type: 'I', primary: 'rearDelt', equipment: 'machine', lower: false, kneeSensitive: false });
    await swapExercise(s.id!, 'cableCrunch', custom.id, true);
    await logSet(s.id!, custom.id, set(), T0 + 1);
    await finishSession(s.id!, T0 + 60_000);

    await mergeExercise(custom.id, 'hammerCurl');
    const lib = await getExercises();
    expect(lib[custom.id]).toBeUndefined();
    expect(Object.values(lib).some((e) => e.alternatives.includes(custom.id))).toBe(false);
    const done = (await db.sessions.get(s.id!))!;
    const entry = done.entries.find((e) => e.exerciseId === 'hammerCurl')!;
    expect(entry.sets[0]).toMatchObject({ weight: 15, fullReps: 9 });
    expect(entry.prescription.exerciseId).toBe('hammerCurl');
    expect((await db.templates.get('pushA'))!.ids).toContain('hammerCurl');
    expect((await db.templates.get('pushA'))!.ids).not.toContain(custom.id);
  });

  it('joins sets when both were done in the same workout, and refuses library exercises', async () => {
    const s = await startNextSession(T0);
    const custom = await addCustomExercise({ name: 'Tricep Pushdown', type: 'I', primary: 'triceps', equipment: 'cable', lower: false, kneeSensitive: false });
    await swapExercise(s.id!, 'cableCrunch', custom.id, false);
    await logSet(s.id!, 'cablePushdown', set({ weight: 20 }), T0 + 1);
    await logSet(s.id!, custom.id, set({ weight: 22 }), T0 + 2);
    await finishSession(s.id!, T0 + 60_000);
    await mergeExercise(custom.id, 'cablePushdown');
    const entries = (await db.sessions.get(s.id!))!.entries.filter((e) => e.exerciseId === 'cablePushdown');
    expect(entries).toHaveLength(1);
    expect(entries[0].sets.map((x) => x.weight)).toEqual([20, 22]);
    await expect(mergeExercise('bench', 'dbBench')).rejects.toThrow('Only your own exercises can be merged.');
    await expect(mergeExercise(custom.id, custom.id)).rejects.toThrow();
  });
});

describe('setPrimaryMuscle', () => {
  it('fixes the muscle of your own exercise and moves it to the right swap lists', async () => {
    const c = await addCustomExercise({ name: 'Seated row crunch', type: 'I', primary: 'biceps', equipment: 'cable', lower: false, kneeSensitive: false });
    await setPrimaryMuscle(c.id, 'abs');
    const lib = await getExercises();
    expect(lib[c.id].primary).toEqual(['abs']);
    expect(lib.cableCrunch.alternatives).toContain(c.id);
    expect(lib.dbCurl.alternatives).not.toContain(c.id);
    expect(lib[c.id].alternatives).toContain('cableCrunch');
    await expect(setPrimaryMuscle('bench', 'abs')).rejects.toThrow('Only your own exercises can be changed.');
  });
});
