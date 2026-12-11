// Harta (v0.68): beli rumah sendiri (bukan sewa), belikan rumah untuk orang tua, reksa dana saham
// yang naik turun mengikuti pasar, dan bisnis sampingan (kafe, barbershop, brand pakaian,
// akademi sepak bola) dengan untung-rugi dan kejadiannya sendiri.

import type { Career, Life } from '../types';
import { Rng, clamp } from '../rng';
import { HOUSES, type HouseId } from './life';
export { OWN_UPKEEP } from './life';
import { addNews, paper } from './news';
import { addFans, addMedia } from './relations';
import { addMoment } from './moments';

/** harga beli = sewa mingguan x 52 x 18 (rasio harga/sewa wajar) */
export const homePrice = (id: HouseId, econ: number) => Math.round(HOUSES[id].cost * 52 * 18 * econ);
export const BUYABLE: HouseId[] = ['apartemen', 'rumah', 'mewah'];
export const parentsHomePrice = (econ: number) => Math.round(homePrice('rumah', econ) * 0.6);

export type BizKind = 'barbershop' | 'kafe' | 'fashion' | 'akademi';
export const BIZ: Record<BizKind, { label: string; desc: string; cost: number; mu: number; sigma: number; yield: number }> = {
  barbershop: { label: 'Barbershop', desc: 'Modal kecil, untung kecil tapi stabil.', cost: 20_000, mu: 0.001, sigma: 0.016, yield: 0.08 },
  kafe: { label: 'Kafe', desc: 'Bisa viral, bisa sepi. Bergantung pada lokasi dan tren.', cost: 50_000, mu: 0.0013, sigma: 0.032, yield: 0.06 },
  fashion: { label: 'Brand pakaian', desc: 'Makin banyak follower-mu, makin laku. Risiko tinggi.', cost: 150_000, mu: 0.0016, sigma: 0.045, yield: 0.05 },
  akademi: { label: 'Akademi sepak bola', desc: 'Untung tipis, tapi fans dan media menyukainya.', cost: 300_000, mu: 0.0008, sigma: 0.012, yield: 0.03 },
};
export const bizCost = (k: BizKind, econ: number) => Math.round(BIZ[k].cost * econ);

type Market = NonNullable<Life['market']>;
export const marketOf = (life: Life): Market => life.market ?? { stock: 100, prop: 100, hist: [100] };

export const stockValue = (life: Life) => (life.invest ? life.invest.units * marketOf(life).stock : 0);
export const homeValue = (life: Life) => (life.home ? Math.round((life.home.price * marketOf(life).prop) / life.home.idx) : 0);
export const bizValue = (life: Life) => (life.biz && !life.biz.closed ? life.biz.value : 0);

/** Kekayaan bersih: uang + tabungan + saham + rumah + bisnis */
export function netWorth(career: Career): number {
  const l = career.life;
  return Math.round(career.money + l.savings + stockValue(l) + homeValue(l) + bizValue(l));
}

const fmt = (v: number) => `€${Math.round(v).toLocaleString('id-ID')}`;

