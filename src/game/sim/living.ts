// Dunia yang hidup (v0.62): klub-klub AI juga punya cerita. Manajer klub papan bawah dipecat di
// tengah musim, manajer yang sukses di klub kecil dibajak klub besar, klub diambil alih pemilik kaya
// atau dilanda krisis keuangan, legenda gantung sepatu, dan media memilih wonderkid yang wajib
// ditonton. Semua tercatat di `world.history` dan jadi berita kalau dekat denganmu.

import type { Career, Club, LeagueSeason, Player, Staff, World, WorldEvent } from '../types';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { ageOn } from '../gen/player';
import { fullName, generateName } from '../gen/names';
import { COUNTRY_BY_ID } from '../data/countries';
import { clubStrengths, standings } from './season';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { topLeagues } from './market';

export const HISTORY_LIMIT = 150;

const STYLES: Staff['preferredStyle'][] = ['Possession', 'Gegenpress', 'Counter', 'Direct', 'Wing Play', 'Defensive'];
const OWNERS = ['konsorsium Timur Tengah', 'miliarder teknologi Amerika', 'grup investasi Asia', 'pengusaha tambang lokal', 'dana investasi Eropa', 'konglomerat media'];

export function logWorld(world: World, ev: WorldEvent): World {
  return { ...world, history: [ev, ...(world.history ?? [])].slice(0, HISTORY_LIMIT) };
}

const clubById = (world: World, id: string | undefined) => (id ? world.clubs.find((c) => c.id === id) : undefined);
const staffById = (world: World, id: string | undefined) => (id ? world.staff.find((s) => s.id === id) : undefined);
const mgrName = (world: World, club: Club) => {
  const s = staffById(world, club.managerId);
  return s ? fullName(s) : 'manajer lama';
};

/** Kejadian di liga yang dipilih pemain atau liga top dunia masuk catatan kabar dunia */
function logged(world: World, club: Club): boolean {
  const league = world.leagues.find((l) => l.id === club.leagueId);
  return !!league && (league.active || topLeagues(world, 5).has(league.id));
}

/** Berita ini dekat dengan pemain kita? (klubnya, liganya, bekas klubnya, atau liga top dunia) */
function near(world: World, career: Career, p: Player, club: Club): 'mine' | 'league' | 'top' | null {
  if (p.contract?.clubId === club.id) return 'mine';
  const myLeague = clubById(world, p.contract?.clubId)?.leagueId;
  if (myLeague && club.leagueId === myLeague) return 'league';
  if (career.rel.fans[club.id] !== undefined) return 'league';
  if (topLeagues(world, 5).has(club.leagueId)) return 'top';
  return null;
}

function newStaff(world: World, club: Club, rng: Rng, date: string, tag: string): Staff {
  const country = rng.chance(0.6) ? club.countryId : rng.pick(['ENG', 'ESP', 'ITA', 'POR', 'GER', 'NED', 'FRA', 'ARG', 'BRA']);
  const nat = COUNTRY_BY_ID[country] ? country : club.countryId;
  const year = Number(date.slice(0, 4));
  return {
    id: `S${world.staff.length + 1}-${tag}`,
    ...generateName(rng, nat),
    nationalityId: nat,
    birthDate: `${year - rng.int(38, 62)}-${String(rng.int(1, 12)).padStart(2, '0')}-${String(rng.int(1, 28)).padStart(2, '0')}`,
    role: 'Manager',
    clubId: club.id,
    reputation: clamp(Math.round(club.reputation * 0.8 + rng.normal(0, 8)), 1, 100),
    manManagement: rng.int(6, 18),
    workingWithYoungsters: rng.int(5, 18),
    tacticalKnowledge: rng.int(7, 18),
    preferredStyle: rng.pick(STYLES),
  };
}

/**
 * Ganti manajer sebuah klub: manajer lama menganggur. Pengganti: manajer menganggur yang cocok,
 * atau wajah baru. `incoming` = manajer tertentu (dibajak dari klub lain).
 */
