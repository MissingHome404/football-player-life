// Ruang ganti (v0.57): hierarki pengaruh di skuad, kapten & wakil kapten, dan obrolan empat mata
// dengan manajer. Manajer bisa berjanji (menit bermain), dan janjinya ditagih setelah tenggat:
// ditepati, atau kamu boleh protes, minta dijual, atau curhat ke media.

import type { Career, Club, LeagueSeason, Player, SquadRole, World } from '../types';
import type { EventCtx, EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { ageOn } from '../gen/player';
import { fullName } from '../gen/names';
import { groupOf, recentForm } from './match';
import { lastPlayedRound, replacePlayer, squadOf, standings } from './season';
import { addFans, addManager, addMedia } from './relations';
import { addNews, nickOf, paper } from './news';
import { coachReport } from './individual';
import { targetMet } from './targets';

export type Tier = 'Pemimpin tim' | 'Berpengaruh' | 'Pemain senior' | 'Pemain biasa' | 'Pemain muda' | 'Pendatang baru';
export const TIER_ICON: Record<Tier, string> = {
  'Pemimpin tim': '👑',
  Berpengaruh: '⭐',
  'Pemain senior': '🔷',
  'Pemain biasa': '▫️',
  'Pemain muda': '🌱',
  'Pendatang baru': '🆕',
};

export interface Standing {
  player: Player;
  score: number;
  tier: Tier;
  armband?: 'C' | 'VC';
}

const DAY = 86400000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const available = (m: { status: string }) => m.status !== 'Cedera' && m.status !== 'Skorsing';
const PROMOTE: Partial<Record<SquadRole, SquadRole>> = { 'Pemain muda': 'Rotasi', Pelapis: 'Rotasi', Rotasi: 'Inti' };
const GROUP_LABEL = { GK: 'kiper', DEF: 'lini belakang', MID: 'lini tengah', ATT: 'lini depan' } as const;

function clubOf(world: World, p: Player): Club | undefined {
  return p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
}

/** Minggu sejak bergabung dengan klub sekarang */
export const weeksAtClub = (career: Career) => Math.max(0, Math.floor(daysBetween(career.joined, career.currentDate) / 7));

/** Laga liga milikmu di klub ini (terbaru di depan) */
function leagueGames(career: Career, club: Club, since?: string) {
  return career.matches.filter((m) => m.comp === 'Liga' && m.team === club.name && (!since || m.date >= since));
}

/**
 * Pengaruh di ruang ganti: Leadership, usia & senioritas, reputasi, kualitas, dan profesionalisme.
 * Untuk pemain kita juga lama di klub, jumlah laga, hubungan dengan manajer, dan ban kapten saat ini.
 */
export function influence(world: World, career: Career, p: Player, avgCA: number): number {
  const age = ageOn(p.birthDate, career.currentDate);
  let s = p.mental.Leadership * 2.2;
  s += clamp((age - 18) * 1.3, 0, 16);
  s += p.reputation.home * 0.25;
  s += clamp((p.ca - avgCA) / 4, -8, 10);
  s += p.personality.Professionalism * 0.4;
  if (p.isUser) {
    const weeks = weeksAtClub(career);
    s += clamp((weeks / 52) * 4, 0, 12);
    // pendatang baru belum punya suara di ruang ganti
    if (weeks < 26) s -= (26 - weeks) * 0.5;
    const club = clubOf(world, p);
    if (club) s += Math.min(8, leagueGames(career, club).filter((m) => m.minutes > 0).length / 25);
    s += (career.rel.manager?.value ?? 0) / 20;
    const cap = career.captaincy;
    if (cap && club && cap.clubId === club.id) s += cap.captainId === p.id ? 6 : cap.viceId === p.id ? 3 : 0;
  } else {
    // lama di klub untuk pemain lain: perkiraan tetap dari usia (makin tua makin mungkin sudah lama)
    s += new Rng(`tenure:${p.id}`).float(0, 1) * clamp((age - 19) / 3, 0, 4) * 3;
  }
  return Math.round(s * 10) / 10;
}

/** Hierarki skuad senior sebuah klub, dari yang paling berpengaruh */
export function hierarchy(world: World, career: Career, clubId: string): Standing[] {
  const squad = squadOf(world, clubId).filter((q) => !q.isYouth);
  if (!squad.length) return [];
  const avg = squad.reduce((a, q) => a + q.ca, 0) / squad.length;
  const list = squad.map((q) => ({ player: q, score: influence(world, career, q, avg) })).sort((a, b) => b.score - a.score);
  const cap = career.captaincy?.clubId === clubId ? career.captaincy : undefined;
  return list.map((x, i) => {
    const age = ageOn(x.player.birthDate, career.currentDate);
    let tier: Tier = i === 0 ? 'Pemimpin tim' : i <= 3 ? 'Berpengaruh' : i <= 10 && age >= 23 ? 'Pemain senior' : 'Pemain biasa';
    if (i > 3 && age <= 20) tier = 'Pemain muda';
    if (i > 3 && x.player.isUser && weeksAtClub(career) < 16) tier = 'Pendatang baru';
    const armband = cap?.captainId === x.player.id ? 'C' : cap?.viceId === x.player.id ? 'VC' : undefined;
    return { ...x, tier, ...(armband ? { armband } : {}) } as Standing;
  });
}

/** Pilihan manajer untuk ban kapten: pengaruh + Leadership, hanya pemain yang biasa bermain */
function pickArmband(world: World, career: Career, club: Club): [string, string | undefined] | null {
  const list = hierarchy(world, career, club.id);
  if (!list.length) return null;
  const regular = new Set(
    [...list]
      .sort((a, b) => b.player.ca - a.player.ca)
      .slice(0, 16)
      .map((x) => x.player.id),
  );
  const cand = list
    .filter((x) => regular.has(x.player.id))
    .filter((x) => !x.player.isUser || x.player.contract?.role === 'Inti' || x.player.contract?.role === 'Rotasi')
    .map((x) => [x.player, x.score + x.player.mental.Leadership * 1.5] as const)
    .sort((a, b) => b[1] - a[1]);
  if (!cand.length) return null;
  return [cand[0][0].id, cand[1]?.[0].id];
}

/** Status ban kapten pemain kita di klub sekarang */
export function myArmband(career: Career, p: Player): 'C' | 'VC' | null {
  const cap = career.captaincy;
  if (!cap || !p.contract || cap.clubId !== p.contract.clubId) return null;
  return cap.captainId === p.id ? 'C' : cap.viceId === p.id ? 'VC' : null;
}

function managerFrom(world: World, club: Club) {
  const st = world.staff.find((x) => x.id === club.managerId);
  return st ? `Manajer ${fullName(st)}` : `Manajer ${club.name}`;
}

function nameOf(world: World, id: string | undefined) {
  const q = id ? world.players.find((x) => x.id === id) : undefined;
  return q ? fullName(q) : '-';
}

// ---------------------------------------------------------------------------
// Mingguan: kapten dipilih tiap musim / saat manajer baru, ban dicopot kalau jarang main,
// dan janji manajer ditagih.

export function dressingWeek(o: { world: World; career: Career; player: Player; notes: string[] }): void {
  const { world, career, player: p, notes } = o;
  if (career.retired || !p.contract || p.isYouth) return;
  const club = clubOf(world, p);
  const s = club && world.seasons[club.leagueId];
  if (!club || !s) return;
  armbandWeek(world, career, p, club, s, notes);
  promiseWeek(world, career, club, notes);
}

function armbandWeek(world: World, career: Career, p: Player, club: Club, s: LeagueSeason, notes: string[]) {
  const cap = career.captaincy;
  const squadIds = new Set(squadOf(world, club.id).map((q) => q.id));
  const prevMine = cap && cap.clubId === club.id ? (cap.captainId === p.id ? 'C' : cap.viceId === p.id ? 'VC' : null) : null;
  const stale =
    !cap ||
    cap.clubId !== club.id ||
    cap.season !== s.label ||
    cap.managerId !== club.managerId ||
    !squadIds.has(cap.captainId) ||
    (!!cap.viceId && !squadIds.has(cap.viceId));
  const rng = new Rng(`armband:${career.characterSeed}:${career.week}`);
  if (stale) {
    const pick = pickArmband(world, career, club);
    if (!pick) return;
    // kapten yang masih ada di skuad tetap dipakai saat hanya wakilnya yang pergi (musim & manajer sama)
    const keep = cap && cap.clubId === club.id && cap.season === s.label && cap.managerId === club.managerId && squadIds.has(cap.captainId);
    const captainId = keep ? cap!.captainId : pick[0];
    const viceId = keep ? (pick[0] !== captainId ? pick[0] : pick[1]) : pick[1];
    const newManager = !!cap && cap.clubId === club.id && cap.managerId !== club.managerId;
    career.captaincy = { clubId: club.id, season: s.label, managerId: club.managerId, captainId, viceId, since: career.currentDate };
    const mine = captainId === p.id ? 'C' : viceId === p.id ? 'VC' : null;
    if (mine === prevMine) return;
    if (mine === 'C') {
      addManager(career, 5);
      addFans(career, club.id, 4);
      p.reputation.home = clamp(p.reputation.home + 2, 1, 100);
      career.stress = clamp(career.stress + (p.personality.Pressure < 9 ? 3 : -1), 0, 100);
      career.inbox.unshift({
        id: `armband-${s.label}-${club.id}-${career.week}`,
        date: career.currentDate,
        from: managerFrom(world, club),
        title: `Kamu kapten ${club.name}`,
        body: `${newManager ? 'Aku baru di sini, tapi semua orang di ruang ganti mendengarkanmu.' : `Untuk musim ${s.label}, aku ingin kamu memimpin tim ini.`} Ban kapten milikmu. Wakilmu ${nameOf(world, viceId)}. Kapten jadi contoh di latihan dan suara tim di depan manajemen. Pemain lain dan fans akan melihatmu dengan cara berbeda.`,
      });
      notes.push(`©️ Kamu ditunjuk sebagai kapten ${club.name}!`);
      addNews(career, {
        kind: 'milestone',
        source: paper(rng),
        title: `${nickOf(p)} resmi jadi kapten ${club.name}`,
        body: `${fullName(p)} akan memakai ban kapten ${club.name}${newManager ? ' di era manajer baru' : ` musim ${s.label}`}. ${nameOf(world, viceId)} ditunjuk sebagai wakilnya.`,
        me: true,
        tone: 1,
      });
    } else if (mine === 'VC') {
      addManager(career, 2);
      career.inbox.unshift({
        id: `armband-${s.label}-${club.id}-${career.week}`,
        date: career.currentDate,
        from: managerFrom(world, club),
        title: 'Kamu wakil kapten',
        body: `${nameOf(world, captainId)} memakai ban kapten musim ini, dan kamu wakilnya. Saat dia tidak bermain, ban kapten milikmu.`,
      });
      notes.push(`Kamu ditunjuk sebagai wakil kapten ${club.name}.`);
    } else if (prevMine) {
      // kehilangan ban kapten karena musim baru / manajer baru
      career.stress = clamp(career.stress + 3, 0, 100);
      career.inbox.unshift({
        id: `armband-lost-${s.label}-${club.id}-${career.week}`,
        date: career.currentDate,
        from: managerFrom(world, club),
        title: 'Ban kapten berpindah',
        body: `${newManager ? 'Manajer baru membuat keputusannya sendiri.' : `Untuk musim ${s.label}, ada perubahan.`} Kapten tim sekarang ${nameOf(world, captainId)}, wakilnya ${nameOf(world, viceId)}. Kamu tetap bagian penting dari tim.`,
      });
      notes.push('Kamu tidak lagi memakai ban kapten.');
    }
    return;
  }
  // kapten yang jarang jadi starter kehilangan ban kaptennya
  if (prevMine === 'C' && cap) {
    const games = leagueGames(career, club, cap.since).filter(available);
    const last = games.slice(0, 8);
    if (last.length >= 8 && last.filter((m) => m.status !== 'Inti').length >= 6) {
      const pick = pickArmband(world, { ...career, captaincy: undefined }, club);
      const viceId = pick ? (pick[0] !== cap.viceId && pick[0] !== p.id ? pick[0] : pick[1] !== p.id ? pick[1] : undefined) : undefined;
      career.captaincy = { ...cap, captainId: cap.viceId ?? pick?.[0] ?? cap.captainId, viceId, since: career.currentDate };
      if (career.captaincy.captainId === p.id) return;
      addManager(career, -3);
      career.stress = clamp(career.stress + 5, 0, 100);
      career.inbox.unshift({
        id: `armband-stripped-${career.week}`,
        date: career.currentDate,
        from: managerFrom(world, club),
        title: 'Ban kapten dicopot',
        body: `Kapten harus ada di lapangan. Kamu jarang jadi starter belakangan ini, jadi ban kapten kuberikan ke ${nameOf(world, career.captaincy.captainId)}. Rebut lagi tempatmu.`,
      });
      notes.push('Ban kaptenmu dicopot karena jarang jadi starter.');
      addNews(career, {
        kind: 'gossip',
        source: paper(rng),
        title: `${nickOf(p)} kehilangan ban kapten ${club.name}`,
        body: `Jarang jadi starter, ${fullName(p)} tidak lagi memimpin ${club.name}. Ban kapten kini dipakai ${nameOf(world, career.captaincy.captainId)}.`,
        me: true,
        tone: -1,
      });
    }
  }
}

function promiseWeek(world: World, career: Career, club: Club, notes: string[]) {
  const pr = career.mgrPromise;
  if (!pr || career.currentDate < pr.until) return;
  career.mgrPromise = undefined;
  if (pr.clubId !== club.id) return;
  const games = leagueGames(career, club, pr.date).filter((m) => m.date < pr.until || m.date === pr.until);
  const avail = games.filter(available);
  if (avail.length < 3) {
    notes.push('Janji manajer soal menit bermain gugur: kamu jarang tersedia (cedera/skorsing/sedikit laga).');
    return;
  }
  const got = pr.kind === 'starts' ? avail.filter((m) => m.status === 'Inti').length : avail.filter((m) => m.minutes > 0).length;
  const need = Math.ceil(avail.length * 0.5);
  if (got >= need) {
    addManager(career, 3);
    career.stress = clamp(career.stress - 3, 0, 100);
    career.inbox.unshift({
      id: `mgr-promise-kept-${career.week}`,
      date: career.currentDate,
      from: managerFrom(world, club),
      title: 'Janji ditepati',
      body: `Aku sudah memberimu kesempatan: ${got} dari ${avail.length} laga liga ${pr.kind === 'starts' ? 'sebagai starter' : 'dimainkan'}. Sekarang tergantung kamu untuk mempertahankannya.`,
    });
    notes.push(`🤝 Manajer menepati janjinya (${got}/${avail.length} laga).`);
    return;
  }
  career.inbox.unshift({
    id: `w${career.week}-mgr_promise_broken`,
    date: career.currentDate,
    from: 'Dirimu sendiri',
    title: 'Manajer tidak menepati janjinya',
    body: `${pr.label}, katanya. Kenyataannya kamu hanya ${pr.kind === 'starts' ? 'jadi starter' : 'dimainkan'} di ${got} dari ${avail.length} laga liga sejak itu. Apa yang mau kamu lakukan?`,
    eventId: 'mgr_promise_broken',
    data: { got, total: avail.length },
    choices: [
      { label: 'Tagih janjinya', hint: 'Bisa diberi kesempatan lagi, bisa bikin tegang' },
      { label: 'Minta dijual', hint: 'Masuk daftar jual, manajer & fans kecewa' },
      { label: 'Curhat ke media', hint: 'Fans bersimpati, manajer marah besar' },
      { label: 'Telan kekecewaan', hint: 'Stres naik' },
    ],
  });
  career.cooldowns.mgr_promise_broken = career.week;
  notes.push('💢 Manajer tidak menepati janjinya soal menit bermain.');
}

// ---------------------------------------------------------------------------
// Obrolan empat mata dengan manajer

export type TalkTopic = 'menit' | 'status' | 'kapten' | 'saran' | 'dukung' | 'pinjam' | 'jual';

export interface TalkOption {
  id: TalkTopic;
  label: string;
  hint: string;
  ok: boolean;
  why?: string;
}

const COOLDOWN: Record<TalkTopic, number> = { menit: 8, status: 12, kapten: 20, saran: 4, dukung: 10, pinjam: 8, jual: 8 };
const LABEL: Record<TalkTopic, [string, string]> = {
  menit: ['Minta menit bermain lebih banyak', 'Kalau manajer setuju, kamu lebih sering dipilih selama 6 minggu. Janjinya ditagih sesudahnya.'],
  status: ['Minta status skuad lebih tinggi', 'Butuh performa bagus di liga musim ini (minimal 5 laga).'],
  kapten: ['Minta ban kapten', 'Hanya masuk akal kalau kamu salah satu pemain paling berpengaruh.'],
  saran: ['Tanya pendapat manajer tentang dirimu', 'Posisimu di urutan pilihan, kekuatan, dan apa yang perlu diperbaiki.'],
  dukung: ['Pasang badan untuk manajer', 'Saat manajer sedang ditekan hasil buruk. Hubungan naik.'],
  pinjam: ['Minta dipinjamkan', 'Cari menit bermain di klub lain saat bursa transfer buka.'],
  jual: ['Minta dijual', 'Masuk daftar jual. Manajer dan fans tidak akan senang.'],
};

/** Klub sedang terpuruk: posisi sepertiga bawah atau maksimal 1 menang & 3 kalah dari 5 laga terakhir */
export function underPressure(world: World, club: Club): boolean {
  const s = world.seasons[club.leagueId];
  if (!s || lastPlayedRound(s) + 1 < 5) return false;
  const pos = standings(s).findIndex((x) => x.clubId === club.id) + 1;
  const last = clubForm(s, club.id, 5);
  return pos > s.clubs.length * 0.66 || (last.filter((x) => x === 'W').length <= 1 && last.filter((x) => x === 'L').length >= 3);
}

function clubForm(s: LeagueSeason, clubId: string, n: number): ('W' | 'D' | 'L')[] {
  const ci = s.clubs.indexOf(clubId);
  const out: ('W' | 'D' | 'L')[] = [];
  for (let r = s.rounds.length - 1; r >= 0 && out.length < n; r--) {
    const i = s.rounds[r].findIndex(([h, a]) => h === ci || a === ci);
    const res = i >= 0 ? s.results[r][i] : null;
    if (!res) continue;
    const home = s.rounds[r][i][0] === ci;
    const [us, them] = home ? res : [res[1], res[0]];
    out.push(us > them ? 'W' : us < them ? 'L' : 'D');
  }
  return out;
}

const ready = (career: Career, t: TalkTopic) => {
  const last = career.cooldowns[`talk_${t}`];
  return last === undefined ? 0 : Math.max(0, COOLDOWN[t] - (career.week - last));
};

/** Topik obrolan dengan manajer dan apakah bisa dipilih sekarang */
export function talkOptions(world: World, career: Career, p: Player): TalkOption[] {
  const club = clubOf(world, p);
  const role = p.contract?.role;
  const age = ageOn(p.birthDate, career.currentDate);
  const busy = career.cooldowns.talk === career.week;
  const rank = club && !p.isYouth ? hierarchy(world, career, club.id).findIndex((x) => x.player.id === p.id) : -1;
  const mine = myArmband(career, p);
  const check = (t: TalkTopic): string | undefined => {
    if (career.retired) return 'Kariermu sudah selesai.';
    if (!club || !career.rel.manager) return 'Kamu belum punya klub.';
    if (busy) return 'Kamu sudah bicara dengan manajer minggu ini.';
    const wait = ready(career, t);
    if (wait > 0) return `Bisa dibicarakan lagi dalam ${wait} minggu.`;
    if (p.isYouth && t !== 'saran') return 'Pemain akademi bicara lewat pelatih U19 dulu.';
    switch (t) {
      case 'menit':
        if (career.injury) return 'Sembuhkan cederamu dulu.';
        if (career.mgrPromise) return `Janji manajer masih berjalan sampai ${career.mgrPromise.until}.`;
        return undefined;
      case 'status':
        return role === 'Inti' ? 'Kamu sudah pemain inti.' : undefined;
      case 'kapten':
        if (mine === 'C') return 'Kamu sudah kapten.';
        return rank < 0 || rank > 4 ? 'Kamu belum cukup berpengaruh di ruang ganti.' : undefined;
      case 'dukung':
        return underPressure(world, club) ? undefined : 'Manajer sedang tidak dalam tekanan.';
      case 'pinjam':
        if (career.loan) return 'Kamu sedang dipinjamkan.';
        if (career.wantsLoan) return 'Klub sudah mencarikan pinjaman untukmu.';
        return age > 24 ? 'Pinjaman biasanya untuk pemain muda (maks. 24 tahun).' : undefined;
      case 'jual':
        if (career.loan) return 'Kamu sedang dipinjamkan; urusan jual ada di klub induk.';
        return career.listed ? 'Kamu sudah ada di daftar jual.' : undefined;
      default:
        return undefined;
    }
  };
  return (Object.keys(LABEL) as TalkTopic[]).map((id) => {
    const why = check(id);
    return { id, label: LABEL[id][0], hint: LABEL[id][1], ok: !why, ...(why ? { why } : {}) };
  });
}

export interface TalkResult {
  world: World;
  career: Career;
  text: string;
  tone: 1 | 0 | -1;
}

function leagueForm(career: Career, club: Club, n: number) {
  const rows = leagueGames(career, club).filter((m) => m.minutes > 0 && m.rating !== undefined).slice(0, n);
  return rows.length ? rows.reduce((a, m) => a + m.rating!, 0) / rows.length : null;
}

/** Bicara dengan manajer. Hasilnya world & career baru plus jawaban manajer. */
export function talkToManager(world: World, prevCareer: Career, topic: TalkTopic): TalkResult {
  const career: Career = structuredClone(prevCareer);
  const pi = world.players.findIndex((x) => x.id === career.playerId);
  const p: Player = structuredClone(world.players[pi]);
  const opt = talkOptions(world, career, p).find((o) => o.id === topic);
  if (!opt?.ok) return { world, career: prevCareer, text: opt?.why ?? 'Tidak bisa sekarang.', tone: 0 };
  const club = clubOf(world, p)!;
  const rng = new Rng(`talk:${career.characterSeed}:${career.week}:${topic}`);
  const rel = career.rel.manager?.value ?? 0;
  const mgr = world.staff.find((x) => x.id === club.managerId);
  const mm = mgr?.manManagement ?? 10;
  career.cooldowns.talk = career.week;
  career.cooldowns[`talk_${topic}`] = career.week;
  const stress = (d: number) => (career.stress = clamp(career.stress + d, 0, 100));
  const recent = leagueGames(career, club).filter(available).slice(0, 8);
  const startShare = recent.length ? recent.filter((m) => m.status === 'Inti').length / recent.length : 0;
  const appShare = recent.length ? recent.filter((m) => m.minutes > 0).length / recent.length : 0;
  const form = leagueForm(career, club, 5);
  const report = coachReport(career, p);
  const g = groupOf(p.mainPosition);
  const rivals = squadOf(world, club.id).filter((q) => q.isYouth === p.isYouth && groupOf(q.mainPosition) === g);
  const order = [...rivals].sort((a, b) => b.ca - a.ca);
  const myRank = order.findIndex((q) => q.id === p.id) + 1;
  const median = order.length ? order[Math.floor(order.length / 2)].ca : p.ca;
  let text = '';
  let tone: 1 | 0 | -1 = 0;

  switch (topic) {
    case 'menit': {
      const role = p.contract!.role;
      const kind: 'starts' | 'apps' = role === 'Inti' || role === 'Rotasi' || appShare >= 0.6 ? 'starts' : 'apps';
      if (recent.length >= 4 && (kind === 'starts' ? startShare >= 0.7 : appShare >= 0.75)) {
        addManager(career, -1);
        career.cooldowns[`talk_${topic}`] = career.week - COOLDOWN.menit + 4;
        text = '"Kamu sudah jadi pilihan reguler. Fokus saja ke permainanmu." Manajer tidak mengerti kenapa kamu mengeluh.';
        break;
      }
      let chance = 0.3 + rel / 150 + (mm - 10) / 50 + clamp((p.ca - median) / 80, -0.2, 0.2) + (role === 'Inti' ? 0.15 : 0);
      if (form !== null) chance += clamp((form - 6.7) * 0.5, -0.2, 0.25);
      chance = clamp(chance, 0.08, 0.88);
      if (rng.chance(chance)) {
        const label = kind === 'starts' ? 'Jadi starter di setidaknya separuh laga liga' : 'Dimainkan di setidaknya separuh laga liga';
        career.mgrPromise = { kind, date: career.currentDate, until: addDays(career.currentDate, 42), clubId: club.id, label };
        career.cooldowns.promise_bonus = career.week;
        stress(-2);
        tone = 1;
        text = `"Oke, kamu dapat kesempatanmu. Dalam 6 minggu ke depan kamu akan lebih sering ${kind === 'starts' ? 'jadi starter' : 'dimainkan'}. Manfaatkan." Janji ini akan ditagih pada ${career.mgrPromise.until}.`;
      } else if (rel < -30 || (rel < 0 && rng.chance(0.35))) {
        addManager(career, -8);
        stress(4);
        tone = -1;
        text = '"Jangan datang ke kantorku untuk mengeluh. Menit bermain direbut di lapangan latihan, bukan di sini." Suasana jadi tegang.';
      } else {
        addManager(career, -2);
        stress(2);
        text = `"Aku mengerti, tapi sekarang ada yang lebih baik darimu di posisi itu. Perbaiki ${report.suggest ?? 'permainanmu'} dan tunjukkan di latihan."`;
      }
      break;
    }
    case 'status': {
      const role = p.contract!.role;
      const next = PROMOTE[role]!;
      const s = world.seasons[club.leagueId];
      const apps = leagueGames(career, club).filter((m) => m.season === s?.label && m.minutes > 0);
      if (apps.length < 5) {
        career.cooldowns[`talk_${topic}`] = career.week - COOLDOWN.status + 4;
        text = `"Kamu baru main ${apps.length} laga liga musim ini. Terlalu cepat untuk menilai. Tanyakan lagi nanti."`;
        break;
      }
      const avg = apps.reduce((a, m) => a + (m.rating ?? 6.5), 0) / apps.length;
      const t = career.targets;
      const onTrack = t && t.clubId === club.id && !t.final ? t.items.filter((x) => targetMet(world, career, t, x)).length / t.items.length : 0;
      const chance = clamp(0.15 + (avg - 6.8) * 0.8 + rel / 200 + onTrack * 0.2 + Math.min(apps.length, 15) * 0.01, 0.05, 0.85);
      if (rng.chance(chance)) {
        p.contract!.role = next;
        addManager(career, 2);
        stress(-2);
        tone = 1;
        text = `"Kamu benar. Rata-rata ratingmu ${avg.toFixed(2)}, dan itu layak dihargai." Statusmu di skuad naik dari ${role} menjadi ${next}.`;
        if (p.reputation.home >= 15)
          addNews(career, {
            kind: 'league',
            source: paper(rng),
            title: `${nickOf(p)} naik status di ${club.name}`,
            body: `Setelah performa apik (rating rata-rata ${avg.toFixed(2)}), ${fullName(p)} kini berstatus pemain ${next.toLowerCase()} di ${club.name}.`,
            me: true,
            tone: 1,
          });
      } else if (avg < 6.6) {
        addManager(career, -5);
        stress(3);
        tone = -1;
        text = `"Dengan rating rata-rata ${avg.toFixed(2)}? Kamu belum layak. Tingkatkan dulu performamu."`;
      } else {
        addManager(career, -2);
        stress(1);
        text = `"Kamu di jalur yang benar, tapi belum sekarang.${t && t.clubId === club.id && !t.final ? ' Penuhi target musimmu dulu, lalu kita bicara lagi.' : ' Pertahankan performamu.'}"`;
      }
      break;
    }
    case 'kapten': {
      const list = hierarchy(world, career, club.id);
      const rank = list.findIndex((x) => x.player.id === p.id);
      const cap = career.captaincy;
      const okRole = p.contract!.role === 'Inti' || p.contract!.role === 'Rotasi';
      const chance = clamp(0.1 + (rank <= 1 ? 0.3 : 0.1) + rel / 150 + (p.mental.Leadership - 12) * 0.04, 0, 0.8);
      if (okRole && cap && cap.clubId === club.id && rng.chance(chance)) {
        const wasVice = cap.viceId === p.id;
        if (wasVice || rank === 0) {
          const old = cap.captainId;
          career.captaincy = { ...cap, captainId: p.id, viceId: old !== p.id ? old : cap.viceId, since: career.currentDate };
          addFans(career, club.id, 3);
          p.reputation.home = clamp(p.reputation.home + 2, 1, 100);
          text = `"Aku sudah memikirkannya. Ruang ganti mendengarkanmu." Kamu jadi kapten ${club.name}; ${nameOf(world, old)} jadi wakilmu.`;
          addNews(career, {
            kind: 'milestone',
            source: paper(rng),
            title: `${nickOf(p)} kapten baru ${club.name}`,
            body: `${club.name} mengganti kaptennya: ban kapten kini dipakai ${fullName(p)}.`,
            me: true,
            tone: 1,
          });
        } else {
          career.captaincy = { ...cap, viceId: p.id };
          text = `"Ban kapten tetap di ${nameOf(world, cap.captainId)}, tapi kamu wakilnya mulai sekarang."`;
        }
        addManager(career, 2);
        tone = 1;
      } else {
        addManager(career, -4);
        stress(2);
        tone = -1;
        text = !okRole
          ? '"Kapten harus ada di lapangan setiap minggu. Rebut tempat utama dulu."'
          : '"Ban kapten bukan sesuatu yang diminta. Itu diberikan." Manajer terlihat tidak terkesan.';
      }
      break;
    }
    case 'saran': {
      const lines: string[] = [];
      if (order.length > 1) lines.push(`Di ${GROUP_LABEL[g]}, kamu pilihan ke-${myRank} dari ${order.length} pemain.`);
      lines.push(`Kekuatanmu: ${report.strengths.slice(0, 2).join(' dan ')}.`);
      if (report.weaknesses.length) lines.push(`Yang perlu diperbaiki: ${report.weaknesses.slice(0, 2).join(' dan ')}.`);
      const f = recentForm(career, 5);
      if (f !== null) lines.push(f >= 7.2 ? 'Performamu belakangan ini sangat bagus.' : f >= 6.7 ? 'Performamu cukup stabil.' : 'Performamu belakangan ini mengecewakan.');
      if (p.contract && PROMOTE[p.contract.role] && f !== null && f >= 7) lines.push('Terus seperti ini dan statusmu di skuad bisa naik.');
      if (career.stress >= 70) lines.push('Kamu terlihat tertekan. Jaga kepalamu tetap dingin.');
      // pemain profesional yang mau belajar disukai manajer
      if (p.personality.Professionalism >= 12) addManager(career, 1);
      text = `"${lines.join(' ')}"`;
      break;
    }
    case 'dukung': {
      addManager(career, 6);
      addMedia(career, 1);
      stress(1);
      tone = 1;
      text = '"Terima kasih. Di saat seperti ini aku tahu siapa yang bisa kupercaya." Manajer menghargai dukunganmu.';
      if (p.reputation.home >= 15)
        addNews(career, {
          kind: 'league',
          source: paper(rng),
          title: `${nickOf(p)} pasang badan untuk manajernya`,
          body: `Di tengah hasil buruk ${club.name}, ${fullName(p)} menegaskan ruang ganti masih percaya pada ${mgr ? fullName(mgr) : 'manajer'}.`,
          me: true,
          tone: 1,
        });
      break;
    }
    case 'pinjam': {
      if (p.contract!.role === 'Inti' || (recent.length >= 4 && startShare >= 0.6)) {
        addManager(career, 3);
        stress(-1);
        text = '"Dipinjamkan? Tidak. Aku butuh kamu di sini." Kamu tetap di klub, dan manajer jelas menghargaimu.';
        tone = 1;
      } else {
        career.wantsLoan = true;
        text = '"Mungkin itu yang terbaik untuk perkembanganmu. Kami akan mencarikan klub saat bursa transfer buka."';
      }
      break;
    }
    case 'jual': {
      career.listed = true;
      addManager(career, -8);
      addFans(career, club.id, -8);
      tone = -1;
      if (p.contract!.role === 'Inti' && rel >= 20) {
        addManager(career, -4);
        text = '"Aku kira kamu bagian dari proyek ini." Manajer kecewa berat. Kamu masuk daftar jual.';
      } else if (p.contract!.role === 'Pelapis' || p.contract!.role === 'Pemain muda') {
        addManager(career, 5);
        tone = 0;
        text = '"Aku mengerti, kamu butuh menit bermain. Kami akan mendengarkan tawaran." Kamu masuk daftar jual.';
      } else {
        text = '"Kalau itu maumu, kami akan mendengarkan tawaran." Kamu masuk daftar jual.';
      }
      break;
    }
  }
  (career.talkLog ??= []).unshift({ date: career.currentDate, topic, text, tone });
  if (career.talkLog.length > 8) career.talkLog.length = 8;
  return { world: replacePlayer(world, p), career, text, tone };
}

// ---------------------------------------------------------------------------
// Event inbox ruang ganti

function matesHere(c: EventCtx, d: number) {
  for (const m of c.career.rel.mates) if (m.clubId === c.career.rel.clubId) m.value = clamp(Math.round((m.value + d) * 10) / 10, -100, 100);
}
const stressBy = (c: EventCtx, d: number) => (c.career.stress = clamp(Math.round(c.career.stress + d), 0, 100));

/** Tim (klub) kalah beruntun: maksimal 0 menang dari 4 laga liga terakhirmu */
function badRun(c: EventCtx) {
  if (!c.club) return false;
  const last = c.career.matches.filter((m) => m.comp === 'Liga' && m.team === c.club!.name).slice(0, 4);
  return last.length === 4 && last.every((m) => m.score[0] <= m.score[1]) && last.filter((m) => m.score[0] < m.score[1]).length >= 3;
}

const MGR_PROMISE_BROKEN: EventDef = {
  id: 'mgr_promise_broken',
  cooldown: 8,
  weight: () => 0,
  create: () => ({ from: 'Dirimu sendiri', title: 'Manajer tidak menepati janjinya', body: '', eventId: 'mgr_promise_broken' }),
  resolve: (c, choice) => {
    if (choice === 0) {
      if (c.rng.chance(0.45 + (c.career.rel.manager?.value ?? 0) / 200)) {
        c.career.cooldowns.promise_bonus = c.career.week;
        addManager(c.career, -3);
        return 'Manajer mengakui dia belum memberimu cukup kesempatan dan berjanji memperbaikinya.';
      }
      addManager(c.career, -12);
      stressBy(c, 5);
      return 'Manajer tidak suka ditagih. "Aku yang memilih tim, bukan kamu." Hubungan kalian memburuk.';
    }
    if (choice === 1) {
      c.career.listed = true;
      addManager(c.career, -8);
      addFans(c.career, c.club?.id, -6);
      return 'Kamu masuk daftar jual. Klub lain lebih mudah mengajukan tawaran.';
    }
    if (choice === 2) {
      addManager(c.career, -15);
      addFans(c.career, c.club?.id, 4);
      addMedia(c.career, 3);
      addNews(c.career, {
        kind: 'gossip',
        source: paper(c.rng),
        title: `${nickOf(c.player)}: "Manajer tidak menepati janjinya"`,
        body: `${fullName(c.player)} blak-blakan soal minimnya menit bermain di ${c.club?.name ?? 'klubnya'}. Hubungannya dengan manajer disebut memanas.`,
        me: true,
        tone: -1,
      });
      return 'Wawancaramu jadi berita besar. Fans bersimpati, tapi manajer murka.';
    }
    stressBy(c, 5);
    return 'Kamu memendam kekecewaanmu dan terus berlatih.';
  },
};

const CAPTAIN_MEETING: EventDef = {
  id: 'captain_meeting',
  cooldown: 10,
  weight: (c) => (myArmband(c.career, c.player) && badRun(c) ? 4 : 0),
  create: (c) => ({
    from: 'Ruang ganti',
    title: 'Tim sedang terpuruk',
    body: `${c.club?.name ?? 'Tim'} tidak menang dalam beberapa laga terakhir. Suasana ruang ganti suram dan semua mata tertuju padamu sebagai ${myArmband(c.career, c.player) === 'C' ? 'kapten' : 'wakil kapten'}.`,
    eventId: 'captain_meeting',
    choices: [
      { label: 'Pidato membakar semangat', hint: 'Leadership menentukan berhasil atau tidak' },
      { label: 'Traktir tim makan malam', hint: 'Keluar uang, rekan setim senang' },
      { label: 'Serahkan ke manajer', hint: 'Manajer senang, kamu terlihat pasif' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      if (c.rng.chance(0.25 + c.player.mental.Leadership / 30)) {
        matesHere(c, 5);
        addManager(c.career, 4);
        addFans(c.career, c.club?.id, 2);
        stressBy(c, -2);
        return 'Pidatomu menyentuh. Rekan setim bertepuk tangan dan latihan minggu ini terasa berbeda.';
      }
      matesHere(c, -2);
      stressBy(c, 3);
      return 'Kata-katamu terdengar kosong. Beberapa pemain senior saling pandang.';
    }
    if (choice === 1) {
      const cost = Math.round(900 * c.econ);
      c.career.money -= cost;
      matesHere(c, 6);
      stressBy(c, -3);
      return `Makan malam bersama (€${cost.toLocaleString('id-ID')}) mencairkan suasana. Tim lebih kompak.`;
    }
    addManager(c.career, 2);
    stressBy(c, 1);
    return 'Manajer mengambil alih. Ruang ganti bertanya-tanya ke mana suara kaptennya.';
  },
};

const BONUS_DISPUTE: EventDef = {
  id: 'captain_bonus',
  cooldown: 30,
  weight: (c) => (myArmband(c.career, c.player) === 'C' ? 0.6 : 0),
  create: (c) => ({
    from: 'Rekan setim',
    title: 'Skuad minta kaptennya bicara soal bonus',
    body: `Bonus kemenangan skuad ${c.club?.name ?? ''} telat dibayar. Para pemain memintamu, sebagai kapten, membawa masalah ini ke manajemen.`,
    eventId: 'captain_bonus',
    choices: [
      { label: 'Bela rekan setim', hint: 'Rekan setim senang, manajemen tidak' },
      { label: 'Tenangkan skuad', hint: 'Manajemen senang, rekan setim kecewa' },
      { label: 'Tidak mau ikut campur', hint: 'Rekan setim kecewa' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      matesHere(c, 6);
      addManager(c.career, -3);
      if (c.rng.chance(0.6)) {
        const pay = Math.round((c.player.contract?.wagePerWeek ?? 500) * 0.5);
        c.career.money += pay;
        return `Manajemen akhirnya membayar. Bagianmu €${pay.toLocaleString('id-ID')}, dan skuad makin percaya padamu.`;
      }
      return 'Manajemen menunda lagi, tapi skuad tahu kamu membela mereka.';
    }
    if (choice === 1) {
      matesHere(c, -4);
      addManager(c.career, 4);
      return 'Skuad menurut, meski ada yang menggerutu di belakangmu.';
    }
    matesHere(c, -6);
    stressBy(c, -1);
    return 'Kamu memilih diam. Beberapa rekan setim mempertanyakan kepemimpinanmu.';
  },
};

const NEWCOMER_SONG: EventDef = {
  id: 'newcomer_song',
  cooldown: 200,
  weight: (c) => (c.club && !c.player.isYouth && c.player.contract && weeksAtClub(c.career) <= 6 && c.career.history.length > 1 ? 5 : 0),
  create: (c) => ({
    from: 'Ruang ganti',
    title: 'Tradisi pemain baru',
    body: `Para pemain senior ${c.club?.name ?? ''} punya tradisi: pemain baru harus berdiri di atas kursi dan menyanyi di depan seluruh tim saat makan malam.`,
    eventId: 'newcomer_song',
    choices: [
      { label: 'Nyanyi sepenuh hati', hint: 'Rekan setim langsung akrab' },
      { label: 'Nyanyi asal-asalan', hint: 'Aman, tidak berkesan' },
      { label: 'Menolak', hint: 'Pemain senior tersinggung' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      matesHere(c, 6);
      stressBy(c, -2);
      if (c.player.reputation.home >= 25 && c.rng.chance(0.5)) {
        addNews(c.career, {
          kind: 'gossip',
          source: paper(c.rng),
          title: `Video ${nickOf(c.player)} menyanyi di ruang ganti viral`,
          body: `Rekaman ${fullName(c.player)} menyanyi di atas kursi saat makan malam tim ${c.club?.name ?? ''} ramai dibagikan.`,
          me: true,
          tone: 1,
        });
        addFans(c.career, c.club?.id, 3);
        return 'Satu ruangan tertawa dan bersorak. Videonya bahkan viral, dan fans menyukainya.';
      }
      return 'Satu ruangan tertawa dan bersorak. Kamu langsung diterima.';
    }
    if (choice === 1) {
      matesHere(c, 1);
      return 'Penampilanmu biasa saja. Setidaknya tradisinya terpenuhi.';
    }
    matesHere(c, -6);
    stressBy(c, 1);
    return 'Pemain senior tersinggung. Butuh waktu sebelum kamu benar-benar diterima.';
  },
};

export const DRESSING_EVENTS: EventDef[] = [MGR_PROMISE_BROKEN, CAPTAIN_MEETING, BONUS_DISPUTE, NEWCOMER_SONG];
