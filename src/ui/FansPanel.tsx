// v0.72 Panel Fans & suporter di halaman Hubungan: lagu dari tribun, klub penggemar, penjualan jersey,
// dan spanduk terbaru.

import { useGame } from './store';
import { flagOf } from '../game/data/countries';
import { countryName } from '../game/sim/national';
import { chantAt, fanMood, ultrasName } from '../game/sim/fans';

const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const n = (v: number) => Math.round(v).toLocaleString('id-ID');

export function FansPanel() {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const club = career.rel.clubId ? idx.clubById.get(career.rel.clubId) : undefined;
  const me = idx.playerById.get(career.playerId);
  const myName = me ? me.lastName || me.firstName : '';
  if (!club || career.retired) return null;
  const fb = career.fanbase;
  const v = career.rel.fans[club.id] ?? 0;
  const chant = chantAt(career, club.id);
  const sour = Object.entries(fb?.chants ?? {}).filter(([id, c]) => id !== club.id && c.sour);
  const fc = fb?.club;
  const shirts = fb?.shirts && fb.shirts.clubId === club.id ? fb.shirts : undefined;
  const maxTop = shirts ? Math.max(1, ...shirts.top.map(([, s]) => s)) : 1;
  const banners = (fb?.banners ?? []).slice(0, 4);

  return (
    <section className="panel fans-panel">
      <h2>Fans & suporter</h2>
      <p className="small fans-mood">
        Fans {club.name}: <b className={v >= 20 ? 'gain' : v <= -20 ? 'loss' : ''}>{fanMood(v)}</b>
        <span className="muted"> · kelompok ultras: {ultrasName(club)}</span>
      </p>

      <h3>🎵 Lagu dari tribun</h3>
      {chant ? (
        <div className="fans-chant">
          <q>{chant.text}</q>
          <span className="muted small">
            Dinyanyikan sejak {fmt(chant.since)}. Di laga kandang kamu sedikit lebih tenang dan rajin berlari.
          </span>
        </div>
      ) : (
        <p className="muted small">
          Belum ada lagu untukmu. Fans menciptakan lagu untuk pemain yang mereka sayangi: buat mereka senang (relasi 35+) dan
          sumbang gol, assist, atau penampilan rutin.
        </p>
      )}
      {sour.length > 0 && (
        <p className="small loss">
          Fans {sour.map(([id]) => idx.clubById.get(id)?.name ?? id).join(', ')} kini menyanyikan lagu lamamu sebagai ejekan.
        </p>
      )}

      <h3>👥 Klub penggemar</h3>
      {fc ? (
        <div className="fans-club small">
          <div>
            <b>{fc.name}</b>
            <span className="muted"> · berdiri {fmt(fc.founded)}</span>
          </div>
          <div>
            <b className="gain">{n(fc.members)}</b> anggota
            {fc.chapters.length > 0 && (
              <span className="muted">
                {' '}
                · cabang:{' '}
                {fc.chapters.map((c) => (
                  <span key={c} title={countryName(c)}>
                    {flagOf(c)}{' '}
                  </span>
                ))}
              </span>
            )}
          </div>
        </div>
      ) : (
        <p className="muted small">Belum ada. Klub penggemar resmi muncul saat kamu punya 25 rb follower, atau jadi idola fans klub.</p>
      )}

      <h3>👕 Penjualan jersey</h3>
      {shirts ? (
        <div className="fans-shirts small">
          <div>
            Musim {shirts.season}: sekitar <b>{n(shirts.sold)}</b> jersey namamu terjual. Peringkat{' '}
            <b className={shirts.rank === 1 ? 'gain' : ''}>#{shirts.rank}</b> di klub, <b>#{shirts.league}</b> di liga.
          </div>
          <ol className="fans-top">
            {shirts.top.map(([name, s], i) => (
              <li key={`${name}-${i}`} className={name === myName ? 'me' : undefined}>
                <span className="fans-top-name">{name}</span>
                <span className="bar">
                  <span style={{ width: `${(s / maxTop) * 100}%` }} />
                </span>
                <span className="muted">{n(s)}/bln</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="muted small">Data penjualan jersey keluar setiap awal bulan.</p>
      )}

      {banners.length > 0 && (
        <>
          <h3>🏳️ Spanduk terbaru</h3>
          <ul className="fans-banners small">
            {banners.map((b, i) => (
              <li key={`${b.date}-${i}`} className={b.mood > 0 ? 'good' : 'bad'}>
                “{b.text}”<span className="muted"> · {idx.clubById.get(b.clubId)?.name ?? ''} · {fmt(b.date)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
