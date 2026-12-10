// Rival seumur hidup (v0.58): saat kamu masuk tim senior, media mulai membandingkanmu dengan satu
// pemain seangkatan di posisi yang sama (sering dari negaramu atau ligamu). Duel antarklub dicatat,
// perpindahan klubnya jadi berita, dan tiap akhir musim kalian dibandingkan: siapa yang lebih bersinar.

import type { Career, LeagueSeason, MatchRecord, Nemesis, NemesisLine, Player, World } from '../types';
import { Rng, clamp } from '../rng';
import { ageOn } from '../gen/player';
import { fullName, shortName } from '../gen/names';
import { COUNTRY_BY_ID } from '../data/countries';
import { groupOf } from './match';
import { squadOf } from './season';
import { addFans } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';

const CLUB_COMPS = new Set(['Liga', 'Piala', 'Kontinental']);
const GOAL_W = { GK: 0, DEF: 0.25, MID: 0.5, ATT: 0.8 } as const;
const ASSIST_W = { GK: 0, DEF: 0.3, MID: 0.5, ATT: 0.5 } as const;

/** Pilih rival seumur hidup: seangkatan (selisih umur maks. 1), posisi sama, bakat setara, beda klub */
export function pickNemesis(world: World, career: Career, p: Player): Player | null {
  if (!p.contract || p.isYouth) return null;
  const date = career.currentDate;
  const age = ageOn(p.birthDate, date);
  if (age > 25) return null;
  const g = groupOf(p.mainPosition);
  const myLeague = world.clubs.find((c) => c.id === p.contract!.clubId)?.leagueId;
  const leagueOf = new Map(world.clubs.map((c) => [c.id, c.leagueId]));
  const active = new Set(world.leagues.filter((l) => l.active).map((l) => l.id));
  const pool = world.players.filter(
    (q) =>
      !q.isUser &&
      q.contract &&
      q.contract.clubId !== p.contract!.clubId &&
      active.has(leagueOf.get(q.contract.clubId) ?? '') &&
      groupOf(q.mainPosition) === g &&
      Math.abs(ageOn(q.birthDate, date) - age) <= 1,
  );
  // pemain yang masih di pinggir skuad mudah dilepas klubnya: pilih yang sudah punya tempat
  const settled = (q: Player) => {
    if (q.isYouth) return q.pa >= p.pa - 10;
    const ranks = squadOf(world, q.contract!.clubId)
      .filter((x) => !x.isYouth)
      .sort((a, b) => b.ca - a.ca);
    return ranks.findIndex((x) => x.id === q.id) < 14;
  };
  let cands = pool.filter((q) => q.pa >= p.pa - 15 && settled(q));
  if (!cands.length) cands = pool.filter(settled).sort((a, b) => b.pa - a.pa).slice(0, 10);
  if (!cands.length) return null;
  const rng = new Rng(`nemesis:${career.characterSeed}`);
  return rng.weighted(
    cands.map((q) => {
      let w = 1 + Math.max(0, q.pa - p.pa + 15) / 30;
      if (q.nationalityId === p.nationalityId) w *= 4;
      if (leagueOf.get(q.contract!.clubId) === myLeague) w *= 2;
      if (q.isYouth) w *= 0.3;
      return [q, w] as const;
    }),
  );
}

/** Statistik liga musim ini untuk si rival (dari ledger liganya) */
export function nemesisLine(world: World, q: Player, seasons: Record<string, LeagueSeason> = world.seasons): NemesisLine {
  const club = q.contract ? world.clubs.find((c) => c.id === q.contract!.clubId) : undefined;
  // ledger yang masih berisi musim lalu (musim baru belum mulai) tidak dihitung
  const led = club ? world.ledger?.[club.leagueId] : undefined;
  const row = led && led.season === seasons[club!.leagueId]?.label ? led.rows[q.id] : undefined;
  const apps = row?.[0] ?? 0;
  return { apps, goals: row?.[1] ?? 0, assists: row?.[2] ?? 0, rating: apps ? Math.round((row![3] / apps) * 100) / 100 : 0, team: club?.name ?? '-' };
}

/** Statistik liga pemain kita untuk satu musim */
export function myLine(career: Career, season: string): NemesisLine {
  const rows = career.stats.filter((x) => x.season === season && x.comp === 'Liga');
  const apps = rows.reduce((a, x) => a + x.apps, 0);
  const sum = rows.reduce((a, x) => a + x.ratingSum, 0);
  return {
    apps,
    goals: rows.reduce((a, x) => a + x.goals, 0),
    assists: rows.reduce((a, x) => a + x.assists, 0),
    rating: apps ? Math.round((sum / apps) * 100) / 100 : 0,
    team: rows[rows.length - 1]?.team ?? career.teamLabel,
  };
}

