import { useState, type FormEvent } from 'react';
import { searchExercises } from '../../state/library';
import { MUSCLE_LABELS } from '../labels';
import type { Exercise, Muscle } from '../../types';

interface Props {
  fromName: string;
  options: Exercise[] | null;
  onPick: (id: string, always: boolean) => void;
  /** Add a new exercise by name and muscle, and swap to it. */
  onOther: (name: string, always: boolean, muscle: Muscle) => void;
  onClose: () => void;
  /** Whole library, so "Other" can suggest exercises the app already has. */
  library?: Record<string, Exercise>;
  /** Exercises already in this workout (not suggested). */
  exclude?: string[];
  /** Muscle of the exercise being replaced: the default for a new one. */
  defaultMuscle?: Muscle;
}

/** Bottom sheet listing swap alternatives, plus "Other" to type your own. `options === null` while loading. */
export default function SwapSheet({
  fromName, options, onPick, onOther, onClose, library = {}, exclude = [], defaultMuscle = 'chest',
}: Props) {
  const [always, setAlways] = useState(true);
  const [other, setOther] = useState<string | null>(null);
  const [muscle, setMuscle] = useState<Muscle>(defaultMuscle);
  const [error, setError] = useState<string | null>(null);
  const matches = other ? searchExercises(other, library, exclude) : [];

  const submitOther = (e: FormEvent) => {
    e.preventDefault();
    const name = (other ?? '').trim();
    if (!name) { setError('Type the exercise name.'); return; }
    onOther(name, always, muscle);
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Swap exercise" onClick={(e) => e.stopPropagation()}>
        <h2 className="sheet-title">Swap {fromName}</h2>
        <label className="check">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          <span>Use the new one in future workouts too</span>
        </label>
        {options === null && <p className="hint">Loading…</p>}
        {options !== null && (
          <ul className="sheet-list">
            {options.map((o) => (
              <li key={o.id}>
                <button type="button" className="sheet-item" onClick={() => onPick(o.id, always)}>{o.name}</button>
              </li>
            ))}
            <li>
              {other === null ? (
                <button type="button" className="sheet-item sheet-other" onClick={() => setOther('')}>
                  Other (type your own)
                </button>
              ) : (
                <form className="other-form" onSubmit={submitOther}>
                  <label className="field">
                    <span className="field-label">Exercise name</span>
                    <input className="text-input" autoFocus autoComplete="off" value={other}
                      placeholder="e.g. Pec deck" onChange={(e) => { setOther(e.target.value); setError(null); }} />
                  </label>
                  {matches.length > 0 && (
                    <div className="matches" role="group" aria-label="Already in the app">
                      <p className="hint">Already in the app — pick it to keep its history:</p>
                      {matches.map((m) => (
                        <button key={m.id} type="button" className="sheet-item" onClick={() => onPick(m.id, always)}>{m.name}</button>
                      ))}
                    </div>
                  )}
                  <label className="field">
                    <span className="field-label">Main muscle</span>
                    <select className="select" value={muscle} onChange={(e) => setMuscle(e.target.value as Muscle)}>
                      {(Object.keys(MUSCLE_LABELS) as Muscle[]).map((m) => <option key={m} value={m}>{MUSCLE_LABELS[m]}</option>)}
                    </select>
                  </label>
                  {error && <p className="error" role="alert">{error}</p>}
                  <button type="submit" className="btn btn-primary">{matches.length > 0 ? 'Add as new instead' : 'Add and swap'}</button>
                </form>
              )}
            </li>
          </ul>
        )}
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
