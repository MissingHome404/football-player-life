// Panel Kontrak & transfer: kontrak sekarang, agent, permintaan ke klub,
// kartu perbandingan tawaran klub, dan riwayat klub.

import { badgeValue } from '../game/sim/badges';
import { useState } from 'react';
import { useGame } from './store';
import { Badge, Flag, Stars, caStars, money } from './components';
import { shortDate } from './LeagueSeason';
import { ageOn } from '../game/gen/player';
import { addDays } from '../game/date';
import { fullName } from '../game/gen/names';
import { groupOf } from '../game/sim/match';
import { squadOf } from '../game/sim/season';
import { SETTLE_DAYS, marketValue, transferWindow } from '../game/sim/transfer';
import type { ContractBonus, Offer, PlayingStyle } from '../game/types';
import { AgentSection, ClauseList, NegoBox } from './AgentNego';
import { negoOpen } from '../game/sim/nego';
import { bonusOf } from '../game/sim/bonus';

const TYPE_LABEL: Record<Offer['type'], string> = {
  transfer: 'Transfer',
  bebas: 'Bebas transfer',
  pinjaman: 'Pinjaman',
  perpanjangan: 'Perpanjangan',
};

const STYLE_LABEL: Record<PlayingStyle, string> = {
  Possession: 'Penguasaan bola',
  Gegenpress: 'Gegenpress',
  Counter: 'Serangan balik',
  Direct: 'Bola langsung',
  'Wing Play': 'Main lewat sayap',
  Defensive: 'Bertahan',
};

const pressure = (fans: number) =>
  fans < 100_000 ? 'Rendah' : fans < 600_000 ? 'Sedang' : fans < 2_000_000 ? 'Tinggi' : 'Sangat tinggi';

/** Daftar bonus performa kontrak (angka kotor, sebelum pajak & agent) */
export function BonusList({ b }: { b: ContractBonus }) {
  const items: [string, number][] = (
    [
      ['Dimainkan', b.app],
      ['Di bangku, tidak main', b.unused],
      ['Per gol', b.goal],
      ['Per assist', b.assist],
      ['Clean sheet', b.cs],
      ['Juara (liga/piala/benua)', b.trophy],
    ] as [string, number][]
  ).filter(([, v]) => v > 0);
  return (
    <span className="bonus-list small">
      {items.map(([k, v]) => (
        <span key={k} className="bonus-chip">
          {k} <b>{money(v)}</b>
        </span>
      ))}
    </span>
  );
}

