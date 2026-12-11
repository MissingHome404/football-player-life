// v0.62 kabar dunia: pergantian manajer, klub diambil alih, krisis, legenda pensiun.

import { useMemo, useState } from 'react';
import { useGame } from './store';
import { shortDate } from './LeagueSeason';
import type { WorldEvent } from '../game/types';

const ICON: Record<WorldEvent['kind'], string> = { sack: '👔', poach: '🧲', takeover: '💰', crisis: '📉', retire: '👋' };
const KINDS: { id: 'semua' | WorldEvent['kind']; label: string }[] = [
  { id: 'semua', label: 'Semua' },
  { id: 'sack', label: 'Manajer dipecat' },
  { id: 'poach', label: 'Manajer dibajak' },
  { id: 'takeover', label: 'Pemilik baru' },
  { id: 'crisis', label: 'Krisis' },
  { id: 'retire', label: 'Legenda pensiun' },
];

export function WorldHistory() {
  const history = useGame((s) => s.world!.history);
  const idx = useGame((s) => s.idx)!;
  const career = useGame((s) => s.career)!;
  const me = idx.playerById.get(career.playerId)!;
  const myLeague = me.contract ? idx.clubById.get(me.contract.clubId)?.leagueId : undefined;
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>('semua');
  const [mine, setMine] = useState(!!myLeague);
  const list = useMemo(
    () =>
      (history ?? []).filter(
        (e) => (kind === 'semua' || e.kind === kind) && (!mine || !myLeague || (e.clubId && idx.clubById.get(e.clubId)?.leagueId === myLeague)),
      ),
    [history, kind, mine, myLeague, idx],
  );
  return (
    <section>
      <div className="chips" style={{ marginBottom: 10 }}>
        {myLeague && (
          <button className={`chip${mine ? ' sel' : ''}`} aria-pressed={mine} onClick={() => setMine(!mine)}>
            Hanya ligaku
          </button>
        )}
        {KINDS.map((k) => (
          <button key={k.id} className={`chip${kind === k.id ? ' sel' : ''}`} onClick={() => setKind(k.id)}>
            {k.label}
          </button>
        ))}
      </div>
      {list.length ? (
        <ul className="world-history">
          {list.map((e, i) => (
            <li key={`${e.date}:${i}`}>
              <span className="muted small num">{shortDate(e.date)} {e.date.slice(0, 4)}</span>
              <span>
                {ICON[e.kind]} {e.text}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Belum ada kabar. Dunia sepak bola terus bergerak: manajer dipecat, klub berganti pemilik, legenda pensiun.</p>
      )}
    </section>
  );
}
