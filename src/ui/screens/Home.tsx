import { useEffect, useState } from 'react';
import { getHomeInfo, type HomeInfo } from '../../state/home';
import { startNextSession } from '../../state/session';
import { dismissSkipped, skipNextWorkout, startSkippedWorkout } from '../../state/skip';
import GymSheet from '../components/GymSheet';
import WorkoutRow from '../components/WorkoutRow';

interface Props {
  onOpenWorkout: () => void;
  onOpenCheckIn: () => void;
  onOpenDetail: (id: number) => void;
  onOpenHistory: () => void;
  onError: (message: string) => void;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmtDay = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export default function Home({ onOpenWorkout, onOpenCheckIn, onOpenDetail, onOpenHistory, onError }: Props) {
  const [info, setInfo] = useState<HomeInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const [tick, setTick] = useState(0);
  const [gymOpen, setGymOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    getHomeInfo(Date.now()).then((i) => { if (alive) setInfo(i); }, (e) => onError(msg(e)));
    return () => { alive = false; };
  }, [onError, tick]);

  const act = async (fn: () => Promise<unknown>, thenOpen = false) => {
    setBusy(true);
    try {
      await fn();
      if (thenOpen) { onOpenWorkout(); return; }
      setTick((t) => t + 1);
    } catch (e) {
      onError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (!info) return;
    if (info.activeSessionId !== null) { onOpenWorkout(); return; }
    setBusy(true);
    try {
      await startNextSession(Date.now());
      onOpenWorkout();
    } catch (e) {
      onError(msg(e));
      setBusy(false);
    }
  };

  if (!info) return <main className="screen"><p className="hint">Loading…</p></main>;
  const resuming = info.activeSessionId !== null;
  // A due check-in blocks new workouts (else every later session is a deload); resuming is still fine.
  const checkInFirst = info.checkInDue && !resuming;

  return (
    <main className="screen home">
      <h1 className="app-title">Lift Log</h1>
      {info.kneeWarning && <div className="banner banner-warn" role="status">Knee pain rising — see a physio.</div>}
      {info.backupOverdue && (
        <div className="banner" role="status">Back up your data — Settings → Export backup</div>
      )}
      <section className="hero">
        <h2 className="hero-slot">{resuming ? (info.makeUp ? 'Making up' : 'In progress') : 'Next'}: {info.slotName}</h2>
        <p className="hero-block">Block {info.blockNumber} · Round {info.week} · {info.targetRir}</p>
        <button type="button" className="gym-chip" disabled={resuming} onClick={() => setGymOpen(true)}
          aria-label={`Gym: ${info.gym.name}${resuming ? '' : '. Change gym'}`}>
          <span>At {info.gym.name}</span>{!resuming && <span className="gym-change">Change</span>}
        </button>
        {checkInFirst ? (
          <>
            <p className="hint">Block finished. Do the check-in to set up your next block.</p>
            <button type="button" className="btn btn-primary btn-big" onClick={onOpenCheckIn}>
              Do block check-in
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary btn-big" disabled={busy} onClick={() => void start()}>
            {resuming ? 'Resume' : 'Start'}
          </button>
        )}
        {!resuming && !checkInFirst && (
          <button type="button" className="btn btn-ghost" disabled={busy}
            onClick={() => void act(() => skipNextWorkout(Date.now()))}>
            Skip {info.slotShort} for now
          </button>
        )}
      </section>
      {info.skipped && !checkInFirst && (
        <section className="skipped" aria-labelledby="skipped-h">
          <h3 className="skipped-title" id="skipped-h">You skipped {info.skipped.slotName}</h3>
          <p className="hint">on {fmtDay(info.skipped.at)}. Do it now, or carry on with the plan.</p>
          <div className="skipped-actions">
            <button type="button" className="btn btn-primary" disabled={busy}
              onClick={() => void act(() => startSkippedWorkout(Date.now()), true)}>
              Do it now
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act(dismissSkipped)}>
              Forget it
            </button>
          </div>
        </section>
      )}
      <section className="last" aria-labelledby="recent-h">
        <h3 className="section-label" id="recent-h">Recent workouts</h3>
        {info.recent.length === 0 ? <p className="hint">No workouts yet.</p> : (
          <>
            <ul className="wlist">
              {info.recent.map((w) => <WorkoutRow key={w.id} w={w} onOpen={onOpenDetail} />)}
            </ul>
            <button type="button" className="btn-link" onClick={onOpenHistory}>See all workouts</button>
          </>
        )}
      </section>
      {gymOpen && (
        <GymSheet gyms={info.gyms} current={info.gym.id} onClose={() => setGymOpen(false)}
          onDone={() => { setGymOpen(false); setTick((t) => t + 1); }} />
      )}
    </main>
  );
}
