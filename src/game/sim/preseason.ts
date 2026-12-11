// Pra-musim (v0.66): kamp latihan dengan pilihan fokus, tur ke luar negeri untuk klub besar,
// laga uji coba (tercatat di riwayat laga, menjaga ketajaman), dan kesan manajer dari
// penampilanmu sebelum liga dimulai.

import type { Career, Club, MatchRecord, Player, PreseasonState, World } from '../types';
import type { EventDef } from './events';
import { COUNTRY_BY_ID } from '../data/countries';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { clubStrengths } from './season';
import { addFans, addManager, addMate } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';
import { addMoment } from './moments';
import { clubKey, learnTactic } from './understanding';

type Preseason = PreseasonState;

const CAMPS: Record<string, string[]> = {
  UEFA: ['Austria', 'Swiss', 'Marbella, Spanyol', 'Algarve, Portugal', 'Bavaria, Jerman', 'Slovenia'],
  AFC: ['Antalya, Turki', 'Bali', 'Chiang Mai, Thailand', 'Okinawa, Jepang', 'Johor, Malaysia', 'Dubai'],
};
const TOURS: Record<string, string[]> = {
  UEFA: ['Asia', 'Amerika Serikat', 'Australia', 'Jepang & Korea'],
  AFC: ['Eropa', 'Australia', 'Timur Tengah'],
};
const LOCAL = ['Tim Selekta Kota', 'Akademi Lokal', 'Tim Divisi Bawah', 'Klub Amatir Daerah'];
/** berapa hari sebelum laga liga pertama pra-musim dimulai */
export const PRE_DAYS = 42;

const MIN_FOR = (i: number, n: number, starter: boolean) => {
  // laga awal: semua dapat menit sedikit; mendekati liga, pemain inti main lebih lama
  const late = i >= n - 2;
  return starter ? (late ? 75 : 45 + i * 10) : late ? 30 : 45;
};

function poisson(rng: Rng, l: number): number {
  const L = Math.exp(-Math.max(0.1, l));
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng.float(0, 1);
  } while (p > L && k < 10);
  return k - 1;
}

/** Pra-musim klubmu yang sedang berjalan (atau null) */
export function preseasonOf(world: World, p: Player, date: string): { club: Club; label: string; first: string } | null {
  if (!p.contract || p.isYouth) return null;
  const club = world.clubs.find((c) => c.id === p.contract!.clubId);
  const season = club ? world.seasons[club.leagueId] : undefined;
  if (!club || !season) return null;
  if (date >= season.startDate || addDays(season.startDate, -PRE_DAYS) > date) return null;
  return { club, label: season.label, first: season.startDate };
}

