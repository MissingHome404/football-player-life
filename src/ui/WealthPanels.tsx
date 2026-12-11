// Harta & keluarga (v0.68): rumah milik sendiri, rumah orang tua, reksa dana saham, bisnis
// sampingan, dan keluarga kecilmu. Dipakai di halaman Kehidupan.

import { useGame } from './store';
import { money } from './components';
import { ageOn } from '../game/gen/player';
import { econOf } from '../game/sim/economy';
import { HOUSES } from '../game/sim/life';
import { BIZ, BUYABLE, OWN_UPKEEP, bizCost, bizValue, homePrice, homeValue, marketOf, netWorth, parentsHomePrice, stockValue, type BizKind } from '../game/sim/wealth';

type Act = (op: Parameters<ReturnType<typeof useGame.getState>['lifeOp']>[0]) => void;

const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;

export function NetWorth() {
  const career = useGame((s) => s.career)!;
  return (
    <>
      {' '}
      · Kekayaan bersih <b>{money(netWorth(career))}</b>
    </>
  );
}

function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 120},${30 - ((v - min) / Math.max(0.01, max - min)) * 28 - 1}`).join(' ');
  const up = data[data.length - 1] >= data[0];
  return (
    <svg className="spark" viewBox="0 0 120 30" width="120" height="30" role="img" aria-label="Grafik indeks saham 52 minggu">
      <polyline points={pts} fill="none" stroke={up ? 'var(--accent)' : '#d9534f'} strokeWidth="1.5" />
    </svg>
  );
}

export function PropertyPanel({ act }: { act: Act }) {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const p = idx.playerById.get(career.playerId)!;
  const econ = econOf(p.nationalityId);
  const life = career.life;
  const home = life.home;
  const value = homeValue(life);
  return (
    <section className="panel">
      <h2>Properti</h2>
      {home ? (
        <p className="small">
          Kamu memiliki <b>{HOUSES[home.id].label.toLowerCase()}</b> sejak {home.bought.slice(0, 4)}. Nilai sekarang <b>{money(value)}</b> (beli {money(home.price)}, {pct(value / home.price - 1)}).
          {life.house === home.id ? ` Tanpa sewa, biaya perawatan ${Math.round(OWN_UPKEEP * 100)}% dari sewa.` : ' Kamu sedang tinggal di tempat lain.'}
        </p>
      ) : (
        <p className="muted small">Kamu masih menyewa. Membeli rumah menghapus biaya sewa (tinggal perawatan) dan nilainya ikut naik turun dengan pasar properti.</p>
      )}
      <div className="shop-grid">
        {BUYABLE.map((id) => {
          const price = homePrice(id, econ);
          const mine = home?.id === id;
          return (
            <div key={id} className={`shop-card ${mine ? 'cur' : ''}`}>
              <b>{mine ? 'Milikmu: ' : 'Beli '}{HOUSES[id].label.toLowerCase()}</b>
              <span className="small">{money(price)}</span>
              {mine ? (
                <button className="chip" onClick={() => act({ op: 'sellHome' })}>
                  Jual ({money(value * 0.97)})
                </button>
              ) : (
                <button className="chip" disabled={career.money + (home ? value * 0.97 : 0) < price} onClick={() => act({ op: 'buyHome', id })}>
                  {home ? 'Tukar ke sini' : 'Beli'}
                </button>
              )}
            </div>
          );
        })}
        <div className={`shop-card ${life.parentsHome ? 'cur' : ''}`}>
          <b>Rumah untuk orang tua</b>
          <span className="muted small">Hadiah sekali seumur hidup. Dukungan keluarga naik besar.</span>
          {life.parentsHome ? (
            <span className="pill ok">Sudah dibelikan ({life.parentsHome.slice(0, 4)})</span>
          ) : (
            <button className="chip" disabled={career.money < parentsHomePrice(econ)} onClick={() => act({ op: 'parentsHome' })}>
              Belikan ({money(parentsHomePrice(econ))})
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function InvestPanel({ act }: { act: Act }) {
  const career = useGame((s) => s.career)!;
  const idx = useGame((s) => s.idx)!;
  const p = idx.playerById.get(career.playerId)!;
  const econ = econOf(p.nationalityId);
  const life = career.life;
  const m = marketOf(life);
  const val = stockValue(life);
  const hist = m.hist ?? [];
  const yearAgo = hist[0] ?? m.stock;
  const b = life.biz && !life.biz.closed ? life.biz : undefined;
  return (
    <section className="panel">
      <h2>Investasi</h2>
      <div className="inv-row">
        <div>
          <b>Reksa dana saham</b>
          <div className="muted small">
            Indeks {m.stock.toFixed(1)} ({pct(m.stock / yearAgo - 1)} dalam {hist.length} minggu). Rata-rata naik sekitar 7% per tahun, tapi bisa anjlok.
          </div>
          {life.invest && (
            <div className="small">
              Nilai <b>{money(val)}</b> · modal {money(life.invest.cost)} · <span className={val >= life.invest.cost ? 'gain' : 'loss'}>{pct(val / life.invest.cost - 1)}</span>
            </div>
          )}
        </div>
        <Spark data={hist} />
      </div>
      <div className="chips">
        {[0.1, 0.25, 0.5].map((f) => (
          <button key={f} className="chip" disabled={career.money * f < 100} onClick={() => act({ op: 'invest', amount: Math.floor(career.money * f) })}>
            Investasikan {f * 100}% uang
          </button>
        ))}
        <button className="chip" disabled={!life.invest} onClick={() => act({ op: 'divest', amount: val / 2 })}>
          Cairkan 50%
        </button>
        <button className="chip" disabled={!life.invest} onClick={() => act({ op: 'divest', amount: val })}>
          Cairkan semua
        </button>
      </div>

      <h3 className="mt">Bisnis sampingan</h3>
      {b ? (
        <div className="small">
          <b>{b.name}</b> <span className="muted">({BIZ[b.kind as BizKind]?.label ?? b.kind}, sejak {b.since.slice(0, 4)})</span>
          <div>
            Nilai <b>{money(bizValue(life))}</b> · modal {money(b.invested)} · dividen diterima {money(b.earned ?? 0)}
          </div>
          <button className="chip" onClick={() => act({ op: 'bizClose' })}>
            Jual bisnis ({money(b.value * 0.95)})
          </button>
        </div>
      ) : (
        <>
          {life.biz?.closed && <p className="muted small">Bisnis terakhirmu, {life.biz.name}, sudah tutup.</p>}
          <div className="shop-grid">
            {(Object.keys(BIZ) as BizKind[]).map((k) => (
              <div key={k} className="shop-card">
                <b>{BIZ[k].label}</b>
                <span className="muted small">{BIZ[k].desc}</span>
                <span className="small">Modal {money(bizCost(k, econ))}</span>
                <button className="chip" disabled={career.money < bizCost(k, econ)} onClick={() => act({ op: 'biz', kind: k, name: `${BIZ[k].label} ${p.lastName || p.firstName}` })}>
                  Buka
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function FamilyPanel() {
  const career = useGame((s) => s.career)!;
  const partner = career.rel.partner;
  const kids = career.life.children ?? [];
  const exp = career.life.expecting;
  const stage = partner ? { pacaran: 'Pacar', tunangan: 'Tunangan', menikah: 'Istri' }[partner.stage] : null;
  return (
    <section className="panel">
      <h2>Keluarga</h2>
      <ul className="fam-list small">
        <li>
          👪 Orang tua · dukungan <b>{career.family.support}/20</b>
          {career.life.parentsHome && <span className="muted"> · tinggal di rumah darimu</span>}
        </li>
        {partner ? (
          <li>
            💑 {stage}: <b>{partner.name}</b> <span className="muted">sejak {partner.since.slice(0, 4)}</span>
          </li>
        ) : (
          <li className="muted">Belum punya pasangan.</li>
        )}
        {kids.map((k) => (
          <li key={`${k.name}-${k.born}`}>
            {k.sex === 'L' ? '👦' : '👧'} <b>{k.name}</b> <span className="muted">· {ageOn(k.born, career.currentDate)} tahun</span>
          </li>
        ))}
        {exp && <li>🍼 Anak berikutnya diperkirakan lahir {exp.slice(8)}/{exp.slice(5, 7)}/{exp.slice(0, 4)}</li>}
      </ul>
      {!kids.length && partner?.stage === 'menikah' && <p className="muted small">Keluarga kecilmu mungkin segera bertambah.</p>}
      {kids.some((k) => k.sex === 'L') && <p className="muted small">Saat pensiun, putramu bisa meneruskan kariermu di generasi berikutnya.</p>}
    </section>
  );
}