/** Gerak pasar mingguan, dividen bisnis, dan kejadian bisnis. Mengubah career langsung. */
export function wealthWeek(career: Career, followers: number, notes: string[]) {
  const life = career.life;
  const rng = new Rng(`${career.characterSeed}:market:${career.currentDate}`);
  const m = { ...marketOf(life) };
  // saham: rata-rata ~7%/tahun setelah sesekali anjlok (drift 0,25%/minggu dikurangi crash 1% x 12%); properti: ~4%/tahun, jauh lebih tenang
  let r = rng.normal(0.0025, 0.022);
  if (rng.chance(0.01)) r -= 0.12;
  m.stock = Math.round(m.stock * Math.exp(r) * 100) / 100;
  m.prop = Math.round(m.prop * Math.exp(rng.normal(0.0008, 0.004)) * 100) / 100;
  m.hist = [...(m.hist ?? []), m.stock].slice(-52);
  life.market = m;
  if (life.invest && life.invest.units > 0 && r <= -0.06) {
    addNews(career, { kind: 'world', source: paper(rng), title: 'Pasar saham anjlok', body: `Indeks saham turun ${Math.round(-r * 100)}% dalam seminggu. Portofolio reksa danamu ikut tertekan.`, tone: -1 });
    notes.push(`📉 Pasar saham turun ${Math.round(-r * 100)}% minggu ini.`);
  }

  const b = life.biz;
  if (b && !b.closed) {
    const def = BIZ[b.kind as BizKind];
    const boost = b.kind === 'fashion' ? Math.log10(Math.max(10, followers)) * 0.00015 : 0;
    b.value = Math.round(b.value * Math.exp(rng.normal(def.mu + boost, def.sigma)));
    // dividen mingguan selama bisnisnya sehat
    if (b.value >= b.invested * 0.6) {
      const div = Math.round((b.value * def.yield) / 52);
      career.money = Math.round((career.money + div) * 100) / 100;
      b.earned = (b.earned ?? 0) + div;
    }
    // kejadian bisnis sekitar sebulan sekali
    if (career.currentDate.slice(8, 10) <= '07' && rng.chance(0.2)) {
      const good = rng.chance(0.5);
      const big = def.sigma >= 0.03; // kafe & brand pakaian lebih liar
      const f = good ? rng.float(1.05, big ? 1.25 : 1.14) : rng.float(big ? 0.75 : 0.86, 0.95);
      b.value = Math.round(b.value * f);
      const text = good
        ? rng.pick([`${b.name} viral di media sosial, antrean pelanggan mengular.`, `${b.name} dapat kontrak kerja sama dengan merek besar.`, `Ulasan bagus membuat ${b.name} makin ramai.`])
        : rng.pick([`Pegawai ${b.name} ketahuan menggelapkan uang.`, `${b.name} sepi pelanggan bulan ini.`, `Biaya sewa tempat ${b.name} naik tajam.`]);
      career.inbox.unshift({ id: `biz-${career.currentDate}`, date: career.currentDate, from: b.name, title: good ? 'Kabar baik dari bisnismu' : 'Kabar buruk dari bisnismu', body: `${text} Nilai bisnismu sekarang sekitar ${fmt(b.value)}.` });
    }
    if (b.value < b.invested * 0.3) {
      b.closed = career.currentDate;
      career.money = Math.round((career.money + b.value) * 100) / 100;
      career.stress = clamp(career.stress + 6, 0, 100);
      career.inbox.unshift({ id: `biz-close-${career.currentDate}`, date: career.currentDate, from: b.name, title: `${b.name} bangkrut`, body: `Bisnismu tidak bisa diselamatkan. Sisa aset ${fmt(b.value)} kembali ke rekeningmu. Modal awal ${fmt(b.invested)}.` });
      addNews(career, { kind: 'gossip', source: paper(rng), title: `Bisnis ${b.name} tutup`, body: `Bisnis sampingan milik pesepak bola itu resmi tutup setelah merugi.`, me: true, tone: -1 });
    }
  }
}

export type WealthOp =
  | { op: 'buyHome'; id: HouseId }
  | { op: 'sellHome' }
  | { op: 'parentsHome' }
  | { op: 'invest'; amount: number }
  | { op: 'divest'; amount: number }
  | { op: 'biz'; kind: BizKind; name: string }
  | { op: 'bizClose' };

