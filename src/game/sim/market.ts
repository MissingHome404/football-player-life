// Bursa transfer dunia (v0.58): perpindahan pemain AI saat pergantian musim dicatat di
// `world.transfers`, jadi berita (transfer termahal, klubmu belanja/kehilangan pemain), dan
// menjelang akhir musim media menulis rumor soal bintang yang terlalu bagus untuk klubnya.

import type { Career, Player, World, WorldTransfer } from '../types';
import { Rng } from '../rng';
import { ageOn } from '../gen/player';
import { fullName } from '../gen/names';
import { COUNTRY_BY_ID } from '../data/countries';
import { clubStrengths, lastPlayedRound, squadOf } from './season';
import { groupOf } from './match';
import { marketValue } from './transfer';
import { addNews, comments, hypeOf, paper } from './news';

export const TRANSFER_LOG_LIMIT = 240;

const eur = (v: number) => `€${Math.round(v).toLocaleString('id-ID')}`;
/** Biaya ringkas: €1,2 jt / €350 rb */
export function feeText(v: number): string {
  if (v >= 1_000_000) return `€${(v / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;
  if (v >= 1000) return `€${Math.round(v / 1000)} rb`;
  return eur(v);
}

/** Catat pemain AI yang pindah klub antara dua keadaan dunia (dipakai setelah pergantian musim) */
export function logMoves(before: World, after: World, date: string): World {
  const prev = new Map(before.players.map((p) => [p.id, p]));
  const moves: WorldTransfer[] = [];
  for (const q of after.players) {
    if (q.isUser || !q.contract) continue;
    const old = prev.get(q.id);
    const from = old?.contract?.clubId;
    if (!old || !from || from === q.contract.clubId || old.isYouth !== q.isYouth) continue;
    moves.push({
      date,
      playerId: q.id,
      name: fullName(q),
      age: ageOn(q.birthDate, date),
      pos: q.mainPosition,
      fromId: from,
      toId: q.contract.clubId,
      fee: marketValue(old, date),
      ca: q.ca,
    });
  }
  if (!moves.length) return after;
  moves.sort((a, b) => b.fee - a.fee);
  return { ...after, transfers: [...moves, ...(after.transfers ?? [])].slice(0, TRANSFER_LOG_LIMIT) };
}

/** Liga papan atas dunia game (reputasi tertinggi) untuk berita transfer besar */
export function topLeagues(world: World, n: number): Set<string> {
  return new Set(
    world.leagues
      .filter((l) => l.division === 1)
      .sort((a, b) => b.reputation - a.reputation)
      .slice(0, n)
      .map((l) => l.id),
  );
}

/**
 * Berita bursa transfer minggu ini: klubmu belanja / kehilangan pemain, transfer termahal,
 * dan rumor menjelang akhir musim. Dipanggil setelah newsWeek.
 */
export function marketNews(o: { world: World; career: Career; player: Player; notes: string[] }): void {
  const { world, career, player: p, notes } = o;
  if (career.retired) return;
  const rng = new Rng(`${career.characterSeed}:market:${career.week}`);
  const clubName = (id: string) => world.clubs.find((c) => c.id === id)?.name ?? id;
  const leagueOf = (id: string) => world.clubs.find((c) => c.id === id)?.leagueId;
  const myClub = p.contract && !p.isYouth ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
  const myLeague = myClub?.leagueId;
  const fresh = (world.transfers ?? []).filter((t) => t.date === career.currentDate);

  if (fresh.length) {
    // 1. klubmu
    if (myClub) {
      const ins = fresh.filter((t) => t.toId === myClub.id);
      const outs = fresh.filter((t) => t.fromId === myClub.id);
      const g = groupOf(p.mainPosition);
      for (const t of ins.slice(0, 2)) {
        const same = groupOf(t.pos) === g;
        addNews(career, {
          kind: 'transfer',
          source: `Suara ${myClub.city}`,
          title: `${myClub.name} datangkan ${t.name} dari ${clubName(t.fromId)}`,
          body: `${myClub.name} resmi merekrut ${t.name} (${t.pos}, ${t.age} tahun) dengan biaya sekitar ${feeText(t.fee)}.${same ? ` Ia bermain di posisi yang sama denganmu: persaingan di skuad makin ketat.` : ''}`,
          fans: comments(rng, 2, [['signing', 1, myClub], ['signing', 0, myClub]], {}, hypeOf(career, p) / 2),
        });
        if (same) notes.push(`⚠️ ${myClub.name} membeli ${t.name} (${t.pos}): saingan baru di posisimu.`);
      }
      if (ins.length > 2) notes.push(`${myClub.name} mendatangkan ${ins.length} pemain baru musim ini.`);
      const bigOut = outs.sort((a, b) => b.fee - a.fee)[0];
      if (bigOut) {
        addNews(career, {
          kind: 'transfer',
          source: `Suara ${myClub.city}`,
          title: `${bigOut.name} tinggalkan ${myClub.name}`,
          body: `${bigOut.name} pindah ke ${clubName(bigOut.toId)} dengan biaya sekitar ${feeText(bigOut.fee)}.${outs.length > 1 ? ` Total ${outs.length} pemain meninggalkan klub.` : ''}`,
        });
      }
    }
    // 2. transfer termahal di ligamu dan di liga-liga top
    const big = topLeagues(world, 5);
    const relevant = fresh.filter(
      (t) => t.toId !== myClub?.id && t.fromId !== myClub?.id && [leagueOf(t.fromId), leagueOf(t.toId)].some((l) => l && (l === myLeague || big.has(l))),
    );
    const top = relevant.slice(0, 5);
    if (top.length >= 2 || (top.length === 1 && top[0].fee >= 1_000_000)) {
      const first = top[0];
      const rest = top.slice(1).map((t) => `${t.name} ke ${clubName(t.toId)} (${feeText(t.fee)})`);
      addNews(career, {
        kind: 'world',
        source: paper(rng),
        title: `Bursa transfer: ${first.name} jadi yang termahal (${feeText(first.fee)})`,
        body: `${first.name} (${first.age}) pindah dari ${clubName(first.fromId)} ke ${clubName(first.toId)}.${rest.length ? ` Transfer besar lain: ${rest.join(', ')}.` : ''}`,
      });
    }
    const local = myLeague ? fresh.filter((t) => leagueOf(t.toId) === myLeague && t.toId !== myClub?.id && leagueOf(t.fromId) !== myLeague)[0] : undefined;
    if (local && !top.slice(0, 1).includes(local)) {
      const fromClub = world.clubs.find((c) => c.id === local.fromId);
      const country = fromClub ? COUNTRY_BY_ID[fromClub.countryId]?.name : undefined;
      addNews(career, {
        kind: 'transfer',
        source: paper(rng),
        title: `${clubName(local.toId)} rekrut ${local.name}`,
        body: `${clubName(local.toId)} memperkuat diri dengan ${local.name} (${local.pos}, ${local.age} tahun) dari ${clubName(local.fromId)}${country ? ` (${country})` : ''}, biaya sekitar ${feeText(local.fee)}.`,
      });
    }
  }

  // 3. rumor menjelang akhir musim ligamu (sekali per musim)
  if (!myLeague) return;
  const s = world.seasons[myLeague];
  if (!s || career.rumorSeason === s.label) return;
  const left = s.rounds.length - 1 - lastPlayedRound(s);
  if (left > 5 || left < 2) return;
  career.rumorSeason = s.label;
  const strength = clubStrengths(world);
  const leagues = new Set([myLeague, ...topLeagues(world, 3)]);
  const cands: { q: Player; own: number }[] = [];
  for (const c of world.clubs) {
    if (!leagues.has(c.leagueId)) continue;
    const own = strength.get(c.id)?.senior ?? 0;
    for (const q of squadOf(world, c.id)) if (!q.isUser && !q.isYouth && q.ca >= own + 8) cands.push({ q, own });
  }
  cands.sort((a, b) => b.q.ca - a.q.ca);
  const picks = [...cands.filter((x) => leagueOf(x.q.contract!.clubId) === myLeague).slice(0, 1), ...cands.slice(0, 2)].filter(
    (x, i, arr) => arr.findIndex((y) => y.q.id === x.q.id) === i,
  );
  for (const { q } of picks.slice(0, 2)) {
    const from = q.contract!.clubId;
    const suitors = world.clubs.filter((c) => c.id !== from && (strength.get(c.id)?.senior ?? 0) >= q.ca - 6 && (strength.get(c.id)?.senior ?? 0) <= q.ca + 8);
    if (!suitors.length) continue;
    const suitor = [...suitors].sort((a, b) => b.reputation - a.reputation)[rng.int(0, Math.min(2, suitors.length - 1))];
    const mine = from === myClub?.id;
    addNews(career, {
      kind: 'gossip',
      source: paper(rng),
      title: `Rumor: ${suitor.name} incar ${fullName(q)}`,
      body: `${fullName(q)} (${ageOn(q.birthDate, career.currentDate)} tahun) dinilai sudah terlalu bagus untuk ${clubName(from)}. ${suitor.name} disebut siap mengajukan tawaran sekitar ${feeText(marketValue(q, career.currentDate))} saat bursa transfer dibuka.`,
    });
    if (mine) notes.push(`📰 Rumor: ${suitor.name} mengincar rekan setimmu ${fullName(q)}.`);
  }
}
