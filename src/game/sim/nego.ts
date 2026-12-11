// Negosiasi kontrak beberapa ronde (v0.60). Tiap tawaran punya "ruang tawar" tersembunyi: seberapa
// jauh klub mau naik dari tawaran awal (dalam persen gaji). Gaji, peran, bonus, dan klausul
// (pelepasan, kenaikan gaji tahunan, bonus loyalitas) semuanya memakan ruang itu. Minta terlalu
// banyak dan kesabaran klub terkikis; habis, klub mundur. Agent menebak ruang tawar klub (makin
// jago makin akurat) dan gayanya mengubah seberapa jauh klub mau naik dan seberapa cepat klub kesal.

import type { Career, Negotiation, Offer, Player, SquadRole, World } from '../types';
import { Rng, clamp } from '../rng';
import { raiseBonus } from './bonus';
import { recentForm } from './match';
import { clubStrengths } from './season';
import { AGENT_STYLE, skillOf, styleOf } from './agent';
import { marketValue, roleAt } from './transfer';
import { badgeValue } from './badges';

export const MAX_ROUNDS = 3;

export type DemandKey = 'wage' | 'role' | 'bonus' | 'signOn' | 'release' | 'raise' | 'loyalty';
export interface Demand {
  /** kenaikan gaji yang diminta (0.1 = +10%) */
  wage?: number;
  role?: boolean;
  bonus?: boolean;
  signOn?: boolean;
  release?: boolean;
  raise?: boolean;
  loyalty?: boolean;
}

export const WAGE_ASKS = [0.1, 0.2, 0.35];
export const RAISE_PCT = 0.05;

const ROLE_RANK: Record<SquadRole, number> = { Inti: 3, Rotasi: 2, Pelapis: 1, 'Pemain muda': 1 };
export const nextRole = (r: SquadRole): SquadRole | null => (r === 'Rotasi' ? 'Inti' : r === 'Pelapis' || r === 'Pemain muda' ? 'Rotasi' : null);

const pct = (v: number) => `${Math.round(v * 100)}%`;
const eur = (v: number) => `€${Math.round(v).toLocaleString('id-ID')}`;

function nice(v: number): number {
  if (v < 100_000) return Math.round(v / 1000) * 1000;
  if (v < 1_000_000) return Math.round(v / 10_000) * 10_000;
  return Math.round(v / 100_000) * 100_000;
}

export const PATIENCE_LABEL = (v: number) => (v >= 75 ? 'Antusias' : v >= 50 ? 'Masih terbuka' : v >= 25 ? 'Mulai kesal' : 'Hampir mundur');

/** Seberapa besar klub menginginkanmu, 0..1 */
export function interestOf(world: World, career: Career, o: Offer, p: Player): number {
  const strength = clubStrengths(world).get(o.clubId)?.senior ?? p.ca;
  const lev = clamp((p.ca - strength + 6) / 30, -0.6, 1);
  const role = { Inti: 0.2, Rotasi: 0.08, Pelapis: 0, 'Pemain muda': 0.05 }[o.role];
  const form = clamp(((recentForm(career) ?? 6.6) - 6.6) * 0.25, -0.12, 0.12);
  // tawaran klub lain membuat klub ini lebih berani
  const rivals = Math.min(2, career.offers.filter((x) => x.id !== o.id && x.clubId !== o.clubId && x.type !== 'pinjaman').length) * 0.08;
  return clamp(0.25 + lev * 0.3 + role + form + rivals, 0, 1);
}

/** Nilai klausul pelepasan yang mau dicantumkan klub */
export function releaseValue(world: World, career: Career, o: Offer, p: Player): number {
  const mv = marketValue(p, career.currentDate, badgeValue(career));
  const base = Math.max(mv, o.fee) * (1.8 + interestOf(world, career, o, p) * 1.5);
  return Math.max(50_000, nice(base));
}

export function startNego(world: World, career: Career, o: Offer, p: Player): Negotiation {
  const rng = new Rng(`nego:${career.characterSeed}:${o.id}`);
  const a = career.agent;
  const agent = a ? AGENT_STYLE[styleOf(a)].ceil + (skillOf(a) - 10) * 0.004 : -0.03;
  const renewal = o.type === 'perpanjangan' && career.offers.some((x) => x.type !== 'perpanjangan') ? 0.06 : 0;
  const flex = clamp(0.06 + interestOf(world, career, o, p) * 0.3 + agent + renewal + rng.float(-0.04, 0.04), 0.02, 0.55);
  return { round: 0, patience: 100, flex: Math.round(flex * 1000) / 1000, base: o.wage, log: [], got: [] };
}

export interface DemandItem {
  key: DemandKey;
  label: string;
  /** biaya dalam persen gaji (memakan ruang tawar) */
  cost: number;
  /** klub tidak mungkin mengabulkan */
  impossible?: boolean;
}