/** Bonus kontrak sekarang + riwayat bonus & denda */
function BonusPanel() {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const [open, setOpen] = useState(false);
  const p = idx.playerById.get(career.playerId)!;
  const b = p.isYouth ? undefined : bonusOf(p.contract, p);
  const log = career.bonusLog ?? [];
  const year = career.currentDate.slice(0, 4);
  const thisYear = log.filter((e) => e.date.startsWith(year));
  const got = thisYear.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const fines = thisYear.filter((e) => e.amount < 0).reduce((a, e) => a + e.amount, 0);
  if (!b && !log.length) return null;
  return (
    <div className="tr-bonus">
      <h3>Bonus performa</h3>
      {b ? (
        <>
          <BonusList b={b} />
          <p className="muted small">
            Dibayar setelah tiap laga liga, piala, dan kompetisi benua (dipotong pajak 30% dan komisi agent). Kartu merah: denda 2 minggu gaji
            (merah langsung) atau 1 minggu (dua kuning). Penghargaan individu (Pemain Terbaik, Top Skor, Raja Assist, Sarung Tangan Emas, dll.) juga
            memberi bonus uang.
          </p>
        </>
      ) : (
        <p className="muted small">Kontrakmu sekarang tidak punya bonus performa.</p>
      )}
      {log.length > 0 && (
        <>
          <p className="small">
            Tahun {year}: bonus <b className="gain">{money(got)}</b>
            {fines < 0 && (
              <>
                {' '}
                · denda <b className="loss">{money(-fines)}</b>
              </>
            )}
          </p>
          <button className="link old-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Sembunyikan riwayat bonus' : `Riwayat bonus & denda (${log.length})`}
          </button>
          {open && (
            <ul className="bonus-log small">
              {log.map((e, i) => (
                <li key={i}>
                  <span className="muted num">{shortDate(e.date)}</span>
                  <span>{e.label}</span>
                  <b className={`num ${e.amount < 0 ? 'loss' : 'gain'}`}>
                    {e.amount < 0 ? '−' : '+'}
                    {money(Math.abs(e.amount))}
                  </b>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function TransferPanel() {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const setWish = useGame((s) => s.setWish);
  const [showHistory, setShowHistory] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirmRetire, setConfirmRetire] = useState(false);
  const retire = useGame((s) => s.retire);

  const p = idx.playerById.get(career.playerId)!;
  const club = p.contract ? idx.clubById.get(p.contract.clubId) : undefined;
  const date = career.currentDate;
  const win = transferWindow(date);
  const age = ageOn(p.birthDate, date);
  const senior = !!p.contract && !p.isYouth;
  const parent = career.loan ? idx.clubById.get(career.loan.parentClubId) : undefined;
  const settledUntil = career.signed && addDays(career.signed, SETTLE_DAYS) > date ? addDays(career.signed, SETTLE_DAYS) : null;

  return (
    <section className="panel transfer">
      <header className="tr-head">
        <h2>Kontrak & transfer</h2>
        <span className={`pill ${win.open ? 'ok' : ''}`}>
          {win.label} · {win.open ? 's/d' : 'buka'} {shortDate(win.until)}
        </span>
      </header>

      <div className="tr-now">
        {club && p.contract ? (
          <>
            <Badge club={club} size={28} />
            <div>
              <b>{club.name}</b>
              <div className="muted small">
                {p.isYouth ? 'Akademi / U19' : `Peran dijanjikan: ${p.contract.role}`} · {money(p.contract.wagePerWeek)}/mg ·
                s/d {shortDate(career.loan ? career.loan.until : p.contract.expires)} {(career.loan ? career.loan.until : p.contract.expires).slice(0, 4)}
              </div>
              {parent && <div className="muted small">Dipinjamkan dari {parent.name}</div>}
              {!p.isYouth && !career.loan && <ClauseList c={p.contract} />}
              {!p.isYouth && !career.loan && p.contract.role === 'Inti' && !p.contract.releaseClause && (
                <div className="muted small">Tanpa klausul pelepasan, klubmu bisa menolak menjualmu.</div>
              )}
            </div>
          </>
        ) : (
          <div>
            <b>{career.teamLabel}</b>
            <div className="muted small">
              {age < 16
                ? 'Pemain amatir. Masuk akademi lewat trial pemandu bakat; kontrak profesional bisa datang mulai umur 16.'
                : 'Belum punya kontrak. Klub boleh mengontrakmu kapan saja tanpa biaya transfer.'}
            </div>
          </div>
        )}
        <div className="tr-value">
          <div className="muted small">Nilai pasar</div>
          <b>± {money(marketValue(p, date, badgeValue(career)))}</b>
        </div>
      </div>

      <BonusPanel />

      <AgentSection />

      {senior && !career.loan && (
        <div className="tr-wish">
          <h3>Permintaan ke klub</h3>
          <div className="chips">
            {age <= 23 && (
              <button
                className={`chip ${career.wantsLoan ? 'sel' : ''}`}
                aria-pressed={career.wantsLoan}
                onClick={() => setWish({ wantsLoan: !career.wantsLoan })}
              >
                Minta dipinjamkan
              </button>
            )}
            <button
              className={`chip ${career.listed ? 'sel' : ''}`}
              aria-pressed={career.listed}
              onClick={() => setWish({ listed: !career.listed })}
            >
              Minta dijual
            </button>
          </div>
          <p className="muted small">
            {career.wantsLoan
              ? 'Klub mencarikan klub peminjam saat bursa transfer buka.'
              : career.listed
                ? 'Kamu masuk daftar jual: tawaran lebih sering datang saat bursa buka.'
                : settledUntil
                  ? `Kamu baru tanda tangan kontrak, jadi klub lain belum akan menawar sampai ${shortDate(settledUntil)} ${settledUntil.slice(0, 4)}, kecuali kamu minta dijual.`
                  : 'Tawaran datang sendiri saat bursa transfer buka (musim panas, dan lebih jarang di bulan Januari), tergantung reputasi, performa, dan agentmu.'}
          </p>
        </div>
      )}

      {note && (
        <p className="tr-note" role="status">
          {note}
        </p>
      )}

      {career.offers.length > 0 && (
        <div className="tr-offers">
          <h3>Tawaran ({career.offers.length})</h3>
          {career.offers.map((o) => (
            <OfferCard key={o.id} offer={o} onNote={setNote} />
          ))}
        </div>
      )}

      {career.history.length > 0 && (
        <>
          <button className="link old-toggle" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>
            {showHistory ? 'Sembunyikan riwayat klub' : `Riwayat klub (${career.history.length})`}
          </button>
          {showHistory && (
            <ol className="tr-history">
              {[...career.history].reverse().map((h, i) => (
                <li key={i}>
                  <span className="muted small num">
                    {h.from.slice(0, 7)} – {h.to ? h.to.slice(0, 7) : 'sekarang'}
                  </span>
                  <span>{h.team}</span>
                  <span className="pill">{h.kind}</span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}

      <div className="retire-box">
        {confirmRetire ? (
          <>
            <p className="small">
              <b>Yakin gantung sepatu?</b> Karier di save ini selesai dan tidak bisa dilanjutkan lagi. Kamu akan melihat
              ringkasan karier, skor legacy, dan bisa mengunduh statistik untuk Football Manager.
              {age < 30 && ` Umurmu baru ${age} tahun, masih banyak waktu.`}
            </p>
            <div className="retire-actions">
              <button className="danger" onClick={retire}>
                Ya, pensiun sekarang
              </button>
              <button className="ghost" onClick={() => setConfirmRetire(false)}>
                Batal
              </button>
            </div>
          </>
        ) : (
          <button className="link" onClick={() => setConfirmRetire(true)}>
            Pensiun…
          </button>
        )}
      </div>
    </section>
  );
}

function OfferCard({ offer: o, onNote }: { offer: Offer; onNote: (s: string) => void }) {
  const world = useGame((s) => s.world)!;
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const go = useGame((s) => s.go);
  const accept = useGame((s) => s.acceptOffer);
  const reject = useGame((s) => s.rejectOffer);
  const [confirm, setConfirm] = useState(false);
  const [nego, setNego] = useState(false);

  const p = idx.playerById.get(career.playerId)!;
  const club = idx.clubById.get(o.clubId)!;
  const league = world.leagues.find((l) => l.id === club.leagueId)!;
  const current = p.contract?.wagePerWeek ?? 0;
  const diff = current ? Math.round(((o.wage - current) / current) * 100) : null;
  const g = groupOf(p.mainPosition);
  const rivals = squadOf(world, club.id)
    .filter((q) => !q.isYouth && !q.isUser && groupOf(q.mainPosition) === g)
    .sort((a, b) => b.ca - a.ca);
  const better = rivals.filter((q) => q.ca > p.ca + 2).length;
  const top = rivals[0];
  const canNego = negoOpen(o);

  return (
    <article className="offer">
      <header className="offer-head">
        <Badge club={club} size={32} />
        <div className="offer-title">
          <button className="link" onClick={() => go({ kind: 'club', clubId: club.id })}>
            {club.name}
          </button>
          <div className="muted small">
            <Flag id={club.countryId} /> {league.name} <Stars value={league.reputation / 20} />
          </div>
        </div>
        <span className="pill">{o.viaClause ? 'Klausul pelepasan' : TYPE_LABEL[o.type]}</span>
        {o.late && <span className="pill warn-pill">⏰ Menit terakhir: hangus {o.expires.slice(8)}/{o.expires.slice(5, 7)}</span>}
      </header>

      <dl className="offer-grid">
        <dt>Gaji</dt>
        <dd>
          {money(o.wage)}/mg{' '}
          {diff !== null && o.type !== 'pinjaman' && (
            <span className={diff >= 0 ? 'gain' : 'loss'}>
              ({diff >= 0 ? '+' : ''}
              {diff}%)
            </span>
          )}
        </dd>
        <dt>{o.type === 'pinjaman' ? 'Pinjaman' : 'Kontrak'}</dt>
        <dd>{o.type === 'pinjaman' ? `s/d ${shortDate(o.until!)} ${o.until!.slice(0, 4)}` : `${o.years} tahun`}</dd>
        <dt>Peran dijanjikan</dt>
        <dd>
          <b>{o.role}</b>
        </dd>
        {o.bonus && (
          <>
            <dt>Bonus performa</dt>
            <dd>
              <BonusList b={o.bonus} />
            </dd>
          </>
        )}
        {o.signOn > 0 && (
          <>
            <dt>Bonus tanda tangan</dt>
            <dd>{money(o.signOn)}</dd>
          </>
        )}
        {o.clauses && (o.clauses.release || o.clauses.raise || o.clauses.loyalty) ? (
          <>
            <dt>Klausul</dt>
            <dd>
              <ClauseList c={o.clauses} />
            </dd>
          </>
        ) : null}
        {o.fee > 0 && (
          <>
            <dt>{o.viaClause ? 'Klausul ditebus' : 'Biaya transfer'}</dt>
            <dd>{money(o.fee)}</dd>
          </>
        )}
        <dt>Reputasi klub</dt>
        <dd>
          <Stars value={club.reputation / 20} />
        </dd>
        <dt>Fasilitas latihan</dt>
        <dd>
          <Stars value={club.facilities.training} />
        </dd>
        <dt>Akademi</dt>
        <dd>
          <Stars value={club.facilities.youth} />
        </dd>
        <dt>Tekanan fans</dt>
        <dd>{pressure(club.fanBase)}</dd>
        <dt>Gaya main</dt>
        <dd>{STYLE_LABEL[club.playingStyle]}</dd>
        <dt>Saingan seposisi</dt>
        <dd>
          {top ? (
            <>
              {fullName(top)} <Stars value={caStars(top.ca)} />
              <div className="muted small">
                {better ? `${better} pemain seposisi lebih bagus darimu` : 'Tidak ada yang jelas lebih bagus darimu'}
              </div>
            </>
          ) : (
            '-'
          )}
        </dd>
      </dl>

      <div className="offer-actions">
        {confirm ? (
          <>
            <button className="primary small-btn" onClick={() => accept(o.id)}>
              Ya, terima
            </button>
            <button className="ghost small" onClick={() => setConfirm(false)}>
              Batal
            </button>
          </>
        ) : (
          <>
            <button className="primary small-btn" onClick={() => setConfirm(true)}>
              Terima
            </button>
            {(canNego || o.nego) && (
              <button className={`ghost small ${nego ? 'sel' : ''}`} aria-expanded={nego} onClick={() => setNego(!nego)}>
                {nego ? 'Tutup negosiasi' : canNego ? 'Negosiasi' : 'Riwayat negosiasi'}
              </button>
            )}
            <button className="ghost small" onClick={() => reject(o.id)}>
              Tolak
            </button>
          </>
        )}
      </div>
      {nego && <NegoBox offer={o} onNote={onNote} />}
      <div className="muted small">
        Berlaku s/d {shortDate(o.expires)}
        {!canNego && ' · klub tidak mau menawar lagi'}
      </div>
    </article>
  );
}
