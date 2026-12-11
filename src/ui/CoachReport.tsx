// v0.61 laporan bulanan pelatih di halaman Latihan & rencana.

import { useState } from 'react';
import { useGame } from './store';
import { Stars, caStars } from './components';
import { LOAD_LABEL, SHARP_LABEL, monthName } from '../game/sim/condition';

const GRADE_CLASS: Record<string, string> = { A: 'gain', B: 'gain', C: '', D: 'loss', E: 'loss' };

export function CoachReportPanel() {
  const reports = useGame((s) => s.career!.coachReports) ?? [];
  const [i, setI] = useState(0);
  const r = reports[Math.min(i, reports.length - 1)];
  return (
    <section className="panel coach-report">
      <div className="card-head">
        <h2>📋 Laporan pelatih</h2>
        {reports.length > 1 && (
          <span className="cr-nav">
            <button className="ghost small" disabled={i >= reports.length - 1} onClick={() => setI(i + 1)} aria-label="Bulan sebelumnya">
              ‹
            </button>
            <button className="ghost small" disabled={i <= 0} onClick={() => setI(i - 1)} aria-label="Bulan berikutnya">
              ›
            </button>
          </span>
        )}
      </div>
      {!r ? (
        <p className="muted small">Pelatih menulis laporan perkembanganmu tiap awal bulan: nilai latihan, atribut yang berkembang, kondisi, dan saran.</p>
      ) : (
        <>
          <div className="cr-top">
            <b className={`cr-grade ${GRADE_CLASS[r.grade]}`}>{r.grade}</b>
            <div>
              <b>{monthName(r.month)}</b>
              <div className="muted small">{r.coach}</div>
            </div>
          </div>
          <dl className="cr-grid small">
            <dt>Nilai latihan</dt>
            <dd>{r.train !== null ? r.train.toFixed(1) : '-'}</dd>
            <dt>Kemampuan</dt>
            <dd>
              <Stars value={caStars(r.ca[1])} />{' '}
              <span className={r.ca[1] > r.ca[0] ? 'gain' : r.ca[1] < r.ca[0] ? 'loss' : 'muted'}>
                {r.ca[1] > r.ca[0] ? `+${r.ca[1] - r.ca[0]}` : r.ca[1] < r.ca[0] ? `−${r.ca[0] - r.ca[1]}` : 'stabil'}
              </span>
            </dd>
            <dt>Bertanding</dt>
            <dd>{r.apps ? `${r.apps} laga · ${r.minutes} menit${r.rating !== null ? ` · rating ${r.rating.toFixed(2)}` : ''}` : 'Tidak main'}</dd>
            <dt>Ketajaman</dt>
            <dd>
              {r.sharp} · {SHARP_LABEL(r.sharp)}
            </dd>
            <dt>Kebugaran</dt>
            <dd>
              {r.fitness} · jadwal {LOAD_LABEL(r.load).toLowerCase()}
            </dd>
            <dt>Potensi</dt>
            <dd>
              <Stars value={caStars(r.potential[0])} /> – <Stars value={caStars(r.potential[1])} />
            </dd>
          </dl>
          {r.attrs.length > 0 && (
            <div className="cr-block">
              <div className="muted small">Atribut yang berubah</div>
              <span className="bonus-list small">
                {r.attrs.map(([k, v]) => (
                  <span key={k} className={`bonus-chip ${v > 0 ? 'gain' : 'loss'}`}>
                    {v > 0 ? '+' : ''}
                    {v} {k}
                  </span>
                ))}
              </span>
            </div>
          )}
          {(r.strengths.length > 0 || r.weaknesses.length > 0) && (
            <div className="cr-block cr-sw small">
              {r.strengths.length > 0 && (
                <div>
                  <div className="muted">Lebih baik dari rekan seposisi</div>
                  <span className="gain">{r.strengths.join(', ')}</span>
                </div>
              )}
              {r.weaknesses.length > 0 && (
                <div>
                  <div className="muted">Perlu dikejar</div>
                  <span className="loss">{r.weaknesses.join(', ')}</span>
                </div>
              )}
            </div>
          )}
          <ul className="cr-advice small">
            {r.advice.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