/** Jalankan aksi harta pada salinan karier. Mengembalikan teks hasil, '' kalau gagal tanpa pesan, atau pesan gagal + ok=false */
export function applyWealth(career: Career, op: WealthOp, econ: number, rng: Rng): { ok: boolean; text: string } {
  const life = career.life;
  const m = marketOf(life);
  const no = (text: string) => ({ ok: false, text });
  switch (op.op) {
    case 'buyHome': {
      if (!BUYABLE.includes(op.id)) return no('');
      if (life.home?.id === op.id) return no('');
      const price = homePrice(op.id, econ);
      const back = life.home ? Math.round(homeValue(life) * 0.97) : 0;
      if (career.money + back < price) return no(`Uangmu belum cukup untuk membeli ${HOUSES[op.id].label.toLowerCase()} (${fmt(price)}).`);
      career.money = Math.round((career.money + back - price) * 100) / 100;
      const first = !life.home && !(career.moments ?? []).some((x) => x.key.startsWith('home:'));
      life.home = { id: op.id, price, bought: career.currentDate, idx: m.prop };
      if (life.house !== op.id) {
        life.house = op.id;
        life.houseSince = career.currentDate;
      }
      career.stress = clamp(career.stress - 3, 0, 100);
      addMoment(career, { key: `home:${career.currentDate}`, date: career.currentDate, kind: 'family', title: first ? `Membeli rumah pertama: ${HOUSES[op.id].label.toLowerCase()}` : `Membeli ${HOUSES[op.id].label.toLowerCase()}`, text: fmt(price) });
      return { ok: true, text: `Kamu membeli ${HOUSES[op.id].label.toLowerCase()} seharga ${fmt(price)}${back ? ` (rumah lama terjual ${fmt(back)})` : ''}. Tidak ada sewa lagi, hanya biaya perawatan.` };
    }
    case 'sellHome': {
      if (!life.home) return no('');
      const v = Math.round(homeValue(life) * 0.97);
      career.money = Math.round((career.money + v) * 100) / 100;
      const gain = v - life.home.price;
      life.home = undefined;
      return { ok: true, text: `Rumahmu terjual ${fmt(v)} (${gain >= 0 ? 'untung' : 'rugi'} ${fmt(Math.abs(gain))}). Kamu sekarang menyewa tempat tinggalmu.` };
    }
    case 'parentsHome': {
      if (life.parentsHome) return no('');
      const price = parentsHomePrice(econ);
      if (career.money < price) return no(`Uangmu belum cukup untuk membelikan rumah orang tuamu (${fmt(price)}).`);
      career.money = Math.round((career.money - price) * 100) / 100;
      life.parentsHome = career.currentDate;
      career.family.support = clamp(career.family.support + 6, 1, 20);
      career.stress = clamp(career.stress - 5, 0, 100);
      addMoment(career, { key: 'parentsHome', date: career.currentDate, kind: 'family', title: 'Membelikan rumah untuk orang tua', text: fmt(price) });
      addNews(career, { kind: 'gossip', source: paper(rng), title: 'Hadiah terindah untuk orang tua', body: 'Seorang pesepak bola membelikan rumah untuk orang tuanya. Video ibunya menangis haru ditonton jutaan kali.', me: true, tone: 1 });
      return { ok: true, text: `Kamu menyerahkan kunci rumah baru kepada orang tuamu. Ibumu menangis, ayahmu memelukmu lama sekali.` };
    }
    case 'invest': {
      const v = Math.min(op.amount, Math.max(0, career.money));
      if (v < 100) return no('Minimal investasi €100.');
      const fee = v * 0.005;
      const units = (v - fee) / m.stock;
      career.money = Math.round((career.money - v) * 100) / 100;
      const inv = (life.invest ??= { units: 0, cost: 0 });
      inv.units += units;
      inv.cost += v;
      if (!life.market) life.market = m;
      return { ok: true, text: `${fmt(v)} masuk reksa dana saham (biaya ${fmt(fee)}).` };
    }
    case 'divest': {
      if (!life.invest || life.invest.units <= 0) return no('');
      const total = stockValue(life);
      const v = Math.min(op.amount, total);
      const share = v / total;
      career.money = Math.round((career.money + v) * 100) / 100;
      life.invest.cost = Math.round(life.invest.cost * (1 - share) * 100) / 100;
      life.invest.units *= 1 - share;
      if (life.invest.units < 1e-6) life.invest = undefined;
      return { ok: true, text: `Reksa dana senilai ${fmt(v)} dicairkan.` };
    }
    case 'biz': {
      if (life.biz && !life.biz.closed) return no('Kamu sudah punya bisnis. Tutup dulu yang lama.');
      const cost = bizCost(op.kind, econ);
      if (career.money < cost) return no(`Modalmu belum cukup (${fmt(cost)}).`);
      career.money = Math.round((career.money - cost) * 100) / 100;
      life.biz = { kind: op.kind, name: op.name, invested: cost, value: Math.round(cost * 0.9), since: career.currentDate };
      if (op.kind === 'akademi') {
        addFans(career, career.rel.clubId, 5);
        addMedia(career, 4);
      }
      addMoment(career, { key: `biz:${career.currentDate}`, date: career.currentDate, kind: 'family', title: `Membuka bisnis: ${op.name}`, text: `${BIZ[op.kind].label}, modal ${fmt(cost)}` });
      addNews(career, { kind: 'gossip', source: paper(rng), title: `${op.name} resmi dibuka`, body: `Pesepak bola itu meresmikan bisnis barunya, ${op.name} (${BIZ[op.kind].label.toLowerCase()}).`, me: true, tone: 1 });
      return { ok: true, text: `${op.name} resmi dibuka dengan modal ${fmt(cost)}.` };
    }
    case 'bizClose': {
      const b = life.biz;
      if (!b || b.closed) return no('');
      career.money = Math.round((career.money + b.value * 0.95) * 100) / 100;
      b.closed = career.currentDate;
      return { ok: true, text: `${b.name} dijual seharga ${fmt(b.value * 0.95)} (modal ${fmt(b.invested)}, dividen ${fmt(b.earned ?? 0)}).` };
    }
  }
}
