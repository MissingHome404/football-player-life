// v0.60: bagian Agent (calon agent dengan gaya kerja berbeda) dan kotak negosiasi beberapa ronde
// di kartu tawaran.

import { useState } from 'react';
import { useGame } from './store';
import { money } from './components';
import { AGENT_INFO, agentAvailable } from '../game/sim/transfer';
import { AGENT_STYLE, TRUST_LABEL, agentCandidates, skillOf, styleOf, trustOf } from '../game/sim/agent';
import {
  MAX_ROUNDS,
  PATIENCE_LABEL,
  WAGE_ASKS,
  agentHint,
  demandItems,
  negoOpen,
  startNego,
  type Demand,
  type DemandKey,
} from '../game/sim/nego';
import type { Agent, AgentTier, Contract, Offer, OfferClauses } from '../game/types';

const TIERS: AgentTier[] = ['lokal', 'regional', 'super'];
const pct = (v: number) => `${Math.round(v * 100)}%`;

function Meter({ value, warnLow = false }: { value: number; warnLow?: boolean }) {
  const cls = warnLow ? (value <= 25 ? 'hi' : value <= 50 ? 'mid' : '') : '';
  return (
    <div className="stress" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <div className={`stress-fill ${cls}`} style={{ width: `${value}%` }} />
    </div>
  );
}

function AgentCard({ a, onHire }: { a: Agent; onHire?: () => void }) {
  const st = AGENT_STYLE[styleOf(a)];
  return (
    <div className="agent-card">
      <div className="agent-card-head">
        <b>{a.name}</b>
        <span className="pill">{st.label}</span>
      </div>
      <div className="muted small">
        Negosiasi {skillOf(a)}/20 · komisi {pct(a.fee)}
      </div>
      <div className="small">{st.desc}</div>
      {onHire && (
        <button className="chip" onClick={onHire}>
          Sewa
        </button>
      )}
    </div>
  );
}

