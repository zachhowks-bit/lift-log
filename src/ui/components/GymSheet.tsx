import { useState, type FormEvent } from 'react';
import { addGym, switchGym } from '../../state/gyms';
import type { Gym } from '../../types';
import { errMsg } from '../labels';

interface Props {
  gyms: Gym[];
  current: string;
  onDone: () => void;
  onClose: () => void;
}

/** Pick the gym you're at. Machine and cable weights are kept per gym; free weights are shared. */
export default function GymSheet({ gyms, current, onDone, onClose }: Props) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const pick = async (id: string) => {
    try {
      await switchGym(id);
      onDone();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const g = await addGym(name);
      await switchGym(g.id);
      onDone();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Which gym?" onClick={(e) => e.stopPropagation()}>
        <h2 className="sheet-title">Which gym?</h2>
        <p className="hint">Machines and cable stacks differ between gyms, so their weights are kept per gym. Dumbbells and barbells carry over.</p>
        <ul className="sheet-list">
          {gyms.map((g) => (
            <li key={g.id}>
              <button type="button" className={g.id === current ? 'sheet-item sheet-on' : 'sheet-item'}
                aria-pressed={g.id === current} onClick={() => void pick(g.id)}>
                {g.name}
              </button>
            </li>
          ))}
        </ul>
        <form className="other-form" onSubmit={(e) => void add(e)}>
          <label className="field">
            <span className="field-label">Add a gym</span>
            <input className="text-input" autoComplete="off" value={name} placeholder="e.g. Celebrity Fitness"
              onChange={(e) => { setName(e.target.value); setError(null); }} />
          </label>
          <button type="submit" className="btn btn-ghost">Add and switch</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
