import { db } from '../db/db';
import { SLOT_NAMES, SLOT_ORDER, SLOT_SHORT } from '../data/library';
import { targetRirLabel, weekInBlock } from '../engine/block';
import { backupOverdue, kneeRisingNow } from './progress';
import { getActiveSession, isCheckInDue } from './session';
import { listWorkouts, type WorkoutSummary } from './history';
import { MAIN_GYM, type Gym, type SessionSlot } from '../types';

export interface HomeInfo {
  /** Slot of the in-progress session if any, else the next slot to start. */
  slot: SessionSlot;
  slotName: string;
  blockNumber: number;
  week: number;
  targetRir: string;
  activeSessionId: number | null;
  /** The open workout is a make-up of a skipped one. */
  makeUp: boolean;
  /** A workout skipped earlier and not done yet; Home offers it. Null while a workout is open. */
  skipped: { slot: SessionSlot; slotName: string; at: number } | null;
  /** Short name of the next workout, for the Skip button. */
  slotShort: string;
  /** Where you're training (the open workout's gym while one is open). */
  gym: Gym;
  gyms: Gym[];
  /** Up to 3 latest finished workouts, newest first. */
  recent: WorkoutSummary[];
  backupOverdue: boolean;
  kneeWarning: boolean;
  checkInDue: boolean;
}

export async function getHomeInfo(now: number): Promise<HomeInfo> {
  const state = await db.programState.get('main');
  if (!state) throw new Error('Program state is missing.');
  const active = await getActiveSession();
  const slot = active ? active.slot : SLOT_ORDER[state.nextSlotIndex % SLOT_ORDER.length];
  const blockNumber = active ? active.blockNumber : state.blockNumber;
  const week = active ? active.weekInBlock : weekInBlock(state.sessionsInBlock);

  const recent = await listWorkouts(3);

  const checkIns = await db.checkIns.toArray();
  const latestCheckIn = checkIns.sort((a, b) => b.at - a.at)[0];
  const kneeWarning = (await kneeRisingNow()) || latestCheckIn?.knee === 'worse';

  return {
    slot,
    slotName: SLOT_NAMES[slot],
    blockNumber,
    week,
    targetRir: targetRirLabel(week),
    activeSessionId: active?.id ?? null,
    makeUp: !!active?.makeUp,
    skipped: !active && state.skipped ? { ...state.skipped, slotName: SLOT_NAMES[state.skipped.slot] } : null,
    slotShort: SLOT_SHORT[slot],
    gyms: state.gyms?.length ? state.gyms : [MAIN_GYM],
    gym: (state.gyms?.length ? state.gyms : [MAIN_GYM]).find((g) => g.id === (active ? active.gym ?? MAIN_GYM.id : state.currentGym ?? MAIN_GYM.id)) ?? MAIN_GYM,
    recent,
    backupOverdue: await backupOverdue(now),
    kneeWarning,
    checkInDue: await isCheckInDue(),
  };
}
