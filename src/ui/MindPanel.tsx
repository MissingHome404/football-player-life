// v0.59 kartu "Kondisi mental" di Beranda: kepercayaan diri, alasannya, cerita yang sedang berjalan,
// dan perubahan kepribadian dari cerita-cerita sebelumnya.

import { useGame } from './store';
import { ARC_LABEL, CONF_LABEL, confidenceTarget, type ArcId } from '../game/sim/mind';

const ATTR_LABEL: Record<string, string> = {
  Pressure: 'Tahan tekanan',
  Adaptability: 'Adaptasi',
  Temperament: 'Temperamen',
  Loyalty: 'Loyalitas',
  Leadership: 'Kepemimpinan',
  Ambition: 'Ambisi',
  Professionalism: 'Profesionalisme',
};

const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

export function MindPanel() {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const go = useGame((s) => s.go);
  const p = idx.playerById.get(career.playerId)!;
  const m = career.mind;
  const value = m?.confidence ?? 50;
  const { target, parts } = confidenceTarget(career, p);
  const arc = m?.arc && m.arc.step > 0 ? m.arc : undefined;
  const pending = career.inbox.find((x) => x.eventId?.startsWith('arc_') && x.choices?.length && x.chosen === undefined);
  const growth = (m?.growth ?? []).slice(0, 3);
  const top = [...parts].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4);
  return (
    <section className="panel mind">
      <div className="card-head">
        <h2>🧠 Kondisi mental</h2>
        <span className="muted small">menuju ≈{target}</span>
      </div>
      <div className="mind-row">
        <span className="small">Kepercayaan diri</span>
        <b className={value >= 62 ? 'gain' : value <= 38 ? 'loss' : ''}>{CONF_LABEL(value)}</b>
      </div>
      <div className="stress" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
        <div className={`stress-fill ${value <= 30 ? 'hi' : value <= 45 ? 'mid' : ''}`} style={{ width: `${value}%` }} />
      </div>
      {top.length > 0 && (
        <ul className="mind-parts small">
          {top.map(([label, v]) => (
            <li key={label} className={v > 0 ? 'gain' : 'loss'}>
              {v > 0 ? '▲' : '▼'} {label}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small mind-tip">Percaya diri membuatmu lebih tenang, tepat mengambil keputusan, dan tajam di depan gawang. Yang ragu-ragu kebalikannya.</p>
      {arc && (
        <div className="mind-arc small">
          📖 Cerita berjalan: <b>{ARC_LABEL[arc.id as ArcId] ?? arc.id}</b>
          {pending ? (
            <>
              {' · '}
              <button className="link" onClick={() => go({ kind: 'inbox', id: pending.id })}>
                Jawab di inbox
              </button>
            </>
          ) : (
            <span className="muted"> · berlanjut dalam beberapa minggu</span>
          )}
        </div>
      )}
      {growth.length > 0 && (
        <>
          <h3>Kepribadianmu berubah</h3>
          <ul className="mind-growth small">
            {growth.map((g, i) => (
              <li key={i}>
                <b className={g.d > 0 ? 'gain' : 'loss'}>
                  {ATTR_LABEL[g.attr] ?? g.attr} {g.d > 0 ? '+' : ''}
                  {g.d}
                </b>{' '}
                <span className="muted">
                  {g.why} · {fmt(g.date)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
