// Halaman Hubungan (v0.57): bicara empat mata dengan manajer dan hierarki ruang ganti (kapten, wakil, pengaruh).

import { useMemo, useState } from 'react';
import { useGame } from './store';
import { fullName } from '../game/gen/names';
import { ageOn } from '../game/gen/player';
import { relLabel } from '../game/sim/relations';
import { TIER_ICON, hierarchy, myArmband, talkOptions, type TalkTopic } from '../game/sim/dressing';

/** v0.70 tanda rekan dekat di daftar ruang ganti */
const MATE_ICON: Record<string, string> = { sahabat: '🤝', mentor: '🎓', rival: '⚔️' };
const MATE_TITLE: Record<string, string> = { sahabat: 'Sahabatmu', mentor: 'Mentormu', rival: 'Rival posisimu' };

const fmtDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Obrolan empat mata dengan manajer: topik, janji yang berjalan, dan jawaban terakhir */
export function ManagerTalkPanel() {
  const career = useGame((s) => s.career)!;
  const world = useGame((s) => s.world)!;
  const idx = useGame((s) => s.idx)!;
  const talk = useGame((s) => s.talkManager);
  const [answer, setAnswer] = useState<{ text: string; tone: 1 | 0 | -1; topic: TalkTopic } | null>(null);
  const p = idx.playerById.get(career.playerId)!;
  const club = p.contract ? idx.clubById.get(p.contract.clubId) : undefined;
  const opts = useMemo(() => talkOptions(world, career, p), [world, career, p]);
  if (career.retired) return null;
  const mgr = club ? world.staff.find((x) => x.id === club.managerId) : undefined;
  const pr = career.mgrPromise;
  const log = (career.talkLog ?? []).slice(answer ? 1 : 0, (answer ? 1 : 0) + 3);
  const label = (t: string) => opts.find((o) => o.id === t)?.label ?? t;

  return (
    <section className="panel talk">
      <div className="card-head">
        <h2>🗣️ Bicara dengan manajer</h2>
        {mgr && career.rel.manager && (
          <span className="muted small">
            {fullName(mgr)} · hubungan {relLabel(career.rel.manager.value).toLowerCase()}
          </span>
        )}
      </div>
      {pr && (
        <p className="talk-promise small">
          🤝 Janji manajer: <b>{pr.label}</b>. Ditagih {fmtDate(pr.until)}.
        </p>
      )}
      {answer && (
        <blockquote className={`talk-answer ${answer.tone > 0 ? 'gain' : answer.tone < 0 ? 'loss' : ''}`} aria-live="polite">
          <div className="muted small">{label(answer.topic)}</div>
          {answer.text}
        </blockquote>
      )}
      <ul className="talk-list">
        {opts.map((o) => (
          <li key={o.id}>
            <button
              className="talk-topic"
              disabled={!o.ok}
              onClick={() => {
                const r = talk(o.id);
                if (r) setAnswer({ ...r, topic: o.id });
              }}
            >
              <b>{o.label}</b>
              <span className="muted small">{o.ok ? o.hint : o.why}</span>
            </button>
          </li>
        ))}
      </ul>
      {log.length > 0 && (
        <>
          <h3>Obrolan sebelumnya</h3>
          <ul className="talk-log small">
            {log.map((x, i) => (
              <li key={i}>
                <span className="muted">
                  {fmtDate(x.date)} · {label(x.topic)}:
                </span>{' '}
                {x.text}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small rel-tip">Satu obrolan per minggu. Hasilnya tergantung hubungan, performa, dan seberapa pandai manajer mengurus pemain.</p>
    </section>
  );
}

/** Hierarki ruang ganti: kapten, wakil, dan siapa yang paling berpengaruh */
export function DressingRoomPanel() {
  const career = useGame((s) => s.career)!;
  const world = useGame((s) => s.world)!;
  const idx = useGame((s) => s.idx)!;
  const go = useGame((s) => s.go);
  const p = idx.playerById.get(career.playerId)!;
  const club = p.contract && !p.isYouth ? idx.clubById.get(p.contract.clubId) : undefined;
  const list = useMemo(() => (club ? hierarchy(world, career, club.id) : []), [world, career, club]);
  if (career.retired || !club || !list.length) return null;
  const me = list.findIndex((x) => x.player.id === p.id);
  const mine = myArmband(career, p);
  const cap = career.captaincy?.clubId === club.id ? career.captaincy : undefined;
  const nameOf = (id?: string) => (id ? (idx.playerById.get(id) ? fullName(idx.playerById.get(id)!) : '-') : '-');
  const shown = list.slice(0, 8);
  if (me >= 8) shown.push(list[me]);

  return (
    <section className="panel dressing">
      <div className="card-head">
        <h2>👥 Ruang ganti</h2>
        <span className="muted small">{club.name}</span>
      </div>
      {cap && (
        <p className="small dr-cap">
          ©️ Kapten <b>{nameOf(cap.captainId)}</b> · wakil <b>{nameOf(cap.viceId)}</b>
        </p>
      )}
      {me >= 0 && (
        <p className="small">
          Pengaruhmu: <b>#{me + 1}</b> dari {list.length} · {TIER_ICON[list[me].tier]} {list[me].tier}
          {mine === 'C' ? ' · kamu kapten tim' : mine === 'VC' ? ' · kamu wakil kapten' : ''}
        </p>
      )}
      <ol className="dr-list">
        {shown.map((x) => {
          const i = list.indexOf(x);
          return (
            <li key={x.player.id} className={x.player.id === p.id ? 'me' : ''}>
              <span className="muted num">{i + 1}</span>
              <span aria-hidden>{TIER_ICON[x.tier]}</span>
              <button className="link dr-name" onClick={() => go({ kind: 'player', playerId: x.player.id })}>
                {x.player.id === p.id ? 'Kamu' : fullName(x.player)}
              </button>
              <span>
                {x.armband && <span className="pill armband">{x.armband === 'C' ? 'C' : 'WK'}</span>}
                {MATE_ICON[career.rel.mates.find((m) => m.playerId === x.player.id && m.clubId === career.rel.clubId)?.tag ?? ''] && (
                  <span className="dr-mate" title={MATE_TITLE[career.rel.mates.find((m) => m.playerId === x.player.id)!.tag]}>
                    {MATE_ICON[career.rel.mates.find((m) => m.playerId === x.player.id)!.tag]}
                  </span>
                )}
              </span>
              <span className="muted small">
                {x.player.mainPosition} · {ageOn(x.player.birthDate, career.currentDate)} th · {x.tier}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="muted small rel-tip">
        Pengaruh datang dari Leadership, usia, reputasi, kualitas, dan lama di klub. Manajer memilih kapten tiap musim dari pemain yang paling berpengaruh
        dan rutin bermain. Kapten hampir selalu dimainkan, tapi bisa kehilangan bannya kalau jarang jadi starter.
      </p>
    </section>
  );
}
