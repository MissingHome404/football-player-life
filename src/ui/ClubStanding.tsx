// Status di klub (v0.67): seberapa besar namamu di tiap klub yang pernah kamu bela.

import { useMemo } from 'react';
import { useGame } from './store';
import { Badge } from './components';
import { STANDING, careerStandings } from '../game/sim/legend';
import { recordOf } from '../game/sim/awards';

export function ClubStandingPanel() {
  const career = useGame((s) => s.career)!;
  const world = useGame((s) => s.world)!;
  const idx = useGame((s) => s.idx)!;
  const go = useGame((s) => s.go);
  const p = idx.playerById.get(career.playerId)!;
  const list = useMemo(() => careerStandings(world, career, p).filter((x) => x.rec.apps > 0), [world, career, p]);

  return (
    <section className="panel standing">
      <h2>Status di klub</h2>
      {!list.length && <p className="muted small">Belum ada laga resmi bersama klub senior. Main, cetak gol, dan juara untuk jadi legenda klub.</p>}
      <ul className="st-list">
        {list.map(({ club, level, score, next, rec }) => {
          const prevT = [0, 60, 160, 320, 520][level];
          const pct = next ? Math.round(((score - prevT) / (next - prevT)) * 100) : 100;
          const record = recordOf(world, 'clubGoals', club.id);
          const leagueGoals = world.tallies?.club[`${club.id}|${p.id}`] ?? 0;
          return (
            <li key={club.id}>
              <button className="st-club link" onClick={() => go({ kind: 'club', clubId: club.id })}>
                <Badge club={club} size={28} />
                <span>
                  <b>{club.name}</b>
                  <span className={`st-level lv${level}`}>{STANDING[level]}</span>
                </span>
              </button>
              <div className="st-bar" aria-hidden>
                <span style={{ width: `${Math.max(4, Math.min(100, pct))}%` }} />
              </div>
              <div className="muted small">
                {rec.seasons} musim · {rec.apps} laga · {rec.goals} gol · {rec.assists} assist
                {rec.trophies > 0 && ` · ${rec.trophies} trofi`}
                {rec.captain && ' · ©️ kapten'}
                {next ? ` · menuju ${STANDING[level + 1]}` : ''}
              </div>
              {record && record.value > 0 && (
                <div className="muted small">
                  Rekor gol liga klub: {record.value} ({record.playerId === p.id ? 'kamu' : record.name}) · kamu: {leagueGoals}
                </div>
              )}
              {career.testimonials?.includes(club.id) && <div className="small">🏛️ Laga testimonial sudah digelar untukmu</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
