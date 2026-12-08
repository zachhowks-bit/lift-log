import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ensureSeeded } from '../db/db';
import { addGym, currentGym, listGyms, renameGym, switchGym } from './gyms';
import { listWorkouts } from './history';
import { finishSession, logSet, startNextSession } from './session';
import { dismissSkipped, skipNextWorkout } from './skip';
import type { SetLog } from '../types';

const set = (o: Partial<SetLog> = {}): SetLog => ({
  weight: 60, fullReps: 10, partialReps: 0, rir: 1, restTakenSec: null, restSkipped: false, kneePain: null, ...o,
});
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureSeeded();
});

/** Push A: machine chest press (machine) and incline dumbbell press (dumbbells). */
async function pushA(at: number, press: number, incline: number) {
  const s = await startNextSession(at);
  await logSet(s.id!, 'machineChestPress', set({ weight: press }), at + 1);
  await logSet(s.id!, 'inclineDbPress', set({ weight: incline }), at + 2);
  await finishSession(s.id!, at + 3_600_000);
  for (let i = 0; i < 5; i++) await skipNextWorkout(at + 10 + i); // back round to Push A
  await dismissSkipped();
  return s;
}
const plan = async (at: number) => {
  const s = await startNextSession(at);
  await db.sessions.delete(s.id!);
  return Object.fromEntries(s.entries.map((e) => [e.exerciseId, e.prescription]));
};

describe('gyms', () => {
  it('starts with one gym and lets you add, rename and switch', async () => {
    expect(await listGyms()).toEqual([{ id: 'main', name: 'Usual gym' }]);
    expect((await currentGym()).id).toBe('main');
    const g = await addGym('  Celebrity Fitness ');
    expect(g).toEqual({ id: expect.stringMatching(/^gym-/), name: 'Celebrity Fitness' });
    await switchGym(g.id);
    expect((await currentGym()).name).toBe('Celebrity Fitness');
    await renameGym('main', 'Home gym');
    expect((await listGyms()).map((x) => x.name)).toEqual(['Home gym', 'Celebrity Fitness']);
    await expect(addGym(' ')).rejects.toThrow('Enter a gym name.');
    await expect(addGym('celebrity fitness')).rejects.toThrow('You already have that gym.');
  });

  it('machine weights are kept per gym; dumbbells carry over', async () => {
    await pushA(T0, 59, 20);
    const g = await addGym('Celebrity Fitness');
    await switchGym(g.id);
    const there = await plan(T0 + DAY);
    expect(there.machineChestPress.needsCalibration).toBe(true);
    expect(there.machineChestPress.why).toBe('New machine at Celebrity Fitness: pick a weight. At Usual gym: 59 kg × 10.');
    expect(there.inclineDbPress.weight).toBe(20); // same dumbbells everywhere

    await pushA(T0 + 2 * DAY, 80, 20); // their machine reads heavier
    await switchGym('main');
    expect((await plan(T0 + 3 * DAY)).machineChestPress.weight).toBe(59); // home machine unaffected
    await switchGym(g.id);
    expect((await plan(T0 + 4 * DAY)).machineChestPress.weight).toBe(80);
  });

  it('a different machine is not a PR; workouts show where they were done', async () => {
    await pushA(T0, 59, 20);
    const g = await addGym('Celebrity Fitness');
    await switchGym(g.id);
    const away = await pushA(T0 + DAY, 80, 20);
    const list = await listWorkouts();
    const w = list.find((x) => x.id === away.id)!;
    expect(w.prs.map((p) => p.exerciseId)).not.toContain('machineChestPress');
    expect(w.gymName).toBe('Celebrity Fitness');
    expect(list.find((x) => x.id !== away.id)!.gymName).toBeNull(); // usual gym isn't labelled
  });

  it('cannot switch gyms during a workout', async () => {
    const g = await addGym('Celebrity Fitness');
    await startNextSession(T0);
    await expect(switchGym(g.id)).rejects.toThrow('Finish or skip the open workout first.');
  });
});