/** Hal yang bisa diminta untuk tawaran ini, dengan perkiraan "harganya" bagi klub */
export function demandItems(world: World, career: Career, o: Offer, p: Player): DemandItem[] {
  const got = o.nego?.got ?? [];
  const loan = o.type === 'pinjaman';
  const out: DemandItem[] = [];
  const club = world.clubs.find((c) => c.id === o.clubId)!;
  const next = nextRole(o.role);
  if (next && !got.includes('role')) {
    const real = roleAt(world, o.clubId, p, career.currentDate);
    const gap = ROLE_RANK[next] - ROLE_RANK[real];
    out.push({ key: 'role', label: `Peran ${next}`, cost: gap <= 0 ? 0.04 : 0.14, impossible: gap >= 2 });
  }
  if (o.bonus && !got.includes('bonus')) out.push({ key: 'bonus', label: 'Bonus performa +50%', cost: 0.05 });
  if (loan) return out;
  if (o.signOn > 0 && !got.includes('signOn')) out.push({ key: 'signOn', label: 'Bonus tanda tangan ×2', cost: o.type === 'bebas' ? 0.08 : 0.06 });
  if (!got.includes('release')) {
    out.push({ key: 'release', label: `Klausul pelepasan ${eur(releaseValue(world, career, o, p))}`, cost: club.reputation >= 80 ? 0.16 : club.reputation >= 60 ? 0.11 : 0.07 });
  }
  if (!got.includes('raise')) out.push({ key: 'raise', label: `Gaji naik ${pct(RAISE_PCT)} tiap musim`, cost: Math.max(0.02, 0.016 * o.years) });
  if (!got.includes('loyalty')) out.push({ key: 'loyalty', label: `Bonus loyalitas ${eur(nice(o.wage * 10))}`, cost: 0.05 });
  return out;
}

export function negoOpen(o: Offer): boolean {
  if (o.negotiated && !o.nego) return false;
  return !o.nego?.final && (o.nego?.round ?? 0) < MAX_ROUNDS;
}

/** Perkiraan agent soal sisa ruang tawar (atau tebakanmu sendiri tanpa agent) */
export function agentHint(career: Career, o: Offer, nego: Negotiation): { text: string; est: number | null } {
  const a = career.agent;
  if (!a) return { text: 'Tanpa agent kamu menebak-nebak sendiri batas klub, dan klub lebih cepat kesal.', est: null };
  const style = styleOf(a);
  const noise = (20 - skillOf(a)) * 0.006 * (style === 'negosiator' ? 0.4 : 1);
  const rng = new Rng(`hint:${career.characterSeed}:${o.id}:${nego.round}`);
  const est = Math.max(0, Math.round((nego.flex + rng.float(-noise, noise)) * 100) / 100);
  const say =
    est < 0.02
      ? 'Mereka sudah hampir di batas. Kalau minta lagi, risikonya klub mundur.'
      : `Menurutku mereka masih bisa memberi sekitar ${pct(est)} lagi (gaji atau klausul).`;
  return { text: `${a.name}: "${say}"`, est };
}

function agentLine(career: Career, nego: Negotiation): string | null {
  const a = career.agent;
  if (!a) return null;
  const style = styleOf(a);
  if (nego.patience <= 0) return null;
  if (style === 'agresif') return nego.patience >= 40 ? 'Tekan terus. Mereka butuh kita lebih dari kita butuh mereka.' : 'Mereka mulai panas. Satu dorongan lagi, atau kita ambil saja.';
  if (style === 'setia') return nego.flex < 0.03 ? 'Ini sudah tawaran yang adil. Aku sarankan kita terima.' : 'Pelan-pelan saja, jangan sampai hubungan dengan klub rusak.';
  if (style === 'rakus') return nego.flex >= 0.03 ? 'Jangan puas dulu. Masih ada uang di meja.' : 'Ya sudah, ambil. Komisinya lumayan.';
  return nego.flex >= 0.03 ? 'Mereka masih punya sedikit ruang.' : 'Itu sudah batas mereka. Lebih dari ini, mereka bisa mundur.';
}

export interface NegoResult {
  career: Career;
  result: string;
  outcome: 'deal' | 'counter' | 'walk' | 'none';
}