/** Siapkan & mainkan pra-musim; mengembalikan laga uji coba minggu ini (untuk ketajaman) */
export function preseasonWeek(o: { world: World; career: Career; player: Player; to: string; notes: string[] }): MatchRecord[] {
  const { world, career, player: p, to, notes } = o;
  if (career.retired) return [];
  const pre = career.preseason;
  const now = preseasonOf(world, p, career.currentDate);

  // akhir pra-musim: kesan manajer dari laga uji coba
  if (pre && !pre.done && (!now || now.label !== pre.season || to > pre.first)) {
    pre.done = true;
    const ms = career.matches.filter((m) => m.comp === 'Uji coba' && m.season === pre.season && m.minutes > 0 && m.rating !== undefined);
    if (ms.length >= 2 && pre.clubId === p.contract?.clubId) {
      const avg = ms.reduce((a, m) => a + m.rating!, 0) / ms.length;
      const goals = ms.reduce((a, m) => a + m.goals, 0);
      const rng = new Rng(`${career.characterSeed}:pre-end:${pre.season}`);
      const nick = nickOf(p);
      const club = world.clubs.find((c) => c.id === pre.clubId);
      if (avg >= 7.2) {
        addManager(career, 6);
        addConfidence(career, 3);
        addNews(career, { kind: 'match', source: paper(rng), me: true, tone: 1, title: `${nick} bersinar di pra-musim`, body: `${nick} tampil mengesankan sepanjang pra-musim ${club?.name ?? ''} (rata-rata rating ${avg.toFixed(1)}, ${goals} gol). Manajer punya pilihan menarik untuk laga pembuka.`, fans: comments(rng, 3, [['good', 1, club]], { nick, rating: avg.toFixed(1) }, hypeOf(career, p)) });
        notes.push(`🌞 Pra-musim yang hebat (rating ${avg.toFixed(1)}). Manajer terkesan.`);
      } else if (avg <= 6.3) {
        addManager(career, -3);
        notes.push(`🌧️ Pra-musim yang kurang meyakinkan (rating ${avg.toFixed(1)}). Kamu harus membuktikan diri di laga resmi.`);
      } else {
        notes.push(`Pra-musim selesai: ${ms.length} laga uji coba, rata-rata rating ${avg.toFixed(1)}, ${goals} gol.`);
      }
    }
  }
  if (!now) return [];

  // mulai pra-musim baru: kamp, tur (klub besar), jadwal uji coba
  if (!pre || pre.season !== now.label || pre.clubId !== now.club.id) {
    career.preseason = plan(world, career, p, now.club, now.label, now.first);
  }
  const ps = career.preseason!;
  if (ps.done) return [];

  // laga uji coba minggu ini
  const out: MatchRecord[] = [];
  const t = world.intl?.tournament;
  const onDuty = !!t && !t.champion && career.intl?.called === 'senior' && career.intl.calledFor === t.id;
  const due = ps.fixtures.filter((f) => f.date >= career.currentDate && f.date < to);
  if (!due.length || onDuty) return out;
  const club = world.clubs.find((c) => c.id === ps.clubId)!;
  const str = clubStrengths(world);
  const ours = str.get(club.id)?.senior ?? 100;
  const starter = p.contract?.role === 'Inti' || p.ca >= ours;
  for (const f of due) {
    const i = ps.fixtures.indexOf(f);
    const rng = new Rng(`${career.characterSeed}:friendly:${f.date}`);
    const theirs = f.oppId ? (str.get(f.oppId)?.senior ?? ours - 10) : ours - 25;
    const diff = (ours - theirs) / 18;
    const s: [number, number] = [poisson(rng, 1.5 + diff * 0.5), poisson(rng, 1.1 - diff * 0.4)];
    const mins = career.injury ? 0 : MIN_FOR(i, ps.fixtures.length, starter);
    let goals = 0;
    let assists = 0;
    let rating: number | undefined;
    if (mins > 0) {
      const att = { ST: 0.45, AMC: 0.3, AML: 0.3, AMR: 0.3, ML: 0.18, MR: 0.18, MC: 0.12, DM: 0.06 }[p.mainPosition as string] ?? 0.04;
      const q = clamp(0.6 + (p.ca - ours) / 60, 0.3, 1.6);
      for (let k = 0; k < s[0]; k++) {
        if (rng.chance(att * q * (mins / 90) * 1.4)) goals++;
        else if (rng.chance(0.18 * q * (mins / 90))) assists++;
      }
      rating = clamp(Math.round((6.8 + clamp((p.ca - ours) / 70, -0.6, 0.6) + rng.normal(0, 0.45) + goals * 0.6 + assists * 0.35 + (s[0] - s[1] >= 2 ? 0.3 : s[0] > s[1] ? 0.15 : s[0] < s[1] ? -0.2 : 0)) * 10) / 10, 4.5, 9.8);
    }
    out.push({
      date: f.date,
      comp: 'Uji coba',
      season: ps.season,
      team: club.name,
      opponent: f.opp,
      ...(f.oppId ? { opponentId: f.oppId } : {}),
      home: f.home,
      score: s,
      status: career.injury ? 'Cedera' : mins > 0 ? 'Inti' : 'Cadangan',
      minutes: mins,
      ...(rating !== undefined ? { rating } : {}),
      goals,
      assists,
      stage: f.abroad && ps.tour ? `Tur ${ps.tour}` : 'Laga uji coba',
    });
  }
  for (const m of out) career.matches.unshift(m);
  career.matches.sort((a, b) => b.date.localeCompare(a.date));
  if (career.matches.length > 30) career.matches.length = 30;
  return out;
}

