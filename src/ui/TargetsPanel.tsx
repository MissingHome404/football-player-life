// Kartu "Target musim" di Beranda: target dari manajer dan progresnya.

import { useGame } from './store';
import { targetFraction, targetMet, targetProgressText } from '../game/sim/targets';
import { myArmband } from '../game/sim/dressing';

export function TargetsPanel() {
  const career = useGame((s) => s.career)!;
  const world = useGame((s) => s.world)!;
  const idx = useGame((s) => s.idx)!;
  const t = career.targets;
  if (!t) return null;
  const club = idx.clubById.get(t.clubId);
  const done = !!t.final;
  const arm = myArmband(career, idx.playerById.get(career.playerId)!);
  return (
    <section className="panel">
      <div className="card-head">
        <h2>🎯 Target musim {t.season}</h2>
        <span className="muted small">
          {club?.name} · status {t.role}
          {arm === 'C' ? ' · ©️ kapten' : arm === 'VC' ? ' · wakil kapten' : ''}
        </span>
      </div>
      {done && (
        <p className="small">
          Hasil: <b>{t.final!.met}</b> dari {t.final!.total} target ({t.final!.grade}). Target musim baru diberikan sebelum musim berikutnya dimulai.
        </p>
      )}
      <ul className="targets">
        {t.items.map((x) => {
          const met = done && x.kind === 'finish' ? t.final!.finish > 0 && t.final!.finish <= x.value : targetMet(world, career, t, x);
          const frac = done ? (met ? 1 : targetFraction(world, career, t, x)) : targetFraction(world, career, t, x);
          return (
            <li key={x.kind}>
              <div className="target-row">
                <span className="small">
                  {met ? '✅' : done ? '❌' : '⬜'} {x.label}
                </span>
                <span className="muted small num">{done && x.kind === 'finish' ? `posisi ${t.final!.finish}` : targetProgressText(world, career, t, x)}</span>
              </div>
              <div className="stress near-bar target-bar">
                <div className={`stress-fill${met ? ' met' : ''}`} style={{ width: `${Math.round(frac * 100)}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