export function replaceManager(
  world: World,
  club: Club,
  rng: Rng,
  date: string,
  tag: string,
  incoming?: Staff,
): { world: World; fresh: Staff; old?: Staff } {
  const old = staffById(world, club.managerId);
  let fresh = incoming;
  if (!fresh) {
    const pool = world.staff.filter((s) => s.role === 'Manager' && !s.clubId && s.id !== old?.id && Math.abs(s.reputation - club.reputation * 0.85) <= 15);
    fresh = pool.length && rng.chance(0.45) ? rng.pick(pool) : newStaff(world, club, rng, date, tag);
  }
  const hired: Staff = { ...fresh, clubId: club.id };
  const exists = world.staff.some((s) => s.id === hired.id);
  const staff = (exists ? world.staff : [...world.staff, hired]).map((s) =>
    s.id === hired.id ? hired : s.id === old?.id ? { ...s, clubId: null } : s,
  );
  const clubs = world.clubs.map((c) => (c.id === club.id ? { ...c, managerId: hired.id, playingStyle: hired.preferredStyle, managerSince: date } : c));
  return { world: { ...world, staff, clubs }, fresh: hired, old };
}

/** Manajer baru di klub kita: relasi dengan manajer mulai dari nol */
function myNewManager(career: Career, club: Club, fresh: Staff, why: string) {
  career.rel.manager = { staffId: fresh.id, value: 0, since: career.currentDate };
  career.inbox.unshift({
    id: `w${career.week}-newmgr-${fresh.id}`,
    date: career.currentDate,
    from: club.name,
    title: 'Manajer baru',
    body: `${why} ${fullName(fresh)} sekarang manajer ${club.name}. Semua pemain mulai dari nol di mata manajer baru, termasuk kamu.`,
  });
}

/** Mingguan: manajer klub papan bawah (selain klubmu) bisa dipecat di tengah musim */
export function livingWeek(o: { world: World; career: Career; player: Player; notes: string[] }): World {
  const { career, player: p } = o;
  let world = o.world;
  if (career.retired) return world;
  const rng = new Rng(`${world.seed}:living:${career.currentDate}`);
  const date = career.currentDate;
  let sacked = 0;
  for (const s of Object.values(world.seasons)) {
    const table = standings(s);
    const played = table[0]?.p ?? 0;
    if (played < s.rounds.length / 3 || played >= s.rounds.length - 1) continue;
    for (let i = table.length - 3; i < table.length; i++) {
      const club = clubById(world, table[i]?.clubId);
      if (!club || club.id === p.contract?.clubId) continue;
      if (club.managerSince && club.managerSince > addDays(date, -140)) continue;
      const bottom = table.length - i;
      if (sacked >= 2 || !rng.chance(bottom === 1 ? 0.045 : 0.025)) continue;
      sacked++;
      const r = replaceManager(world, club, rng, date, `${career.week}-${club.id}`);
      world = r.world;
      const text = `${club.name} memecat ${r.old ? fullName(r.old) : 'manajernya'} (posisi ${i + 1}). ${fullName(r.fresh)} jadi manajer baru.`;
      // liga ringan (tidak dipilih) tetap hidup, tapi hanya liga pilihan & liga top yang dicatat
      if (logged(world, club)) world = logWorld(world, { date, kind: 'sack', text, clubId: club.id });
      if (near(world, career, p, club)) {
        addNews(career, { kind: 'league', source: paper(rng), title: `${club.name} pecat manajer`, body: text });
      }
    }
  }
  return world;
}

/** Peringkat kekuatan skuad (1 = terkuat) di sebuah liga */
function strengthRank(world: World, s: LeagueSeason): Map<string, number> {
  const st = clubStrengths(world);
  return new Map([...s.clubs].sort((a, b) => (st.get(b)?.senior ?? 0) - (st.get(a)?.senior ?? 0)).map((id, i) => [id, i + 1]));
}

/**
 * Pergantian musim: legenda pensiun, manajer sukses dibajak klub besar, klub diambil alih atau
 * krisis keuangan, wonderkid yang wajib ditonton. `before` = dunia sebelum rollover (klasemen akhir).
 */
