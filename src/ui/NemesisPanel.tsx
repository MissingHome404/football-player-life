// v0.58: kartu rival seumur hidup (halaman Hubungan) dan daftar bursa transfer dunia (halaman Berita).

import { useMemo, useState } from 'react';
import { useGame } from './store';
import { ageOn } from '../game/gen/player';
import { fullName } from '../game/gen/names';
import { marketValue } from '../game/sim/transfer';
import { feeText } from '../game/sim/market';
import { myLine, nemesisLine } from '../game/sim/nemesis';
import type { NemesisLine } from '../game/types';

const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

export function NemesisPanel() {
  const career = useGame((s) => s.career)!;
  const world = useGame((s) => s.world)!;
  const idx = useGame((s) => s.idx)!;
  const go = useGame((s) => s.go);
  const n = career.nemesis;
  if (!n) return null;
  const me = idx.playerById.get(career.playerId)!;
  const q = idx.playerById.get(n.playerId);
  const myClub = me.contract ? idx.clubById.get(me.contract.clubId) : undefined;
  const season = myClub ? world.seasons[myClub.leagueId]?.label : undefined;
  const mine: NemesisLine | null = season ? myLine(career, season) : null;
  const his = q ? nemesisLine(world, q) : null;
  const short = q ? q.lastName || q.firstName : n.name;
  const row = (label: string, a: string | number, b: string | number) => (
    <tr>
      <th className="muted small">{label}</th>
      <td>{a}</td>
      <td>{b}</td>
    </tr>
  );
  return (
    <section className="panel nemesis">
      <div className="card-head">
        <h2>⚔️ Rival seumur hidup</h2>
        <span className="muted small">sejak {fmt(n.since)}</span>
      </div>
      <p className="small">
        <button className="link" onClick={() => go({ kind: 'player', playerId: n.playerId })} disabled={!q}>
          <b>{n.name}</b>
        </button>
        {q && (
          <span className="muted">
            {' '}
            · {q.mainPosition} · {ageOn(q.birthDate, career.currentDate)} th · {q.contract ? (idx.clubById.get(q.contract.clubId)?.name ?? '-') : 'tanpa klub'}
          </span>
        )}
        {n.ended && <span className="muted"> · pensiun {fmt(n.ended)}</span>}
      </p>
      <table className="tbl nem-tbl">
        <thead>
          <tr>
            <th />
            <th>Kamu</th>
            <th>{short}</th>
          </tr>
        </thead>
        <tbody>
          {q && row('Reputasi', me.reputation.home, q.reputation.home)}
          {q && row('Nilai pasar', feeText(marketValue(me, career.currentDate)), feeText(marketValue(q, career.currentDate)))}
          {mine && his && row('Liga musim ini', `${mine.apps} main · ${mine.goals} G · ${mine.assists} A`, `${his.apps} main · ${his.goals} G · ${his.assists} A`)}
          {mine && his && row('Rating rata-rata', mine.rating ? mine.rating.toFixed(2) : '-', his.rating ? his.rating.toFixed(2) : '-')}
          {row('Musim dimenangkan', n.seasons[0], n.seasons[1])}
          {row('Gol di duel', n.goals[0], n.goals[1])}
        </tbody>
      </table>
      <p className="small">
        Duel antarklub: <b className="gain">{n.h2h[0]} menang</b> · {n.h2h[1]} imbang · <b className="loss">{n.h2h[2]} kalah</b>
      </p>
      {n.last && (
        <p className="muted small">
          Musim {n.last.season}: {n.last.winner === 0 ? 'kamu lebih bersinar' : `${short} lebih bersinar`} (kamu rating {n.last.me.rating.toFixed(2)}, {n.last.me.goals} gol; {short} rating {n.last.him.rating.toFixed(2)}, {n.last.him.goals} gol).
        </p>
      )}
      <p className="muted small rel-tip">Media akan terus membandingkan kalian: duel antarklub, perpindahan klub, dan perbandingan tiap akhir musim.</p>
    </section>
  );
}

type Scope = 'liga' | 'klub' | 'semua';

/** Daftar perpindahan pemain AI dari pergantian musim */
export function MarketList() {
  const career = useGame((s) => s.career)!;
  const world = useGame((s) => s.world)!;
  const idx = useGame((s) => s.idx)!;
  const go = useGame((s) => s.go);
  const me = idx.playerById.get(career.playerId)!;
  const myClub = me.contract ? idx.clubById.get(me.contract.clubId) : undefined;
  const [scope, setScope] = useState<Scope>(myClub ? 'liga' : 'semua');
  const transfers = world.transfers;
  const list = useMemo(() => {
    const leagueOf = (id: string) => idx.clubById.get(id)?.leagueId;
    return (transfers ?? [])
      .filter((t) =>
        scope === 'semua' ? true : scope === 'klub' ? t.fromId === myClub?.id || t.toId === myClub?.id : leagueOf(t.fromId) === myClub?.leagueId || leagueOf(t.toId) === myClub?.leagueId,
      )
      .slice(0, 60);
  }, [transfers, scope, myClub, idx]);
  const name = (id: string) => idx.clubById.get(id)?.name ?? '-';
  return (
    <section>
      <div className="chips" style={{ marginBottom: 10 }}>
        {myClub && (
          <>
            <button className={`chip${scope === 'liga' ? ' sel' : ''}`} onClick={() => setScope('liga')}>
              Ligaku
            </button>
            <button className={`chip${scope === 'klub' ? ' sel' : ''}`} onClick={() => setScope('klub')}>
              {myClub.name}
            </button>
          </>
        )}
        <button className={`chip${scope === 'semua' ? ' sel' : ''}`} onClick={() => setScope('semua')}>
          Semua liga
        </button>
      </div>
      {list.length ? (
        <div className="table-wrap">
          <table className="tbl market">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th style={{ textAlign: 'left' }}>Pemain</th>
                <th>Pos</th>
                <th>Umur</th>
                <th style={{ textAlign: 'left' }}>Dari</th>
                <th style={{ textAlign: 'left' }}>Ke</th>
                <th>Biaya</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={`${t.date}:${t.playerId}`} className={t.toId === myClub?.id || t.fromId === myClub?.id ? 'mine' : ''}>
                  <td className="muted small">{fmt(t.date)}</td>
                  <td style={{ textAlign: 'left' }}>
                    {idx.playerById.get(t.playerId) ? (
                      <button className="link" onClick={() => go({ kind: 'player', playerId: t.playerId })}>
                        {idx.playerById.get(t.playerId) ? fullName(idx.playerById.get(t.playerId)!) : t.name}
                      </button>
                    ) : (
                      t.name
                    )}
                  </td>
                  <td>{t.pos}</td>
                  <td>{t.age}</td>
                  <td style={{ textAlign: 'left' }}>
                    <button className="link" onClick={() => go({ kind: 'club', clubId: t.fromId })}>
                      {name(t.fromId)}
                    </button>
                  </td>
                  <td style={{ textAlign: 'left' }}>
                    <button className="link" onClick={() => go({ kind: 'club', clubId: t.toId })}>
                      {name(t.toId)}
                    </button>
                  </td>
                  <td className="num">{feeText(t.fee)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Belum ada transfer tercatat. Bursa transfer dunia ramai saat pergantian musim.</p>
      )}
    </section>
  );
}
