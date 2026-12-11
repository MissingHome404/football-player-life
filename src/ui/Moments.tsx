// Linimasa momen karier (v0.64) + riwayat nomor punggung, di halaman Prestasi.

import { useMemo, useState } from 'react';
import { useGame } from './store';
import { MOMENT_GROUP, MOMENT_ICON, backfillMoments } from '../game/sim/moments';
import { myShirt } from '../game/sim/shirt';
import type { Career, Moment } from '../game/types';

const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

const FILTERS = [
  ['semua', 'Semua'],
  ['laga', 'Laga'],
  ['klub', 'Klub'],
  ['prestasi', 'Trofi'],
  ['timnas', 'Timnas'],
  ['keluarga', 'Keluarga & teman'],
] as const;

export function MomentsPanel() {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const p = idx.playerById.get(career.playerId)!;
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('semua');
  // save lama tanpa linimasa: tampilkan isian dari riwayat (disimpan saat minggu berikutnya dijalankan)
  const moments: Moment[] = useMemo(() => {
    if (career.moments) return career.moments;
    const tmp = { history: career.history, trophies: career.trophies, awards: career.awards, intl: career.intl, matches: career.matches } as Career;
    backfillMoments(tmp, p);
    return tmp.moments ?? [];
  }, [career, p]);
  const list = filter === 'semua' ? moments : moments.filter((m) => MOMENT_GROUP[m.kind] === filter);
  const years = useMemo(() => {
    const out: [string, Moment[]][] = [];
    for (const m of list) {
      const y = m.date.slice(0, 4);
      const last = out[out.length - 1];
      if (last && last[0] === y) last[1].push(m);
      else out.push([y, [m]]);
    }
    return out;
  }, [list]);
  const shirt = myShirt(career, p);
  const shirts = career.shirts ?? [];

  return (
    <section className="panel moments">
      <div className="card-head">
        <h2>Momen karier</h2>
        <span className="muted small">{moments.length} momen</span>
      </div>

      <div className="shirt-row">
        <div className={`shirt-big ${shirt ? '' : 'none'}`} aria-label={shirt ? `Nomor punggung ${shirt}` : 'Belum punya nomor punggung'}>
          {shirt ?? '?'}
        </div>
        <div className="small">
          <b>{shirt ? `Nomor ${shirt}` : 'Belum ada nomor punggung'}</b>
          <div className="muted">{shirt ? career.teamLabel : 'Nomor dipilih saat kamu bergabung dengan tim senior.'}</div>
          {shirts.length > 1 && (
            <div className="shirt-hist">
              {dedupe(shirts)
                .slice(0, 8)
                .map((s) => (
                  <span key={`${s.clubId}-${s.number}-${s.from}`} className="pill" title={`Sejak ${fmt(s.from)}`}>
                    #{s.number} {s.team}
                  </span>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="chips small" style={{ margin: '10px 0 12px' }}>
        {FILTERS.map(([k, label]) => (
          <button key={k} className={`chip${filter === k ? ' sel' : ''}`} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>

      {list.length ? (
        <div className="tl">
          {years.map(([y, ms]) => (
            <div key={y} className="tl-year">
              <div className="tl-y">{y}</div>
              <ul>
                {ms.map((m) => (
                  <li key={m.key} className={`tl-item tl-${MOMENT_GROUP[m.kind]}`}>
                    <span className="tl-dot" aria-hidden>
                      {MOMENT_ICON[m.kind]}
                    </span>
                    <div>
                      <div className="tl-title">
                        <b>{m.title}</b>
                        <span className="muted small"> · {fmt(m.date)}</span>
                      </div>
                      {(m.text || m.team) && <div className="muted small">{m.text ?? m.team}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">Belum ada momen di kategori ini. Debut, gol pertama, trofi, dan panggilan timnas akan tercatat di sini.</p>
      )}
    </section>
  );
}

/** Riwayat nomor tanpa pengulangan berturut-turut (pinjaman lalu kembali ke klub yang sama) */
function dedupe<T extends { clubId: string; number: number }>(xs: T[]): T[] {
  return xs.filter((s, i) => i === 0 || s.clubId !== xs[i - 1].clubId || s.number !== xs[i - 1].number);
}