/** Ajukan satu ronde permintaan */
export function negotiate(world: World, prev: Career, offerId: string, demand: Demand): NegoResult {
  const none: NegoResult = { career: prev, result: '', outcome: 'none' };
  const career: Career = structuredClone(prev);
  const o = career.offers.find((x) => x.id === offerId);
  if (!o || !negoOpen(o)) return none;
  const p = world.players.find((x) => x.id === career.playerId)!;
  const club = world.clubs.find((c) => c.id === o.clubId)!;
  const n = (o.nego ??= startNego(world, career, o, p));
  n.got ??= [];

  const avail = demandItems(world, career, o, p);
  const asked: DemandItem[] = [];
  if (demand.wage && o.type !== 'pinjaman') asked.push({ key: 'wage', label: `gaji +${pct(demand.wage)}`, cost: demand.wage });
  for (const it of avail) if (demand[it.key as Exclude<DemandKey, 'wage'>]) asked.push(it);
  if (!asked.length) return none;

  n.round++;
  n.log.push({ by: 'kamu', text: `Minta ${asked.map((x) => (x.key === 'wage' ? x.label : x.label.charAt(0).toLowerCase() + x.label.slice(1))).join(', ')}.` });

  const a = career.agent;
  const burn = a ? AGENT_STYLE[styleOf(a)].burn * (1 - (skillOf(a) - 10) * 0.01) : 1.15;
  const possible = asked.filter((x) => !x.impossible);
  const blocked = asked.filter((x) => x.impossible);
  const total = possible.reduce((s, x) => s + x.cost, 0);
  const granted: DemandItem[] = [];
  let wageGot = 0;

  if (total <= n.flex + 1e-9 && !blocked.length) {
    granted.push(...possible);
    wageGot = demand.wage ?? 0;
    n.flex = Math.round((n.flex - total) * 1000) / 1000;
    n.patience = Math.round(n.patience - 6 * burn);
  } else {
    const over = Math.max(0, total - n.flex) + blocked.length * 0.08;
    n.patience = Math.round(n.patience - (18 + over * 170) * burn);
    if (n.patience <= 0) {
      n.patience = 0;
      career.offers = career.offers.filter((x) => x.id !== offerId);
      const text = `${club.name} kesal dengan tuntutanmu dan menarik tawarannya.`;
      return { career, result: text, outcome: 'walk' };
    }
    // tawaran balik: klub tidak langsung memberi semua ruangnya (makin akhir makin habis-habisan);
    // kabulkan yang paling murah dulu, lalu sisa ruang untuk gaji
    const share = n.round >= MAX_ROUNDS ? 1 : n.round === 2 ? 0.8 : 0.6;
    let room = n.flex * share;
    let used = 0;
    for (const it of possible.filter((x) => x.key !== 'wage').sort((x, y) => x.cost - y.cost)) {
      if (it.cost <= room + 1e-9) {
        granted.push(it);
        room -= it.cost;
        used += it.cost;
      }
    }
    if (demand.wage && room >= 0.02) {
      wageGot = Math.min(demand.wage, Math.floor(room * 100) / 100);
      used += wageGot;
    }
    n.flex = Math.max(0, Math.round((n.flex - used) * 1000) / 1000);
  }

  // terapkan yang dikabulkan
  for (const it of granted) {
    if (it.key === 'wage') continue;
    n.got.push(it.key);
    if (it.key === 'role') o.role = nextRole(o.role) ?? o.role;
    else if (it.key === 'bonus' && o.bonus) o.bonus = raiseBonus(o.bonus, 1.5);
    else if (it.key === 'signOn') o.signOn = Math.round(o.signOn * 2);
    else if (it.key === 'release') o.clauses = { ...o.clauses, release: releaseValue(world, prev, o, p) };
    else if (it.key === 'raise') o.clauses = { ...o.clauses, raise: RAISE_PCT };
    else if (it.key === 'loyalty') o.clauses = { ...o.clauses, loyalty: nice(o.wage * 10) };
  }
  if (wageGot > 0) {
    o.wage = Math.round((o.wage * (1 + wageGot)) / 10) * 10;
    o.signOn = Math.round(o.signOn * (1 + wageGot));
  }

  const gotText = [
    ...(wageGot > 0 ? [`gaji naik ${pct(wageGot)} jadi ${eur(o.wage)}/mg`] : []),
    ...granted.filter((x) => x.key !== 'wage').map((x) => x.label.charAt(0).toLowerCase() + x.label.slice(1)),
  ];
  const refused = [
    ...(demand.wage && wageGot < demand.wage - 1e-9 ? [wageGot > 0 ? 'sisa kenaikan gaji' : 'kenaikan gaji'] : []),
    ...asked.filter((x) => x.key !== 'wage' && !granted.includes(x)).map((x) => x.label.charAt(0).toLowerCase() + x.label.slice(1)),
  ];
  const outcome: NegoResult['outcome'] = refused.length ? 'counter' : 'deal';
  let text: string;
  if (!refused.length) text = `${club.name} setuju: ${gotText.join(', ')}.`;
  else if (gotText.length) text = `${club.name} memberi tawaran balik: ${gotText.join(', ')}. Mereka menolak ${refused.join(', ')}.`;
  else text = `${club.name} menolak ${refused.join(', ')}.`;
  if (blocked.length) text += ` (${blocked.map((x) => x.label).join(', ')} tidak mungkin dijanjikan di skuad mereka.)`;
  if (n.round >= MAX_ROUNDS || n.flex < 0.005) {
    n.final = true;
    text += ' Ini tawaran final mereka.';
  }
  n.log.push({ by: 'klub', text });
  const line = agentLine(career, n);
  if (line && !n.final) n.log.push({ by: 'agent', text: line });
  return { career, result: text, outcome };
}