function score(l: NemesisLine, g: keyof typeof GOAL_W): number {
  if (!l.apps) return 0;
  return l.rating * 10 + l.goals * GOAL_W[g] + l.assists * ASSIST_W[g] + Math.min(l.apps, 30) * 0.15;
}

const lineText = (l: NemesisLine) => `${l.apps} laga, ${l.goals} gol, ${l.assists} assist, rating ${l.rating ? l.rating.toFixed(2) : '-'}`;

export function nemesisWeek(o: {
  world: World;
  career: Career;
  player: Player;
  games: MatchRecord[];
  seasons: Record<string, LeagueSeason>;
  finished: string[];
  notes: string[];
}): void {
  const { world, career, player: p, notes } = o;
  if (career.retired) return;
  const rng = new Rng(`${career.characterSeed}:nemesis:${career.week}`);
  const nick = nickOf(p);
  const hype = hypeOf(career, p);
  const myClub = p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
  const clubName = (id?: string) => (id ? (world.clubs.find((c) => c.id === id)?.name ?? '-') : 'tanpa klub');

  // 1. rival baru
  if (!career.nemesis) {
    const q = pickNemesis(world, career, p);
    if (!q) return;
    const n: Nemesis = { playerId: q.id, name: fullName(q), since: career.currentDate, clubId: q.contract?.clubId, h2h: [0, 0, 0], goals: [0, 0], seasons: [0, 0] };
    career.nemesis = n;
    const same = q.nationalityId === p.nationalityId;
    const country = COUNTRY_BY_ID[q.nationalityId]?.name ?? '';
    addNews(career, {
      kind: 'milestone',
      source: paper(rng),
      title: `${nick} vs ${q.lastName || q.firstName}: rivalitas generasi baru?`,
      body: `Media mulai membandingkan ${fullName(p)} dengan ${n.name} (${clubName(q.contract?.clubId)}), ${same ? 'sesama pemain' : `pemain ${country}`} seangkatan di posisi yang sama. Siapa yang kariernya akan lebih besar?`,
      me: true,
      fans: comments(rng, 3, [['nemesis', 1, myClub], ['nemesis', 1, myClub], ['nemesis', 0, myClub]], { nick, rival: q.lastName || q.firstName }, hype),
    });
    career.inbox.unshift({
      id: `nemesis-${q.id}`,
      date: career.currentDate,
      from: 'Media',
      title: `Rival seumur hidupmu: ${n.name}`,
      body: `Wartawan dan fans terus membandingkanmu dengan ${n.name}, ${ageOn(q.birthDate, career.currentDate)} tahun, ${q.mainPosition} di ${clubName(q.contract?.clubId)}. Duel kalian, perpindahan klubnya, dan musim kalian akan selalu dibandingkan. Lihat perbandingannya di halaman Hubungan.`,
    });
    notes.push(`⚔️ Rival seumur hidupmu: ${n.name} (${clubName(q.contract?.clubId)}).`);
    return;
  }
  const n = career.nemesis;
  if (n.ended) return;
  const q = world.players.find((x) => x.id === n.playerId);
  if (!q) {
    const age = ageOn(p.birthDate, career.currentDate);
    const record = `Duel antarklub: ${n.h2h[0]} kali ${nick} menang, ${n.h2h[1]} imbang, ${n.h2h[2]} kali ${n.name} menang. Perbandingan musim: ${n.seasons[0]}-${n.seasons[1]}.`;
    if (age < 30) {
      // dilepas klubnya dan hilang dari sepak bola profesional: media mencari rival baru
      addNews(career, {
        kind: 'gossip',
        source: paper(rng),
        title: `Ke mana ${n.name}? Rival ${nick} hilang dari peta sepak bola`,
        body: `${n.name} dilepas klubnya dan tidak mendapat klub baru. Rivalitas yang dulu ramai dibicarakan berakhir begitu saja. ${record}`,
        me: true,
      });
      notes.push(`⚔️ Rivalmu ${n.name} hilang dari sepak bola profesional.`);
      career.nemesis = undefined;
      return;
    }
    n.ended = career.currentDate;
    addNews(career, {
      kind: 'milestone',
      source: paper(rng),
      title: `${n.name}, rival abadi ${nick}, gantung sepatu`,
      body: `Perjalanan rivalitas berakhir. ${record}`,
      me: true,
    });
    notes.push(`⚔️ Rivalmu ${n.name} pensiun.`);
    return;
  }
  if (!q.contract) return;
  const rivalNick = q.lastName || q.firstName;

  // 2. rival pindah klub
  const cur = q.contract.clubId;
  if (n.clubId && cur !== n.clubId) {
    const teammate = cur === p.contract?.clubId;
    addNews(career, {
      kind: 'transfer',
      source: paper(rng),
      title: teammate ? `Kejutan! ${n.name} jadi rekan setim ${nick}` : `Rival ${nick}, ${n.name}, pindah ke ${clubName(cur)}`,
      body: `${n.name} meninggalkan ${clubName(n.clubId)} dan bergabung dengan ${clubName(cur)}.${teammate ? ' Dua rival kini berbagi ruang ganti.' : ''}`,
      me: true,
      fans: comments(rng, 2, [['nemesis', 1, myClub], ['nemesis', 0, myClub]], { nick, rival: rivalNick }, hype),
    });
    notes.push(teammate ? `⚔️ Rivalmu ${n.name} sekarang rekan setimmu!` : `⚔️ Rivalmu ${n.name} pindah ke ${clubName(cur)}.`);
    n.clubId = cur;
  }

  // 3. duel antarklub minggu ini
  for (const g of o.games) {
    if (!CLUB_COMPS.has(g.comp) || g.opponentId !== n.clubId || g.minutes <= 0) continue;
    const his = (g.scorers ?? []).filter((x) => x[1] === 1 && x[2] === shortName(q)).length;
    const res = g.score[0] > g.score[1] ? 0 : g.score[0] === g.score[1] ? 1 : 2;
    n.h2h[res]++;
    n.goals[0] += g.goals;
    n.goals[1] += his;
    const title =
      res === 0
        ? `${nick} menangi duel lawan ${rivalNick}`
        : res === 2
          ? `${rivalNick} menangi duel lawan ${nick}`
          : `Duel ${nick} vs ${rivalNick} berakhir imbang`;
    addNews(career, {
      kind: 'match',
      source: paper(rng),
      title,
      body: `${g.team} ${g.score[0]}-${g.score[1]} ${g.opponent}. ${nick} ${g.goals ? `mencetak ${g.goals} gol` : 'tanpa gol'}${his ? `, ${rivalNick} mencetak ${his}` : ''}. Rekor duel: ${n.h2h[0]} menang, ${n.h2h[1]} imbang, ${n.h2h[2]} kalah.`,
      me: true,
      tone: res === 0 ? 1 : res === 2 ? -1 : 0,
      fans: comments(rng, 3, res === 0 ? [['nemesisWin', 1, myClub], ['nemesisWin', 1, myClub], ['rivalGloat', -1, undefined, true]] : res === 2 ? [['nemesisLoss', -1, myClub], ['nemesisLoss', -1, myClub], ['ok', 0, myClub]] : [['nemesis', 0, myClub], ['draw', 0, myClub]], { nick, rival: rivalNick }, hype),
    });
    if (res === 0) {
      addFans(career, myClub?.id, 2);
      career.stress = clamp(career.stress - 1, 0, 100);
    } else if (res === 2 && p.personality.Ambition >= 14) career.stress = clamp(career.stress + 1, 0, 100);
  }

  // 4. perbandingan akhir musim (saat liga tempatmu bermain selesai)
  const leagueId = myClub?.leagueId;
  if (!leagueId || !o.finished.includes(leagueId)) return;
  const label = o.seasons[leagueId]?.label;
  if (!label || n.lastSeason === label) return;
  n.lastSeason = label;
  const me = myLine(career, label);
  const him = nemesisLine(world, q, o.seasons);
  if (me.apps < 5 && him.apps < 5) return;
  const g = groupOf(p.mainPosition);
  const winner: 0 | 1 = score(me, g) >= score(him, g) ? 0 : 1;
  n.seasons[winner]++;
  n.last = { season: label, me, him, winner };
  addNews(career, {
    kind: 'milestone',
    source: paper(rng),
    title: winner === 0 ? `Musim ${label}: ${nick} ungguli rivalnya ${rivalNick}` : `Musim ${label}: ${rivalNick} lebih bersinar dari ${nick}`,
    body: `${nick} (${me.team}): ${lineText(me)}. ${rivalNick} (${him.team}): ${lineText(him)}. Skor perbandingan musim sejauh ini ${n.seasons[0]}-${n.seasons[1]}.`,
    me: true,
    tone: winner === 0 ? 1 : -1,
    fans: comments(rng, 3, winner === 0 ? [['nemesisWin', 1, myClub], ['nemesis', 1, myClub]] : [['nemesisLoss', -1, myClub], ['nemesis', 0, myClub]], { nick, rival: rivalNick }, hype),
  });
  if (winner === 0) {
    p.reputation.home = clamp(p.reputation.home + 1, 1, 100);
    career.stress = clamp(career.stress - 2, 0, 100);
    notes.push(`⚔️ Kamu mengungguli rivalmu ${n.name} musim ini (${n.seasons[0]}-${n.seasons[1]}).`);
  } else {
    if (p.personality.Ambition >= 13) career.stress = clamp(career.stress + 2, 0, 100);
    notes.push(`⚔️ Rivalmu ${n.name} lebih bersinar musim ini (${n.seasons[0]}-${n.seasons[1]}).`);
  }
}
