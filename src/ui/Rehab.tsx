// v0.69 ruang medis: fase rehab, penanganan cedera, rasa takut setelah comeback, dan peta cedera.

import { useGame } from './store';
import { PLAN_INFO, SURGERY_INFO } from '../game/sim/injury';
import { FEAR_LABEL, REHAB_PHASES, hasRehab, rehabPhase } from '../game/sim/rehab';

export function RehabBlock() {
  const career = useGame((s) => s.career)!;
  const inj = career.injury;
  const fear = career.fear;
  const parts = new Map<string, number>();
  for (const r of career.injuries ?? []) parts.set(r.part, (parts.get(r.part) ?? 0) + 1);
  const map = [...parts.entries()].sort((a, b) => b[1] - a[1]);
  if (!inj && !fear && !map.length) return null;
  const ph = hasRehab(inj) ? rehabPhase(inj) : null;
  return (
    <div className="rehab small">
      {inj && (
        <div className="rehab-inj">
          <div>
            <b>{inj.name}</b> {inj.severity && <span className={`pill ${inj.severity === 'berat' ? 'warn-pill' : ''}`}>{inj.severity}</span>}
          </div>
          <div className="muted">
            {[inj.surgery && SURGERY_INFO[inj.surgery].label, inj.plan && PLAN_INFO[inj.plan].label, inj.second && 'sudah cek dokter kedua', inj.setbacks && `${inj.setbacks}× kemunduran`]
              .filter(Boolean)
              .join(' · ') || 'Menunggu keputusan rencana pemulihan di inbox'}
          </div>
          {ph && (
            <>
              <ol className="rehab-steps">
                {REHAB_PHASES.map((x, i) => (
                  <li key={x.label} className={i < ph.idx ? 'done' : i === ph.idx ? 'cur' : ''} title={x.desc}>
                    {x.label}
                  </li>
                ))}
              </ol>
              <div className="bar" aria-label={`Progres rehab ${Math.round(ph.progress * 100)}%`}>
                <span style={{ width: `${Math.round(ph.progress * 100)}%` }} />
              </div>
              <div className="muted">
                {REHAB_PHASES[ph.idx].desc} Perkiraan kembali {inj.weeksLeft} minggu lagi.
              </div>
            </>
          )}
        </div>
      )}
      {fear && !inj && (
        <p>
          🫣 <b>{FEAR_LABEL[fear.level] ?? 'Ragu-ragu'} masuk duel</b> setelah cedera {fear.part}: kamu menahan diri saat tekel dan sundulan (Bravery, Aggression, dan Tackling turun di laga). Hilang setelah sekitar {fear.left} laga lagi
          {fear.psych ? ' (dibantu psikolog olahraga)' : ''}.
        </p>
      )}
      {!!map.length && (
        <div className="rehab-map">
          <span className="muted">Peta cedera: </span>
          {map.map(([part, n]) => (
            <span key={part} className={`pill ${n >= 3 ? 'warn-pill' : ''}`}>
              {part} ×{n}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Panel di halaman Latihan & rencana saat cedera, masa rawan, atau masih ragu setelah comeback */
export function MedicalPanel() {
  const career = useGame((s) => s.career)!;
  if (!career.injury && !career.fear && !career.fragile) return null;
  return (
    <section className="panel">
      <h2>Ruang medis</h2>
      {!career.injury && career.fragile && (
        <p className="small warn">
          Masa rawan kambuh: {career.fragile.part}, {career.fragile.weeks} minggu lagi{career.fragile.cons ? ' (tanpa operasi, dipantau ketat)' : ''}.
        </p>
      )}
      <RehabBlock />
    </section>
  );
}
