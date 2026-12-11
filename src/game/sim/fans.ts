// v0.72 Fans & suporter: lagu untukmu dari tribun, spanduk (pujian atau sindiran), klub penggemar resmi
// yang tumbuh sampai punya cabang di luar negeri, peringkat penjualan jersey, protes ultras saat tim
// terpuruk atau saat mereka marah padamu, dan acara temu fans.

import type { Career, Club, FanBase, LeagueSeason, LedgerRow, MatchRecord, Player, World } from '../types';
import type { EventCtx, EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addFans, addManager, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';
import { addMoment } from './moments';
import { groupOf } from './match';
import { standings } from './season';
import { countryName } from './national';

const eur = (v: number) => `€${Math.round(v).toLocaleString('id-ID')}`;
const num = (v: number) => Math.round(v).toLocaleString('id-ID');

export const fanbaseOf = (career: Career): FanBase => (career.fanbase ??= { chants: {}, banners: [], seen: [] });
const seen = (fb: FanBase, key: string) => fb.seen.includes(key);
function mark(fb: FanBase, key: string) {
  if (!fb.seen.includes(key)) fb.seen.push(key);
  if (fb.seen.length > 200) fb.seen.splice(0, fb.seen.length - 200);
}

/** Nama kelompok ultras klub (tetap untuk tiap klub) */
export function ultrasName(club: Pick<Club, 'id' | 'city'>): string {
  const r = new Rng(`ultras:${club.id}`);
  return r.pick([`Curva ${club.city}`, `Brigata ${club.city}`, `${club.city} Ultras`, `Tribun Utara ${club.city}`, `Garis Keras ${club.city}`, `Front ${club.city}`]);
}

/** Suasana hati fans dari nilai relasi */
export function fanMood(v: number): string {
  return v >= 60 ? 'Memujamu' : v >= 30 ? 'Mendukung penuh' : v >= 5 ? 'Menerima' : v > -20 ? 'Ragu' : v > -50 ? 'Kesal' : 'Memusuhi';
}

// --- lagu dari tribun ---------------------------------------------------------------------------

const CHANT_ANY = [
  'Oh {nick}, oh {nick}, dia datang dari {home}, dan dia main untuk kita! 🎵',
  'Kami punya {nick}, kalian tidak punya! Kami punya {nick}! 🎵',
  'Nomor {n} di punggungnya, {nick} kebanggaan {city}! 🎵',
  '{nick} lalala, {nick} lalala, satu {city} bernyanyi untukmu! 🎵',
  'Siapa butuh bintang dunia? Kita punya {nick}! 🎵',
];
const CHANT_GROUP: Record<'GK' | 'DEF' | 'MID' | 'ATT', string[]> = {
  GK: ['Tangan {nick}, tangan dewa, tak ada bola yang masuk gawang kita! 🎵', 'Dinding terakhir {city}, namanya {nick}! 🎵'],
  DEF: ['Tak ada yang lewat, tak ada yang lewat, {nick} tembok {city}! 🎵', 'Penyerang lawan menangis malam ini, karena ada {nick}! 🎵'],
  MID: ['Bola ke {nick}, bola ke {nick}, dia yang atur semuanya! 🎵', 'Paru-parunya tiga, larinya tak habis, {nick} jantung {city}! 🎵'],
  ATT: ['Bola ke {nick}, pasti gol! Bola ke {nick}, pasti gol! 🎵', 'Kiper lawan sudah gemetar, {nick} datang lagi! 🎵'],
};

function chantText(rng: Rng, p: Player, club: Club, shirt?: number): string {
  const opts = [...CHANT_GROUP[groupOf(p.mainPosition)], ...CHANT_ANY.filter((t) => shirt || !t.includes('{n}'))];
  return rng
    .pick(opts)
    .replace(/\{nick\}/g, nickOf(p))
    .replace(/\{home\}/g, countryName(p.nationalityId))
    .replace(/\{city\}/g, club.city)
    .replace(/\{n\}/g, String(shirt ?? ''));
}

const shirtAt = (career: Career, clubId: string) => career.shirts?.find((s) => s.clubId === clubId)?.number;

/** Lagu fans untukmu di klub ini (kalau ada dan belum diganti jadi ejekan) */
export const chantAt = (career: Career, clubId?: string) => {
  const c = clubId ? career.fanbase?.chants[clubId] : undefined;
  return c && !c.sour ? c : undefined;
};

// --- penjualan jersey ---------------------------------------------------------------------------

/** Daya tarik jersey seorang pemain: kemampuan, posisi, performa musim ini (+ ketenaran pemain kita) */
const POS_PULL = { GK: -5, DEF: 0, MID: 5, ATT: 10 } as const;
function shirtPull(p: Player, row: LedgerRow | undefined, extra: number): number {
  const base = 20 + (p.ca - 100) * 0.5 + POS_PULL[groupOf(p.mainPosition)];
  const perf = row && row[0] ? row[1] * 3 + row[2] * 1.5 + clamp((row[3] / row[0] - 6.6) * 12, -10, 15) : 0;
  return Math.max(5, base + perf + extra);
}
const clubFactor = (c: Club) => (c.stadiumCapacity / 40000) * (0.5 + c.reputation / 100);
/** Perkiraan jersey terjual per bulan */
export const monthlyShirts = (pull: number, club: Club) => Math.round(Math.pow(pull, 2.2) * clubFactor(club));

function userExtra(career: Career, p: Player, club: Club): number {
  const f = career.social?.followers ?? 0;
  const cap = career.captaincy?.clubId === club.id ? (career.captaincy.captainId === p.id ? 8 : career.captaincy.viceId === p.id ? 3 : 0) : 0;
  const standing = (career.standing?.[club.id] ?? 0) * 4;
  const shirt = career.shirts?.find((s) => s.clubId === club.id);
  const fresh = shirt && shirt.from >= addMonths(career.currentDate, -3) ? 10 : 0;
  return Math.min(60, Math.sqrt(f) / 10) + cap + standing + fresh + Math.max(0, career.rel.fans[club.id] ?? 0) / 10;
}
function addMonths(date: string, m: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
}

/** Hitung peringkat jersey di klub dan di liga untuk bulan ini */
export function shirtTable(world: World, career: Career, p: Player, club: Club) {
  const led = world.ledger?.[club.leagueId]?.rows ?? {};
  const clubs = new Map(world.clubs.filter((c) => c.leagueId === club.leagueId).map((c) => [c.id, c]));
  const rows: { id: string; name: string; clubId: string; sold: number }[] = [];
  for (const q of world.players) {
    const cid = q.contract?.clubId;
    if (!cid || q.isYouth) continue;
    const c = clubs.get(cid);
    if (!c) continue;
    const extra = q.id === p.id ? userExtra(career, p, c) : 0;
    rows.push({ id: q.id, name: q.id === p.id ? nickOf(p) : q.lastName || q.firstName, clubId: cid, sold: monthlyShirts(shirtPull(q, led[q.id], extra), c) });
  }
  rows.sort((a, b) => b.sold - a.sold);
  const mine = rows.filter((r) => r.clubId === club.id);
  return {
    me: rows.find((r) => r.id === p.id),
    rank: mine.findIndex((r) => r.id === p.id) + 1,
    of: mine.length,
    league: rows.findIndex((r) => r.id === p.id) + 1,
    leagueOf: rows.length,
    top: mine.slice(0, 5).map((r) => [r.name, r.sold] as [string, number]),
  };
}

// --- hasil klub untuk protes ultras -------------------------------------------------------------

/** Hasil liga terakhir klub (terbaru di depan): 'M' menang, 'S' seri, 'K' kalah */
export function clubRun(s: LeagueSeason, clubId: string, n = 5): string[] {
  const idx = s.clubs.indexOf(clubId);
  const out: string[] = [];
  for (let r = s.rounds.length - 1; r >= 0 && out.length < n; r--) {
    s.rounds[r].forEach(([h, a], i) => {
      const res = s.results[r]?.[i];
      if (!res || (h !== idx && a !== idx)) return;
      const [gf, ga] = h === idx ? res : [res[1], res[0]];
      out.push(gf > ga ? 'M' : gf < ga ? 'K' : 'S');
    });
  }
  return out.slice(0, n);
}

// --- spanduk ------------------------------------------------------------------------------------

const BANNER_GOOD = {
  hattrick: ['{nick}, RAJA {city} 👑', 'Tiga gol, satu nama: {nick}'],
  derby: ['{city} milik kita. Terima kasih {nick}!', '{nick} pahlawan derby, selamanya'],
  hero: ['Di sini kami memuja {nick}', 'Jangan pernah pergi, {nick}'],
  loyal: ['{nick} memilih kita. Kami memilih {nick}', 'Kesetiaan tidak bisa dibeli. Terima kasih {nick}'],
};
const BANNER_BAD = {
  listed: ['Mau pergi? Pintu keluar di sebelah sana, {nick}', 'Lambang ini bukan batu loncatan'],
  form: ['Gaji besar, kaki kecil. Bangun {nick}!', 'Kami datang tiap minggu. Kamu kapan, {nick}?'],
  hate: ['{nick} tidak diterima di sini', 'Jual {nick} sekarang!'],
};

function banner(career: Career, club: Club, text: string, mood: 1 | -1, notes: string[]) {
  const fb = fanbaseOf(career);
  fb.banners.unshift({ date: career.currentDate, text, mood, clubId: club.id });
  if (fb.banners.length > 12) fb.banners.length = 12;
  fb.lastBanner = career.week;
  notes.push(mood > 0 ? `Spanduk baru di tribun ${club.name}: "${text}".` : `Spanduk sindiran untukmu di tribun ${club.name}: "${text}".`);
}

// --- minggu fans --------------------------------------------------------------------------------

const MEMBER_MARKS = [1000, 5000, 10000, 25000, 50000, 100000, 250000];
const CHAPTER_COUNTRIES = ['ENG', 'ESP', 'IDN', 'JPN', 'USA', 'MYS', 'THA', 'AUS', 'FRA', 'DEU', 'ITA', 'KOR', 'SAU', 'NLD'];

/**
 * Akhir minggu: lagu baru dari tribun, lirik diganti jadi ejekan oleh fans lama, spanduk, klub penggemar
 * tumbuh, cabang luar negeri, penjualan jersey bulanan, dan protes ultras.
 */
export function fansWeek(o: { world: World; prev: Career; career: Career; player: Player; games: MatchRecord[]; notes: string[] }) {
  const { world, prev, career, player: p, games, notes } = o;
  if (career.retired || p.isYouth || !p.contract) return;
  const club = world.clubs.find((c) => c.id === career.rel.clubId);
  if (!club) return;
  const fb = fanbaseOf(career);
  const rng = new Rng(`${career.characterSeed}:fans:${career.week}`);
  const date = career.currentDate;
  const fans = career.rel.fans[club.id] ?? 0;
  const nick = nickOf(p);
  const hype = hypeOf(career, p);
  const mine = games.filter((g) => g.team === club.name && g.minutes > 0 && (g.comp === 'Liga' || g.comp === 'Piala' || g.comp === 'Kontinental'));

  // 1. lagu dari tribun: fans menciptakan lagu untuk pemain yang mereka cintai
  const row = world.ledger?.[club.leagueId]?.rows[p.id];
  const grp = groupOf(p.mainPosition);
  const contrib = row ? row[1] + row[2] * 0.7 + row[0] * (grp === 'GK' || grp === 'DEF' ? 0.35 : 0.1) : 0;
  if (!fb.chants[club.id] && fans >= 35 && (contrib >= 6 || (career.standing?.[club.id] ?? 0) >= 2) && rng.chance(0.25)) {
    const text = chantText(rng, p, club, shirtAt(career, club.id));
    fb.chants[club.id] = { text, since: date };
    career.inbox.unshift({
      id: `fan_chant-${club.id}-${date}`,
      date,
      from: ultrasName(club),
      title: 'Tribun punya lagu untukmu',
      body: `Sejak laga terakhir, tribun ${club.name} menyanyikan lagu baru untukmu:\n"${text}"\nVideonya ramai dibagikan.`,
      eventId: 'fan_chant',
      data: { clubId: club.id },
      choices: [
        { label: 'Ikut bernyanyi di depan tribun setelah laga', hint: 'Fans makin cinta, percaya dirimu naik' },
        { label: 'Bilang ke media kamu merinding mendengarnya', hint: 'Fans dan media senang' },
        { label: 'Cukup angkat tangan, tetap fokus', hint: 'Sikap profesional' },
      ],
    });
    addMoment(career, { key: `chant:${club.id}`, date, kind: 'fans', title: `Tribun ${club.name} punya lagu untukmu`, team: club.name });
    addNews(career, {
      kind: 'match',
      source: `Suara ${club.city}`,
      me: true,
      tone: 1,
      title: `Lagu baru untuk ${nick} menggema di tribun`,
      body: `Fans ${club.name} punya lagu baru: "${text}"`,
      fans: comments(rng, 3, [['legend', 1, club], ['heart', 1, club]], { nick }, hype),
    });
  }
  // fans lama yang marah mengganti lirik lagumu jadi ejekan
  for (const [cid, ch] of Object.entries(fb.chants)) {
    if (cid === club.id || ch.sour || (career.rel.fans[cid] ?? 0) > -15) continue;
    ch.sour = true;
    const old = world.clubs.find((c) => c.id === cid);
    if (!old) continue;
    notes.push(`Fans ${old.name} mengganti lirik lagu untukmu jadi ejekan.`);
    addNews(career, {
      kind: 'gossip',
      source: `Suara ${old.city}`,
      me: true,
      tone: -1,
      title: `Fans ${old.name} ubah lagu ${nick} jadi ejekan`,
      body: `Lagu yang dulu dinyanyikan untuk ${nick} kini terdengar dengan lirik baru yang jauh dari ramah.`,
      fans: comments(rng, 2, [['farewell', -1, old]], { nick }, hype),
    });
  }
  if (chantAt(career, club.id) && mine.some((g) => g.home && g.goals > 0) && rng.chance(0.3)) {
    notes.push(`Tribun menyanyikan lagumu setelah golmu: "${fb.chants[club.id].text}"`);
  }

  // 2. spanduk di tribun (paling sering sekali per 4 minggu)
  if (fb.lastBanner === undefined || career.week - fb.lastBanner >= 4) {
    const vars = (t: string) => t.replace(/\{nick\}/g, nick).replace(/\{city\}/g, club.city);
    const ht = mine.find((g) => g.goals >= 3);
    const derby = mine.find((g) => g.derby && g.score[0] > g.score[1] && g.goals + g.assists > 0);
    const hero = mine.find((g) => g.motm && (g.rating ?? 0) >= 8.5);
    const form = mine.length ? mine.reduce((s, g) => s + (g.rating ?? 6.5), 0) / mine.length : null;
    if (ht && fans >= 0 && rng.chance(0.6)) banner(career, club, vars(rng.pick(BANNER_GOOD.hattrick)), 1, notes);
    else if (derby && fans >= 0 && rng.chance(0.6)) banner(career, club, vars(rng.pick(BANNER_GOOD.derby)), 1, notes);
    else if (hero && fans >= 40 && rng.chance(0.3)) banner(career, club, vars(rng.pick(BANNER_GOOD.hero)), 1, notes);
    else if (prev.listed && !career.listed && fans >= 10 && rng.chance(0.5)) banner(career, club, vars(rng.pick(BANNER_GOOD.loyal)), 1, notes);
    else if (career.listed && fans < 0 && rng.chance(0.25)) banner(career, club, vars(rng.pick(BANNER_BAD.listed)), -1, notes);
    else if (fans <= -40 && rng.chance(0.2)) banner(career, club, vars(rng.pick(BANNER_BAD.hate)), -1, notes);
    else if (form !== null && form < 6.1 && fans < 5 && rng.chance(0.2)) banner(career, club, vars(rng.pick(BANNER_BAD.form)), -1, notes);
    if (fb.lastBanner === career.week) {
      const b = fb.banners[0];
      career.stress = clamp(career.stress + (b.mood > 0 ? -2 : 3), 0, 100);
      addConfidence(career, b.mood > 0 ? 2 : -2);
    }
  }

  // 3. klub penggemar resmi: dibentuk, tumbuh, buka cabang di luar negeri
  const followers = career.social?.followers ?? 0;
  if (!fb.club && !seen(fb, 'fanclub-offer') && (followers >= 25000 || (fans >= 50 && p.reputation.home >= 25)) && rng.chance(0.3)) {
    mark(fb, 'fanclub-offer');
    const names = fanClubNames(rng, p);
    career.inbox.unshift({
      id: `fanclub_found-${date}`,
      date,
      from: 'Fans',
      title: 'Fans ingin membentuk klub penggemar resmi',
      body: `Sekelompok fans ingin mendirikan klub penggemar resmi untukmu. Mereka memintamu memilih namanya.`,
      eventId: 'fanclub_found',
      data: { names: names.join('|') },
      choices: names.map((n, i) => ({ label: `"${n}"`, hint: i === 2 ? 'Nama pilihan fans' : undefined })),
    });
  }
  if (fb.club) {
    const fc = fb.club;
    const target = followers * 0.004 + Math.max(0, fans) * 25 + p.reputation.home * 30 + p.reputation.world * 80;
    const before = fc.members;
    fc.members = Math.max(20, Math.round(fc.members + (target - fc.members) * 0.04));
    const m = MEMBER_MARKS.filter((x) => before < x && fc.members >= x).pop();
    if (m) {
      notes.push(`Klub penggemar ${fc.name} kini punya ${num(m)} anggota.`);
      addNews(career, { kind: 'milestone', source: paper(rng), me: true, tone: 1, title: `${fc.name} tembus ${num(m)} anggota`, body: `Klub penggemar resmi ${nick} terus bertambah besar.` });
    }
    const maxCh = Math.min(6, 1 + Math.floor(p.reputation.world / 15));
    if (p.reputation.world >= 20 && fc.chapters.length < maxCh && rng.chance(0.08)) {
      const pool = [club.countryId, ...career.history.map((h) => world.clubs.find((c) => c.id === h.clubId)?.countryId ?? ''), ...CHAPTER_COUNTRIES].filter((c) => c && !fc.chapters.includes(c));
      const cty = pool.length ? rng.pick(pool) : undefined;
      if (cty) {
        fc.chapters.push(cty);
        const name = countryName(cty);
        notes.push(`${fc.name} membuka cabang di ${name}.`);
        if (fc.chapters.length === 2) addMoment(career, { key: `fanclub-intl`, date, kind: 'fans', title: `Klub penggemarmu buka cabang pertama di luar negeri (${name})` });
      }
    }
  }

  // 4. penjualan jersey: dihitung tiap awal bulan
  if (prev.currentDate.slice(0, 7) !== date.slice(0, 7)) {
    const season = world.ledger?.[club.leagueId]?.season ?? world.seasons[club.leagueId]?.label ?? date.slice(0, 4);
    const t = shirtTable(world, career, p, club);
    if (t.me) {
      const keep = fb.shirts && fb.shirts.season === season && fb.shirts.clubId === club.id;
      const prevRank = keep ? fb.shirts!.rank : 99;
      const prevLeague = keep ? fb.shirts!.league : 999;
      fb.shirts = { season, clubId: club.id, sold: (keep ? fb.shirts!.sold : 0) + t.me.sold, rank: t.rank, of: t.of, league: t.league, leagueOf: t.leagueOf, top: t.top };
      if (t.rank === 1 && prevRank !== 1 && !seen(fb, `shirt1:${club.id}:${season}`)) {
        mark(fb, `shirt1:${club.id}:${season}`);
        addNews(career, { kind: 'milestone', source: `Suara ${club.city}`, me: true, tone: 1, title: `Jersey ${nick} paling laris di ${club.name}`, body: `Toko resmi ${club.name} mencatat jersey ${nick} sebagai yang paling banyak dibeli bulan ini.` });
        notes.push(`Jersey-mu jadi yang paling laris di ${club.name}.`);
      }
      if (t.league <= 3 && prevLeague > 3 && !seen(fb, `shirtL:${club.id}:${season}:${t.league}`)) {
        mark(fb, `shirtL:${club.id}:${season}:${t.league}`);
        addNews(career, { kind: 'milestone', source: paper(rng), me: true, tone: 1, title: t.league === 1 ? `Jersey ${nick} terlaris di liga` : `Jersey ${nick} masuk tiga besar terlaris di liga`, body: `Sekitar ${num(t.me.sold)} jersey bernama ${nick} terjual bulan ini.` });
        if (t.league === 1) addMoment(career, { key: `shirtL1:${season}`, date, kind: 'fans', title: `Jersey terlaris di liga (${season})`, team: club.name });
      }
    }
  }

  // 5. ultras: protes saat tim terpuruk, atau marah kepadamu
  const s = world.seasons[club.leagueId];
  const ready = fb.lastProtest === undefined || career.week - fb.lastProtest >= 10;
  if (s && ready) {
    const table = standings(s);
    const pos = table.findIndex((r) => r.clubId === club.id);
    const played = table[pos]?.p ?? 0;
    const run = clubRun(s, club.id, 5);
    const bottom = pos >= 0 && table.length - pos <= 3 && played >= s.rounds.length / 4;
    const slump = run.length === 5 && !run.includes('M') && run.filter((x) => x === 'K').length >= 3;
    if ((bottom || slump) && rng.chance(0.3)) {
      fb.lastProtest = career.week;
      ultrasMessage(career, club, 'team', bottom ? `${club.name} terjebak di zona degradasi.` : `${club.name} tidak menang dalam lima laga liga terakhir.`);
    } else if (fans <= -30 && rng.chance(0.3)) {
      fb.lastProtest = career.week;
      ultrasMessage(career, club, 'me', `Hubunganmu dengan fans ${club.name} sedang buruk.`);
    }
  }
}

function fanClubNames(rng: Rng, p: Player): string[] {
  const n = nickOf(p);
  const a = rng.pick([`${n} Army`, `${n}mania`, `Barisan ${n}`]);
  const b = rng.pick([`Sahabat ${n}`, `Keluarga ${n}`, `${n} Lovers`]);
  const c = rng.pick([`${n}isti`, `Pasukan ${p.firstName}`, `${n} Nation`]);
  return [a, b, c];
}

function ultrasMessage(career: Career, club: Club, kind: 'team' | 'me', why: string) {
  const u = ultrasName(club);
  career.inbox.unshift({
    id: `ultras-${kind}-${career.currentDate}`,
    date: career.currentDate,
    from: u,
    title: kind === 'team' ? `${u} protes di tempat latihan` : `${u} menunggumu di parkiran`,
    body:
      kind === 'team'
        ? `${why} Puluhan anggota ${u} datang ke tempat latihan membawa spanduk dan menuntut para pemain bicara.`
        : `${why} Setelah latihan, beberapa anggota ${u} menunggumu di parkiran dan ingin bicara.`,
    eventId: kind === 'team' ? 'ultras_protest' : 'ultras_personal',
    data: { clubId: club.id },
    choices:
      kind === 'team'
        ? [
            { label: 'Temui mereka dan dengarkan', hint: 'Butuh keberanian, bisa meredakan suasana' },
            { label: 'Tetap di dalam, fokus latihan', hint: 'Aman, tapi mereka mencatat siapa yang keluar' },
            { label: 'Balas kritik mereka di media sosial', hint: 'Berisiko' },
          ]
        : [
            { label: 'Minta maaf dan berjanji memberi segalanya', hint: 'Fans sedikit luluh' },
            { label: 'Hadapi mereka dengan kepala tegak', hint: 'Butuh mental baja' },
            { label: 'Keluar lewat pintu belakang', hint: 'Menghindar' },
          ],
  });
}

// --- event inbox --------------------------------------------------------------------------------

const atClub = (c: EventCtx) => (c.club && !c.player.isYouth && c.player.contract ? c.club : undefined);

export const FAN_EVENTS: EventDef[] = [
  {
    id: 'fan_chant',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Fans', title: 'Lagu', body: '' }),
    resolve: (c, choice, msg) => {
      const clubId = String(msg.data?.clubId ?? '');
      if (choice === 0) {
        addFans(c.career, clubId, 6);
        addConfidence(c.career, 4);
        return 'Kamu berdiri di depan tribun dan ikut bernyanyi. Seisi stadion bergemuruh, merinding sampai ke tulang.';
      }
      if (choice === 1) {
        addFans(c.career, clubId, 3);
        addMedia(c.career, 3);
        return '"Jujur, aku merinding setiap kali mendengarnya," katamu. Kutipan itu jadi judul berita lokal.';
      }
      addManager(c.career, 2);
      addFans(c.career, clubId, 1);
      return 'Kamu mengangkat tangan ke arah tribun lalu kembali ke ruang ganti. Pelatih menyukai sikapmu.';
    },
  },
  {
    id: 'fanclub_found',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Fans', title: 'Klub penggemar', body: '' }),
    resolve: (c, choice, msg) => {
      const names = String(msg.data?.names ?? '').split('|');
      const name = names[choice] ?? names[0] ?? `Fans ${nickOf(c.player)}`;
      const fb = fanbaseOf(c.career);
      fb.club = { name, founded: c.career.currentDate, members: Math.max(150, Math.round((c.career.social?.followers ?? 0) * 0.002)), chapters: [c.player.nationalityId] };
      addFans(c.career, c.club?.id, 2);
      addMoment(c.career, { key: 'fanclub', date: c.career.currentDate, kind: 'fans', title: `Klub penggemar resmi "${name}" berdiri` });
      addNews(c.career, { kind: 'gossip', source: paper(c.rng), me: true, tone: 1, title: `"${name}", klub penggemar resmi ${nickOf(c.player)}, resmi berdiri`, body: `Ratusan fans langsung mendaftar di hari pertama.` });
      return `"${name}" resmi berdiri. Ratusan fans mendaftar di hari pertama dan mengirim foto kaus seragam mereka.`;
    },
  },
  {
    id: 'ultras_protest',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Ultras', title: 'Protes', body: '' }),
    resolve: (c, choice, msg) => {
      const clubId = String(msg.data?.clubId ?? '');
      const brave = c.player.mental.Bravery + c.player.mental.Leadership / 2;
      if (choice === 0) {
        if ((c.career.rel.fans[clubId] ?? 0) >= 0 || c.rng.chance(clamp((brave - 10) / 15, 0.2, 0.8))) {
          addFans(c.career, clubId, 7);
          addManager(c.career, 2);
          c.career.stress = clamp(c.career.stress + 2, 0, 100);
          return 'Kamu keluar, menatap mereka, dan mendengarkan semua keluhan. Pemimpin ultras menjabat tanganmu: "Kamu satu-satunya yang berani keluar."';
        }
        addFans(c.career, clubId, -2);
        c.career.stress = clamp(c.career.stress + 6, 0, 100);
        return 'Suasana memanas. Teriakan dan dorongan kecil terjadi sebelum petugas keamanan menengahi. Kamu pulang dengan kepala berat.';
      }
      if (choice === 1) {
        c.career.stress = clamp(c.career.stress + 2, 0, 100);
        return 'Dari balik jendela kamu mendengar nyanyian protes mereka. Latihan berjalan dalam diam.';
      }
      addMedia(c.career, 2);
      addFans(c.career, clubId, -10);
      addConfidence(c.career, 1);
      return 'Unggahanmu dibagikan ribuan kali. Ultras membalas dengan spanduk besar bernada keras di laga berikutnya.';
    },
  },
  {
    id: 'ultras_personal',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Ultras', title: 'Ultras', body: '' }),
    resolve: (c, choice, msg) => {
      const clubId = String(msg.data?.clubId ?? '');
      if (choice === 0) {
        addFans(c.career, clubId, 8);
        addConfidence(c.career, -2);
        return 'Kamu meminta maaf dan berjanji memberi segalanya di lapangan. Mereka diam sejenak, lalu pergi: "Buktikan."';
      }
      if (choice === 1) {
        if (c.player.mental.Bravery + c.player.mental.Composure / 2 >= 21 || c.rng.chance(0.3)) {
          addFans(c.career, clubId, 4);
          addConfidence(c.career, 2);
          return 'Kamu menatap mereka satu per satu dan menjawab dengan tenang. Pemimpin mereka akhirnya mengangguk: "Setidaknya kamu punya nyali."';
        }
        addFans(c.career, clubId, -5);
        c.career.stress = clamp(c.career.stress + 8, 0, 100);
        return 'Kata-katamu malah memancing emosi. Petugas keamanan harus mengantarmu ke mobil.';
      }
      addFans(c.career, clubId, -3);
      c.career.stress = clamp(c.career.stress + 2, 0, 100);
      return 'Kamu keluar lewat pintu belakang. Besoknya beredar foto mobilmu kabur dari parkiran.';
    },
  },
  {
    id: 'fan_meet',
    cooldown: 14,
    weight: (c) => (atClub(c) ? (c.career.fanbase?.club ? 0.9 : (c.career.rel.fans[c.club!.id] ?? 0) >= 25 ? 0.3 : 0) : 0),
    create: (c) => {
      const fc = c.career.fanbase?.club;
      return {
        from: fc ? fc.name : c.club!.name,
        title: fc ? `Temu fans bersama ${fc.name}` : `Acara temu fans ${c.club!.name}`,
        body: fc
          ? `${fc.name} mengadakan acara temu fans di sebuah mal. Antreannya sudah mengular sejak pagi.`
          : `Klub mengadakan acara temu fans dan kamu terpilih ikut. Ratusan fans sudah antre minta tanda tangan.`,
        eventId: 'fan_meet',
        choices: [
          { label: 'Tanda tangan sampai semua kebagian', hint: 'Fans sangat senang, kamu lelah' },
          { label: 'Sesi singkat 30 menit', hint: 'Cukup' },
          { label: 'Batalkan, kamu butuh istirahat', hint: 'Fans kecewa' },
        ],
      };
    },
    resolve: (c, choice) => {
      const id = c.club?.id;
      if (choice === 0) {
        addFans(c.career, id, 5);
        c.career.fitness = clamp(c.career.fitness - 3, 0, 100);
        if (c.career.social) c.career.social.followers = Math.round(c.career.social.followers * 1.02 + 50);
        if (c.career.fanbase?.club) c.career.fanbase.club.members = Math.round(c.career.fanbase.club.members * 1.05 + 20);
        return 'Empat jam, ratusan tanda tangan dan swafoto. Seorang ibu menangis karena anaknya bisa memelukmu. Tanganmu pegal, hatimu penuh.';
      }
      if (choice === 1) {
        addFans(c.career, id, 2);
        return 'Tiga puluh menit yang menyenangkan. Sebagian fans di belakang antrean pulang dengan tangan kosong.';
      }
      addFans(c.career, id, -5);
      c.career.stress = clamp(c.career.stress - 3, 0, 100);
      return 'Kamu beristirahat di rumah. Di media sosial, foto antrean fans yang kecewa beredar luas.';
    },
  },
  {
    id: 'fan_tattoo',
    cooldown: 60,
    weight: (c) => (atClub(c) && ((c.career.social?.followers ?? 0) >= 8000 || (c.career.rel.fans[c.club!.id] ?? 0) >= 45) ? 0.3 : 0),
    create: (c) => ({
      from: 'Media sosial',
      title: 'Fans menato wajahmu',
      body: `Seorang fans ${c.club!.name} mengunggah foto tato besar wajahmu di punggungnya. Unggahannya viral.`,
      eventId: 'fan_tattoo',
      choices: [
        { label: 'Undang dia ke tempat latihan', hint: 'Momen yang tidak akan dia lupakan' },
        { label: 'Bagikan ulang dengan komentar lucu', hint: 'Media sosialmu ramai' },
        { label: 'Abaikan saja', hint: '' },
      ],
    }),
    resolve: (c, choice) => {
      const id = c.club?.id;
      if (choice === 0) {
        addFans(c.career, id, 4);
        addMedia(c.career, 2);
        return 'Dia datang ke tempat latihan dan kamu menandatangani jersey untuknya. Kamu juga menunjuk tatonya: "Hidungku tidak sebesar itu!" Semua tertawa.';
      }
      if (choice === 1) {
        if (c.career.social) c.career.social.followers = Math.round(c.career.social.followers * 1.04 + 100);
        addFans(c.career, id, 2);
        return '"Semoga mainku minggu depan tidak bikin kamu menyesal 😂" Unggahanmu disukai ratusan ribu orang.';
      }
      return 'Kamu tidak menanggapi. Fans itu tetap bangga dengan tatonya.';
    },
  },
  {
    id: 'fan_away_trip',
    cooldown: 26,
    weight: (c) => (atClub(c) && (c.career.rel.fans[c.club!.id] ?? 0) >= 15 ? 0.35 : 0),
    create: (c) => {
      const cost = Math.round(1200 * c.econ);
      return {
        from: ultrasName(c.club!),
        title: 'Fans menempuh ratusan kilometer untuk laga tandang',
        body: `Sekelompok kecil fans ${c.club!.name} naik bus semalaman untuk mendukung tim di laga tandang. Mereka berdiri di sudut tribun tamu sepanjang laga.`,
        eventId: 'fan_away_trip',
        data: { cost },
        choices: [
          { label: 'Hampiri tribun tamu dan berikan jersey-mu', hint: 'Momen manis' },
          { label: `Bayari bus pulang mereka (${eur(cost)})`, hint: 'Fans sangat terharu' },
          { label: 'Tepuk tangan dari tengah lapangan', hint: '' },
        ],
      };
    },
    resolve: (c, choice, msg) => {
      const id = c.club?.id;
      if (choice === 0) {
        addFans(c.career, id, 3);
        return 'Kamu berlari ke tribun tamu dan melempar jersey-mu. Seorang anak kecil yang menangkapnya tidak berhenti melompat.';
      }
      if (choice === 1) {
        c.career.money = Math.round((c.career.money - Number(msg.data?.cost ?? 0)) * 100) / 100;
        addFans(c.career, id, 6);
        addMedia(c.career, 2);
        const fb = fanbaseOf(c.career);
        fb.banners.unshift({ date: c.career.currentDate, text: `Terima kasih ${nickOf(c.player)}, kamu salah satu dari kami`, mood: 1, clubId: id ?? '' });
        if (fb.banners.length > 12) fb.banners.length = 12;
        return 'Kabar bahwa kamu membayari bus pulang mereka cepat menyebar. Ultras memasang spanduk terima kasih di laga kandang berikutnya.';
      }
      addFans(c.career, id, 1);
      return 'Kamu bertepuk tangan ke arah mereka. Mereka membalas dengan nyanyian yang lebih keras.';
    },
  },
];