/** Agent sekarang + memilih agent baru dari tiga calon per tingkat */
export function AgentSection() {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const hire = useGame((s) => s.hireAgent);
  const fire = useGame((s) => s.fireAgent);
  const [showAgents, setShowAgents] = useState(false);
  const [tierOpen, setTierOpen] = useState<AgentTier | null>(null);
  const p = idx.playerById.get(career.playerId)!;
  const agent = career.agent;
  const agentRank = agent ? TIERS.indexOf(agent.tier) : -1;
  const trust = agent ? trustOf(agent) : 0;

  return (
    <div className="tr-agent">
      <h3>Agent</h3>
      {agent ? (
        <div className="tr-row">
          <div className="agent-now">
            <div>
              <b>{agent.name}</b> <span className="pill">{AGENT_STYLE[styleOf(agent)].label}</span>
            </div>
            <div className="muted small">
              {AGENT_INFO[agent.tier].label} · komisi {pct(agent.fee)} dari gaji dan bonus · negosiasi {skillOf(agent)}/20
            </div>
            <div className="small">{AGENT_STYLE[styleOf(agent)].desc}</div>
            <div className="mind-row small agent-trust">
              <span>Hubungan</span>
              <b className={trust >= 55 ? 'gain' : trust < 35 ? 'loss' : ''}>{TRUST_LABEL(trust)}</b>
            </div>
            <Meter value={trust} warnLow />
          </div>
          <div className="tr-actions">
            <button className="ghost small" onClick={() => setShowAgents(!showAgents)} aria-expanded={showAgents}>
              Ganti
            </button>
            <button className="ghost small" onClick={fire}>
              Lepas
            </button>
          </div>
        </div>
      ) : (
        <p className="muted small">
          Belum punya agent. Tanpa agent, tawaran hanya datang dari klub di negaramu, gajimu lebih kecil, dan kamu menebak sendiri batas klub saat
          negosiasi.
        </p>
      )}
      {(!agent || showAgents) && (
        <div className="tr-tiers">
          {TIERS.filter((t) => TIERS.indexOf(t) >= Math.max(0, agentRank)).map((t) => {
            const info = AGENT_INFO[t];
            const ok = agentAvailable(t, p);
            const open = tierOpen === t;
            const cands = ok && open ? agentCandidates(career, p, t).filter((c) => c.name !== agent?.name) : [];
            return (
              <div key={t} className={`tr-tier ${ok ? '' : 'locked'}`}>
                <b>{info.label}</b>
                <span className="muted small">
                  {info.desc} Komisi dasar {pct(info.fee)}.
                </span>
                {!ok && <span className="small warn">{info.need}</span>}
                <button className="chip" disabled={!ok} aria-expanded={open} onClick={() => setTierOpen(open ? null : t)}>
                  {open ? 'Tutup' : 'Lihat calon'}
                </button>
                {open && (
                  <div className="agent-cands">
                    {cands.map((c) => (
                      <AgentCard
                        key={c.name}
                        a={c}
                        onHire={() => {
                          hire(c);
                          setShowAgents(false);
                          setTierOpen(null);
                        }}
                      />
                    ))}
                    <p className="muted small">Daftar calon berganti tiap dua bulan.</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Daftar klausul (tawaran atau kontrak) */
export function ClauseList({ c }: { c: OfferClauses | Contract }) {
  const release = 'releaseClause' in c ? c.releaseClause : (c as OfferClauses).release;
  const items: string[] = [
    ...(release ? [`Klausul pelepasan ${money(release)}`] : []),
    ...(c.raise ? [`Gaji naik ${pct(c.raise)} tiap musim`] : []),
    ...(c.loyalty ? [`Bonus loyalitas ${money(c.loyalty)}`] : []),
  ];
  if (!items.length) return null;
  return (
    <span className="bonus-list small">
      {items.map((t) => (
        <span key={t} className="bonus-chip">
          {t}
        </span>
      ))}
    </span>
  );
}

/** Kotak negosiasi beberapa ronde */
export function NegoBox({ offer: o, onNote }: { offer: Offer; onNote: (s: string) => void }) {
  const world = useGame((s) => s.world)!;
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const negotiate = useGame((s) => s.negotiate);
  const [wage, setWage] = useState(0);
  const [picked, setPicked] = useState<DemandKey[]>([]);
  const p = idx.playerById.get(career.playerId)!;
  const nego = o.nego ?? startNego(world, career, o, p);
  const open = negoOpen(o);
  const items = demandItems(world, career, o, p);
  const hint = agentHint(career, o, nego);
  const total = wage + items.filter((x) => picked.includes(x.key)).reduce((s, x) => s + x.cost, 0);
  const canWage = o.type !== 'pinjaman';
  const toggle = (k: DemandKey) => setPicked(picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]);
  const submit = () => {
    const d: Demand = { ...(wage ? { wage } : {}) };
    for (const k of picked) (d as Record<string, boolean>)[k] = true;
    onNote(negotiate(o.id, d));
    setWage(0);
    setPicked([]);
  };

  return (
    <div className="nego">
      <div className="nego-head">
        <span className="small">
          {open ? `Ronde ${nego.round + 1} dari ${MAX_ROUNDS}` : 'Negosiasi selesai'} · sikap klub:{' '}
          <b className={nego.patience >= 50 ? 'gain' : nego.patience < 25 ? 'loss' : ''}>{PATIENCE_LABEL(nego.patience)}</b>
        </span>
      </div>
      <Meter value={nego.patience} warnLow />
      {nego.log.length > 0 && (
        <ul className="nego-log small">
          {nego.log.map((l, i) => (
            <li key={i} className={`by-${l.by}`}>
              <b>{l.by === 'kamu' ? 'Kamu' : l.by === 'klub' ? 'Klub' : 'Agent'}:</b> {l.text}
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <>
          <p className="small nego-hint">{hint.text}</p>
          {canWage && (
            <div className="chips nego-chips" role="group" aria-label="Kenaikan gaji">
              <span className="muted small">Gaji</span>
              {[0, ...WAGE_ASKS].map((v) => (
                <button key={v} className={`chip ${wage === v ? 'sel' : ''}`} aria-pressed={wage === v} onClick={() => setWage(v)}>
                  {v ? `+${pct(v)}` : 'tetap'}
                </button>
              ))}
            </div>
          )}
          {items.length > 0 && (
            <div className="chips nego-chips" role="group" aria-label="Permintaan lain">
              {items.map((it) => (
                <button
                  key={it.key}
                  className={`chip ${picked.includes(it.key) ? 'sel' : ''}`}
                  aria-pressed={picked.includes(it.key)}
                  onClick={() => toggle(it.key)}
                  title={it.impossible ? 'Tidak realistis: terlalu banyak pemain seposisi yang lebih bagus' : `Senilai sekitar ${pct(it.cost)} gaji`}
                >
                  {it.label} <span className={it.impossible ? 'loss' : 'muted'}>{it.impossible ? '✕' : `≈${pct(it.cost)}`}</span>
                </button>
              ))}
            </div>
          )}
          <div className="nego-foot">
            <span className="small">
              Total permintaan ≈ <b className={hint.est !== null && total > hint.est + 0.005 ? 'loss' : ''}>{pct(total)}</b>
              {hint.est !== null && <span className="muted"> · perkiraan agent ≈ {pct(hint.est)}</span>}
            </span>
            <button className="primary small-btn" disabled={total <= 0} onClick={submit}>
              Ajukan ke klub
            </button>
          </div>
        </>
      ) : (
        <p className="muted small">Klub tidak mau menawar lagi. Terima atau tolak tawaran ini.</p>
      )}
    </div>
  );
}