function plan(world: World, career: Career, p: Player, club: Club, label: string, first: string): Preseason {
  const rng = new Rng(`${career.characterSeed}:pre:${label}:${club.id}`);
  const conf = COUNTRY_BY_ID[club.countryId]?.confederation === 'AFC' ? 'AFC' : 'UEFA';
  const camp = rng.pick(CAMPS[conf]);
  const top = club.reputation >= 72 || (world.leagues.find((l) => l.id === club.leagueId)?.division === 1 && club.reputation >= 66 && rng.chance(0.5));
  const tour = top ? rng.pick(TOURS[conf]) : undefined;
  // Sabtu-Sabtu sebelum laga liga pertama (paling awal hari ini)
  const dates: string[] = [];
  for (let d = addDays(first, -7); dates.length < 5 && d > career.currentDate; d = addDays(d, -7)) dates.unshift(d);
  const n = Math.min(dates.length, tour ? 5 : 4);
  const use = dates.slice(dates.length - n);
  const big = world.clubs.filter((c) => c.id !== club.id && c.reputation >= 60 && c.countryId !== club.countryId);
  const local = world.clubs.filter((c) => c.countryId === club.countryId && c.id !== club.id && c.reputation < club.reputation);
  const fixtures: Preseason['fixtures'] = use.map((date, i) => {
    const abroad = !!tour && i >= 1 && i <= 3;
    if (abroad && big.length) {
      const opp = rng.pick(big);
      return { date, opp: opp.name, oppId: opp.id, home: false, abroad: true };
    }
    if (i === 0 || !local.length) return { date, opp: rng.pick(LOCAL), home: rng.chance(0.5) };
    const opp = rng.pick(local);
    return { date, opp: opp.name, oppId: opp.id, home: rng.chance(0.5) };
  });

  // pesan kamp latihan (pilih fokus)
  career.inbox.unshift({
    id: `pre-camp-${label}-${club.id}`,
    date: career.currentDate,
    from: `${club.name} · Pra-musim`,
    title: `Kamp pra-musim di ${camp}`,
    body: `Skuad ${club.name} berangkat ke ${camp} untuk kamp pra-musim. ${fixtures.length} laga uji coba sudah dijadwalkan sebelum liga dimulai${tour ? `, termasuk tur ke ${tour}` : ''}. Apa fokusmu di kamp ini?`,
    eventId: 'pre_camp',
    data: { clubId: club.id },
    choices: [
      { label: 'Fisik dan kebugaran', hint: 'Kebugaran & ketajaman naik' },
      { label: 'Memahami taktik pelatih', hint: 'Pemahaman taktik naik' },
      { label: 'Akrab dengan rekan setim', hint: 'Hubungan di ruang ganti membaik' },
    ],
  });
  if (tour) {
    const nick = nickOf(p);
    addNews(career, { kind: 'league', source: paper(rng), title: `${club.name} umumkan tur pra-musim ke ${tour}`, body: `${club.name} akan menjalani ${fixtures.filter((f) => f.abroad).length} laga di ${tour}. Fans di sana sudah menantikan ${nick} dan kawan-kawan.`, tone: 1 });
    career.inbox.unshift({
      id: `pre-tour-${label}-${club.id}`,
      date: career.currentDate,
      from: `${club.name} · Tur ${tour}`,
      title: `Tur pra-musim ke ${tour}`,
      body: `Ribuan fans menyambut skuad ${club.name} di bandara. Panitia tur dan sponsor meminta beberapa pemain hadir di acara fans. Kamu ikut?`,
      eventId: 'pre_tour',
      data: { clubId: club.id, tour },
      choices: [
        { label: 'Ikut acara fans & sponsor', hint: 'Follower & fans naik, sedikit lelah' },
        { label: 'Fokus latihan & istirahat', hint: 'Manajer senang, badan segar' },
      ],
    });
    addMoment(career, { key: `tour:${label}:${club.id}`, date: career.currentDate, kind: 'tour', title: `Tur pra-musim ke ${tour}`, text: `Bersama ${club.name}`, team: club.name });
  }
  return { season: label, clubId: club.id, first, camp, ...(tour ? { tour } : {}), fixtures };
}

export const PRESEASON_EVENTS: EventDef[] = [
  {
    id: 'pre_camp',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Pra-musim', title: 'Kamp pra-musim', body: '' }),
    resolve: (c, choice) => {
      const k = c.career;
      if (choice === 0) {
        k.fitness = clamp(k.fitness + 8, 0, 100);
        k.sharpness = clamp((k.sharpness ?? 60) + 6, 5, 100);
        k.stress = clamp(k.stress + 1, 0, 100);
        return 'Lari bukit, latihan beban, dan sesi ganda setiap hari. Badanmu siap untuk musim baru.';
      }
      if (choice === 1) {
        const lvl = c.club ? learnTactic(k, clubKey(c.club), c.player, 0.12) : null;
        addManager(k, 2);
        return `Kamu menghabiskan waktu ekstra di ruang video bersama staf pelatih.${lvl ? ` ${lvl}` : ' Pola main tim makin kamu pahami.'}`;
      }
      addMate(k, 'sahabat', 4);
      addMate(k, 'mentor', 2);
      k.stress = clamp(k.stress - 3, 0, 100);
      return 'Makan malam bersama, turnamen kartu, dan obrolan sampai larut. Ruang ganti terasa makin kompak.';
    },
  },
  {
    id: 'pre_tour',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Pra-musim', title: 'Tur pra-musim', body: '' }),
    resolve: (c, choice, msg) => {
      const k = c.career;
      if (choice === 0) {
        if (k.social) k.social.followers = Math.round(k.social.followers * 1.04);
        addFans(k, String(msg.data?.clubId ?? ''), 3);
        k.fitness = clamp(k.fitness - 3, 0, 100);
        return `Kamu menandatangani ratusan jersey dan berfoto dengan fans di ${msg.data?.tour ?? 'tur'}. Namamu makin dikenal di luar negeri.`;
      }
      addManager(k, 2);
      k.fitness = clamp(k.fitness + 3, 0, 100);
      return 'Kamu memilih latihan tambahan dan tidur cukup. Manajer menghargai fokusmu.';
    },
  },
];