export function seasonTurnover(o: {
  before: World;
  after: World;
  finished: string[];
  career: Career;
  player: Player;
  notes: string[];
}): World {
  const { before, career, player: p, notes } = o;
  let world = o.after;
  const date = career.currentDate;
  const rng = new Rng(`${world.seed}:turnover:${date}`);
  const myClub = clubById(world, p.contract?.clubId);

  // 1. pensiun: pemain AI berumur yang hilang dari dunia setelah pergantian musim
  const alive = new Set(world.players.map((q) => q.id));
  const retired = before.players
    .filter((q) => !q.isUser && q.contract && !alive.has(q.id) && ageOn(q.birthDate, date) >= 31 && o.finished.includes(clubById(before, q.contract.clubId)?.leagueId ?? ''))
    .map((q) => ({ q, club: clubById(before, q.contract!.clubId)! }));
  const legends = retired.filter(({ q }) => q.ca >= 150 || q.reputation.world >= 45).sort((a, b) => b.q.ca - a.q.ca);
  for (const { q, club } of legends.filter(({ club }) => logged(world, club)).slice(0, 6)) {
    world = logWorld(world, { date, kind: 'retire', text: `${fullName(q)} (${ageOn(q.birthDate, date)}) gantung sepatu di ${club.name}.`, clubId: club.id });
  }
  const mates = retired.filter(({ club }) => !!myClub && club.id === myClub.id);
  const famous = legends.filter(({ q, club }) => logged(world, club) && !mates.some((m) => m.q.id === q.id));
  for (const { q, club } of [...famous.slice(0, 2), ...mates.slice(0, 2)]) {
    const mate = club.id === myClub?.id;
    const nick = q.lastName || q.firstName;
    addNews(career, {
      kind: 'world',
      source: paper(rng),
      title: mate ? `Rekan setimmu ${fullName(q)} gantung sepatu` : `Legenda ${fullName(q)} gantung sepatu`,
      body: `${fullName(q)} (${ageOn(q.birthDate, date)} tahun) mengakhiri kariernya di ${club.name}.${mate ? ' Ruang ganti memberinya perpisahan haru, dan kamu ikut memberi pelukan terakhir di lapangan.' : ' Banyak yang menyebutnya salah satu pemain terbaik generasinya.'}`,
      fans: comments(rng, 3, [['milestone', 1, club]], { nick }, hypeOf(career, p)),
    });
    if (mate) notes.push(`👋 Rekan setimmu ${fullName(q)} pensiun.`);
  }

  // 2. manajer sukses di klub kecil dibajak klub besar yang musimnya mengecewakan
  for (const leagueId of o.finished) {
    const s = before.seasons[leagueId];
    const lg = world.leagues.find((l) => l.id === leagueId);
    if (!s || !lg || !(lg.active || topLeagues(world, 5).has(lg.id))) continue;
    const table = standings(s);
    const rank = strengthRank(before, s);
    const over = table.findIndex((r, i) => i < 4 && (rank.get(r.clubId) ?? 0) - (i + 1) >= 5);
    const under = table.filter((r, i) => (i + 1) - (rank.get(r.clubId) ?? 99) >= 4 && (rank.get(r.clubId) ?? 99) <= 5);
    if (over < 0 || !under.length || !rng.chance(0.4)) continue;
    const small = clubById(world, table[over].clubId)!;
    const big = clubById(world, rng.pick(under).clubId)!;
    const star = staffById(world, small.managerId);
    if (!star || big.id === small.id) continue;
    if (big.id === p.contract?.clubId && career.rel.manager && career.rel.manager.value >= 50 && rng.chance(0.5)) continue;
    const oldBig = mgrName(world, big);
    const r = replaceManager(world, big, rng, date, `${date}-${big.id}`, { ...star, reputation: clamp(star.reputation + 10, 1, 100) });
    world = r.world;
    const back = replaceManager(world, clubById(world, small.id)!, rng, date, `${date}-${small.id}`);
    world = back.world;
    const text = `${big.name} membajak ${fullName(star)} dari ${small.name} setelah membawa klub kecil itu finis ke-${over + 1}. ${oldBig} tersingkir. ${small.name} menunjuk ${fullName(back.fresh)}.`;
    world = logWorld(world, { date, kind: 'poach', text, clubId: big.id });
    const n = near(world, career, p, big) ?? near(world, career, p, small);
    if (n) addNews(career, { kind: 'league', source: paper(rng), title: `${fullName(star)} resmi melatih ${big.name}`, body: text });
    if (big.id === p.contract?.clubId) myNewManager(career, big, r.fresh, `Musim mengecewakan membuat ${oldBig} kehilangan pekerjaannya.`);
    if (small.id === p.contract?.clubId) myNewManager(career, small, back.fresh, `${fullName(star)} pergi ke ${big.name}.`);
  }

  // 3. klub diambil alih pemilik kaya
  const pool = world.clubs.filter((c) => o.finished.includes(c.leagueId) && logged(world, c));
  if (pool.length && rng.chance(0.45)) {
    const sorted = [...pool].sort((a, b) => a.reputation - b.reputation);
    const club = rng.pick(sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.6))));
    const owner = rng.pick(OWNERS);
    world = {
      ...world,
      clubs: world.clubs.map((c) =>
        c.id === club.id
          ? {
              ...c,
              reputation: clamp(c.reputation + rng.int(4, 8), 1, 100),
              facilities: { ...c.facilities, training: Math.min(5, c.facilities.training + 1) },
              finances: { balance: c.finances.balance + c.finances.wageBudget * 60, wageBudget: Math.round(c.finances.wageBudget * 1.5) },
            }
          : c,
      ),
    };
    let text = `${club.name} diambil alih ${owner}. Pemilik baru menjanjikan fasilitas latihan baru dan belanja besar.`;
    if (rng.chance(0.35) && club.id !== p.contract?.clubId) {
      const r = replaceManager(world, clubById(world, club.id)!, rng, date, `${date}-own-${club.id}`);
      world = r.world;
      text += ` ${r.old ? fullName(r.old) : 'Manajer lama'} langsung diganti ${fullName(r.fresh)}.`;
    }
    world = logWorld(world, { date, kind: 'takeover', text, clubId: club.id });
    const n = near(world, career, p, club);
    if (n) addNews(career, { kind: 'world', source: paper(rng), title: `${club.name} punya pemilik baru`, body: text });
    if (club.id === p.contract?.clubId) {
      career.inbox.unshift({
        id: `takeover-${date}`,
        date,
        from: club.name,
        title: 'Klubmu punya pemilik baru',
        body: `${club.name} resmi diambil alih ${owner}. Fasilitas latihan akan ditingkatkan dan klub siap belanja pemain bintang. Persaingan di skuad bisa makin ketat, tapi klub ini sedang naik kelas.`,
      });
      notes.push(`💰 ${club.name} diambil alih pemilik baru!`);
    }
  }

  // 4. krisis keuangan
  if (pool.length && rng.chance(0.25)) {
    const club = rng.pick(pool);
    world = {
      ...world,
      clubs: world.clubs.map((c) =>
        c.id === club.id ? { ...c, reputation: clamp(c.reputation - rng.int(2, 5), 1, 100), finances: { ...c.finances, wageBudget: Math.round(c.finances.wageBudget * 0.75) } } : c,
      ),
    };
    const text = `${club.name} dilanda krisis keuangan: utang menumpuk dan anggaran gaji dipangkas.`;
    world = logWorld(world, { date, kind: 'crisis', text, clubId: club.id });
    if (near(world, career, p, club)) addNews(career, { kind: 'world', source: paper(rng), title: `Krisis di ${club.name}`, body: text });
    if (club.id === p.contract?.clubId) {
      career.stress = clamp(career.stress + 5, 0, 100);
      career.inbox.unshift({
        id: `crisis-${date}`,
        date,
        from: club.name,
        title: 'Klubmu krisis keuangan',
        body: `${club.name} sedang kesulitan uang. Gajimu tetap dibayar sesuai kontrak, tapi suasana klub tegang dan klub mungkin melepas pemain. Kalau mau pindah, ini saat yang masuk akal untuk minta dijual.`,
      });
    }
  }

  // 5. wonderkid di ligamu
  const myLeague = myClub?.leagueId;
  if (myLeague && o.finished.includes(myLeague)) {
    const kids = world.players
      .filter((q) => clubById(world, q.contract?.clubId)?.leagueId === myLeague && ageOn(q.birthDate, date) <= 19)
      .sort((a, b) => b.pa - a.pa)
      .slice(0, 3);
    if (kids.length) {
      const me = kids.some((q) => q.isUser);
      const list = kids.map((q) => `${fullName(q)} (${clubById(world, q.contract?.clubId)?.name ?? '-'}, ${ageOn(q.birthDate, date)})`).join(', ');
      addNews(career, {
        kind: 'league',
        source: paper(rng),
        me,
        tone: me ? 1 : 0,
        title: me ? `Kamu masuk daftar wonderkid musim depan!` : 'Wonderkid yang wajib ditonton musim depan',
        body: `Media memilih pemain muda paling menjanjikan di liga: ${list}.`,
        ...(me ? { fans: comments(rng, 3, [['milestone', 1, myClub]], { nick: nickOf(p) }, hypeOf(career, p)) } : {}),
      });
      if (me) notes.push('🌟 Media memasukkanmu ke daftar wonderkid!');
    }
  }
  return world;
}
