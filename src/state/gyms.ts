import { db } from '../db/db';
import { MAIN_GYM, type Gym, type ProgramState } from '../types';
import { getActiveSession } from './session';

/**
 * Gyms: machines and cable stacks read differently from gym to gym, so their weights are tracked
 * per gym. Free weights (dumbbells, barbells, bodyweight) share one history everywhere.
 */

async function state(): Promise<ProgramState> {
  const s = await db.programState.get('main');
  if (!s) throw new Error('App data is missing. Reopen the app.');
  return s;
}

export const gymsOf = (s: ProgramState): Gym[] => (s.gyms && s.gyms.length ? s.gyms : [MAIN_GYM]);
export const gymIdOf = (s: ProgramState): string => s.currentGym ?? MAIN_GYM.id;

export async function listGyms(): Promise<Gym[]> {
  return gymsOf(await state());
}

export async function currentGym(): Promise<Gym> {
  const s = await state();
  return gymsOf(s).find((g) => g.id === gymIdOf(s)) ?? MAIN_GYM;
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export async function addGym(name: string): Promise<Gym> {
  const n = name.trim();
  if (!n) throw new Error('Enter a gym name.');
  return db.transaction('rw', db.programState, async () => {
    const s = await state();
    const gyms = gymsOf(s);
    if (gyms.some((g) => g.name.toLowerCase() === n.toLowerCase())) throw new Error('You already have that gym.');
    let id = `gym-${slug(n) || 'gym'}`;
    for (let k = 2; gyms.some((g) => g.id === id); k++) id = `gym-${slug(n) || 'gym'}-${k}`;
    const gym = { id, name: n };
    await db.programState.put({ ...s, gyms: [...gyms, gym] });
    return gym;
  });
}

export async function renameGym(id: string, name: string): Promise<void> {
  const n = name.trim();
  if (!n) throw new Error('Enter a gym name.');
  await db.transaction('rw', db.programState, async () => {
    const s = await state();
    const gyms = gymsOf(s);
    if (!gyms.some((g) => g.id === id)) throw new Error('Gym not found.');
    await db.programState.put({ ...s, gyms: gyms.map((g) => (g.id === id ? { ...g, name: n } : g)) });
  });
}

/** Train at another gym from the next workout on. */
export async function switchGym(id: string): Promise<void> {
  await db.transaction('rw', [db.programState, db.sessions], async () => {
    if (await getActiveSession()) throw new Error('Finish or skip the open workout first.');
    const s = await state();
    const gyms = gymsOf(s);
    if (!gyms.some((g) => g.id === id)) throw new Error('Gym not found.');
    await db.programState.put({ ...s, gyms, currentGym: id });
  });
}
