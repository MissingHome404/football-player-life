// Kondisi laga & laporan pelatih (v0.61).
// - Ketajaman laga: naik dengan menit bertanding, turun kalau lama tidak main atau cedera. Pemain
//   yang belum tajam salah ambil keputusan dan sentuhan pertamanya kurang bersih, dan manajer lebih
//   jarang memainkannya.
// - Beban laga: menit dalam 3 minggu terakhir. Jadwal padat (liga + piala + benua + timnas)
//   menumpuk kelelahan: stamina turun, risiko cedera naik, manajer mulai merotasi.
// - Laporan bulanan pelatih: nilai latihan, perkembangan atribut, menit, kondisi, kekuatan &
//   kelemahan dibanding rekan seposisi, perkiraan potensi (makin bagus pelatihnya makin akurat),
//   dan saran latihan.

import type { Career, CoachReport, Club, MatchRecord, Player, TrainingFocus, World } from '../types';
import type { EAttrs } from './engine';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { fullName } from '../gen/names';
import { POSITION_WEIGHTS, MENTAL, PHYSICAL, TECHNICAL, GOALKEEPING } from '../data/attributes';
import { getAttr, trainingQuality } from './training';
import { groupOf } from './match';
import { squadOf } from './season';

export const SHARP_DEFAULT = 60;
export const REPORT_LIMIT = 12;

export const sharpOf = (c: Career) => c.sharpness ?? SHARP_DEFAULT;

export const SHARP_LABEL = (v: number) => (v >= 85 ? 'Sangat tajam' : v >= 70 ? 'Tajam' : v >= 50 ? 'Cukup' : v >= 30 ? 'Kurang tajam' : 'Karatan');

/** Beban laga: jumlah "laga penuh" (menit/90) dalam 21 hari terakhir */
export function matchLoad(career: Career, date = career.currentDate): number {
  const since = addDays(date, -21);
  const mins = career.matches.filter((m) => m.date > since && m.date <= date && m.comp !== 'Amatir').reduce((s, m) => s + m.minutes, 0);
  return Math.round((mins / 90) * 10) / 10;
}

export const LOAD_LABEL = (v: number) => (v > 5 ? 'Sangat padat' : v > 4 ? 'Padat' : v >= 1.5 ? 'Normal' : 'Ringan');

/** Kelelahan menumpuk dari jadwal padat: 0 (tidak ada) .. ~1 (parah) */
export const fatigueOf = (career: Career) => clamp((matchLoad(career) - 4) / 2.5, 0, 1.2);

/** Pengali risiko cedera dari kelelahan menumpuk */
export const loadInjuryFactor = (career: Career) => 1 + fatigueOf(career) * 0.5;

/**
 * Atribut mesin pemain kita disesuaikan dengan ketajaman & kelelahan. Ketajaman 75 = netral;
 * makin rendah, keputusan & sentuhan pertama makin buruk. Kelelahan menumpuk menurunkan stamina.
 */
export function applyCondition(a: EAttrs, career: Career) {
  const s = clamp((sharpOf(career) - 75) / 75, -1, 0.2);
  a.dec += 2 * s;
  a.ft += 2 * s;
  a.tec += s;
  a.cmp += s;
  a.ant += s;
  if (s < 0) a.sta *= 1 + 0.08 * s;
  const f = fatigueOf(career);
  if (f > 0) {
    a.sta *= 1 - 0.06 * f;
    a.acc *= 1 - 0.02 * f;
  }
}

/** Geser rating laga amatir/simulasi sedikit menurut ketajaman */
export const sharpRating = (career: Career) => clamp((sharpOf(career) - 70) / 250, -0.25, 0.08);

/** Seleksi pemain: manajer ragu memainkan pemain yang belum tajam atau sedang kelelahan */
export function conditionSelection(career: Career): number {
  const s = sharpOf(career);
  let v = s < 60 ? -(60 - s) / 6 : 0;
  const f = fatigueOf(career);
  if (f > 0.4) v -= 4 * f;
  return v;
}

/** Bulan pramusim klubmu (sebulan sebelum liga mulai): laga uji coba menjaga ketajaman */
function preseason(world: World, p: Player, date: string): boolean {
  const club = p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
  const league = club ? world.leagues.find((l) => l.id === club.leagueId) : undefined;
  if (!league) return false;
  const m = Number(date.slice(5, 7));
  return m === (league.seasonStartMonth === 1 ? 12 : league.seasonStartMonth - 1);
}

/** Perbarui ketajaman setelah laga minggu ini */
export function conditionWeek(o: { world: World; career: Career; player: Player; games: MatchRecord[]; notes: string[] }) {
  const { world, career, player: p, games, notes } = o;
  const before = sharpOf(career);
  const loadBefore = matchLoad(career, addDays(career.currentDate, -7));
  const mins = games.reduce((s, m) => s + m.minutes * (m.comp === 'Amatir' ? 0.6 : 1), 0);
  let d: number;
  // bermain: mendekati 100, tapi tetap ada penurunan mingguan (pemain inti reguler ≈90-96, pengganti ≈80)
  if (mins > 0) d = Math.min(1.6, mins / 90) * (100 - before) * 0.3 - 2;
  // cedera: turun cepat ke ~10
  else if (career.injury) d = -Math.max(2, (before - 10) * 0.15);
  else if (preseason(world, p, career.currentDate)) d = 3;
  // tanpa menit: pelan-pelan turun ke ~30 (latihan & laga tim cadangan menahan sebagian)
  else d = -Math.max(0, (before - 30) * (career.plan.intensity === 'berat' ? 0.08 : career.plan.intensity === 'ringan' ? 0.16 : 0.12));
  const v = clamp(Math.round(before + d), 5, 100);
  career.sharpness = v;
  if (before >= 50 && v < 50) notes.push('⚡ Ketajaman lagamu menurun karena jarang bermain.');
  else if (before < 70 && v >= 70) notes.push('⚡ Ketajaman lagamu sudah kembali!');
  const load = matchLoad(career);
  if (loadBefore <= 4 && load > 4) notes.push(`🥵 Jadwalmu padat (${load.toFixed(1)} laga penuh dalam 3 minggu). Kelelahan menumpuk dan risiko cedera naik.`);
}

// ---------------------------------------------------------------------------
// Laporan bulanan pelatih

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Kumpulkan perubahan atribut dari latihan minggu ini untuk laporan bulan ini */
export function noteMonthAttrs(career: Career, changes: Record<string, number>) {
  const m = (career.monthAttrs ??= {});
  for (const [k, v] of Object.entries(changes)) if (v) m[k] = Math.round(((m[k] ?? 0) + v) * 100) / 100;
}

type Area = 'technical' | 'mental' | 'physical' | 'goalkeeping';
const AREA_OF: Record<string, Area> = {};
for (const a of TECHNICAL) AREA_OF[a] = 'technical';
for (const a of MENTAL) AREA_OF[a] = 'mental';
for (const a of PHYSICAL) AREA_OF[a] = 'physical';
for (const a of GOALKEEPING) AREA_OF[a] = 'goalkeeping';
const FOCUS_OF: Record<Area, TrainingFocus> = { technical: 'teknik', mental: 'mental', physical: 'fisik', goalkeeping: 'teknik' };
const FOCUS_LABEL: Record<TrainingFocus, string> = {
  seimbang: 'seimbang',
  teknik: 'teknik',
  mental: 'mental',
  fisik: 'fisik',
  peran: 'peran',
  taktik: 'taktik',
  istirahat: 'istirahat',
};

/** Atribut penting untuk posisinya dibanding rata-rata rekan seposisi di skuad */
function compare(world: World, p: Player): { strengths: string[]; weaknesses: string[] } {
  const w = POSITION_WEIGHTS[p.mainPosition];
  const keys = Object.entries(w)
    .filter(([, v]) => (v ?? 0) >= 3)
    .map(([k]) => k);
  const g = groupOf(p.mainPosition);
  const mates = p.contract ? squadOf(world, p.contract.clubId).filter((q) => !q.isUser && q.isYouth === p.isYouth && groupOf(q.mainPosition) === g) : [];
  const diffs = keys.map((k) => {
    const avg = mates.length ? mates.reduce((s, q) => s + getAttr(q, k), 0) / mates.length : 10;
    return [k, getAttr(p, k) - avg] as const;
  });
  diffs.sort((a, b) => b[1] - a[1]);
  return {
    strengths: diffs.filter(([, d]) => d >= 1).slice(0, 3).map(([k]) => k),
    weaknesses: diffs.filter(([, d]) => d <= -1).slice(-3).reverse().map(([k]) => k),
  };
}

/** Perkiraan potensi (PA) oleh pelatih: makin bagus kualitas latihan & pelatih pribadi, makin sempit */
export function potentialGuess(career: Career, p: Player, quality: number, seed: string): [number, number] {
  const coach = Math.max(...Object.values(career.plan.coaches).map((x) => Number(x) || 0));
  const err = clamp(34 - quality * 5 - coach * 3, 6, 30);
  const rng = new Rng(seed);
  const mid = p.pa + rng.normal(0, err / 4);
  const lo = Math.max(p.ca, Math.round(mid - err / 2));
  const hi = Math.min(200, Math.max(lo + 6, Math.round(mid + err / 2)));
  return [lo, hi];
}

function coachName(world: World, club: Club | undefined, p: Player): string {
  if (!club) return 'Pelatih tim';
  const st = world.staff.find((x) => x.id === club.managerId);
  if (p.isYouth) return `Pelatih akademi ${club.name}`;
  return st ? `${fullName(st)} (manajer ${club.name})` : `Pelatih ${club.name}`;
}

/** Buat laporan bulan `ym` (dipanggil di minggu pertama bulan berikutnya) */
export function makeReport(world: World, career: Career, p: Player, ym: string): CoachReport {
  const club = p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
  const inMonth = (d: string) => d.slice(0, 7) === ym;
  const logs = (career.trainingLog ?? []).filter((e) => inMonth(e.date));
  const train = logs.length ? Math.round((logs.reduce((s, e) => s + e.rating, 0) / logs.length) * 10) / 10 : null;
  const older = (career.trainingLog ?? []).find((e) => e.date.slice(0, 7) < ym);
  const caFrom = older?.ca ?? logs[logs.length - 1]?.ca ?? p.ca;
  const games = career.matches.filter((m) => inMonth(m.date));
  const played = games.filter((m) => m.minutes > 0);
  const minutes = played.reduce((s, m) => s + m.minutes, 0);
  const rated = played.filter((m) => m.rating !== undefined);
  const rating = rated.length ? Math.round((rated.reduce((s, m) => s + (m.rating ?? 0), 0) / rated.length) * 100) / 100 : null;
  const attrs = Object.entries(career.monthAttrs ?? {})
    .filter(([, v]) => Math.abs(v) >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k, v]) => [k, Math.round(v)] as [string, number])
    .filter(([, v]) => v !== 0);
  const { strengths, weaknesses } = compare(world, p);
  const quality = trainingQuality(career, p, club);
  const potential = potentialGuess(career, p, quality, `${career.characterSeed}:pot:${ym}`);

  // nilai: latihan + perkembangan + laga
  let score = (train ?? 6.5) - 6.5;
  score += clamp((p.ca - caFrom) / 2, -1, 1.5);
  if (rating !== null) score += (rating - 6.6) * 0.8;
  const grade: CoachReport['grade'] = score >= 1.4 ? 'A' : score >= 0.6 ? 'B' : score >= -0.2 ? 'C' : score >= -0.9 ? 'D' : 'E';

  const advice: string[] = [];
  const sharp = sharpOf(career);
  const load = matchLoad(career);
  if (career.injury) advice.push('Fokus pulih dulu. Jangan buru-buru kembali, risiko kambuh tinggi.');
  else if (career.fitness < 55) advice.push('Kebugaranmu rendah. Kurangi intensitas latihan seminggu dua minggu.');
  if (!career.injury && load > 4.5) advice.push('Jadwalmu terlalu padat. Minggu ringan atau istirahat akan mencegah cedera.');
  if (!career.injury && sharp < 50 && !p.isYouth) advice.push(p.contract ? 'Kamu butuh menit bermain untuk kembali tajam. Bicarakan dengan manajer, atau pertimbangkan pinjaman.' : 'Cari klub supaya bisa bertanding lagi. Ketajamanmu terus turun.');
  if (weaknesses.length) {
    const areas = weaknesses.map((k) => AREA_OF[k]);
    const top = (['technical', 'mental', 'physical', 'goalkeeping'] as Area[]).sort((a, b) => areas.filter((x) => x === b).length - areas.filter((x) => x === a).length)[0];
    const focus = FOCUS_OF[top];
    if (career.plan.focus !== focus) advice.push(`Kelemahan utamamu ada di ${weaknesses.join(', ')}. Coba fokus latihan ${FOCUS_LABEL[focus]}.`);
    else advice.push(`Fokus latihan ${FOCUS_LABEL[focus]} sudah tepat untuk memperbaiki ${weaknesses.join(', ')}. Teruskan.`);
  }
  if (rating !== null && played.length >= 2 && rating < 6.4) advice.push(`Penampilanmu di laga belum meyakinkan (rating ${rating.toFixed(2)}). Fokus ke hal sederhana dulu untuk membangun kepercayaan diri.`);
  if (train !== null && train < 6.3) advice.push('Nilai latihanmu bulan ini kurang. Profesionalisme di latihan dilihat manajer.');
  if (!advice.length) advice.push('Pertahankan. Kamu di jalur yang benar.');

  return {
    month: ym,
    date: career.currentDate,
    coach: coachName(world, club, p),
    grade,
    train,
    ca: [caFrom, p.ca],
    attrs,
    apps: played.length,
    minutes,
    rating,
    sharp,
    fitness: career.fitness,
    load,
    strengths,
    weaknesses,
    potential,
    advice: advice.slice(0, 3),
  };
}

const GRADE_TEXT: Record<CoachReport['grade'], string> = {
  A: 'Bulan yang luar biasa.',
  B: 'Bulan yang bagus.',
  C: 'Bulan yang biasa saja.',
  D: 'Bulan yang kurang memuaskan.',
  E: 'Bulan yang buruk.',
};

/** Minggu pertama tiap bulan: laporan pelatih untuk bulan sebelumnya */
export function reportWeek(o: { world: World; career: Career; player: Player; notes: string[] }) {
  const { world, career, player: p, notes } = o;
  if (career.retired) return;
  const ym = career.currentDate.slice(0, 7);
  if (!career.reportMonth) {
    career.reportMonth = ym;
    return;
  }
  if (career.reportMonth === ym) return;
  const prevMonth = career.reportMonth;
  career.reportMonth = ym;
  const r = makeReport(world, career, p, prevMonth);
  career.monthAttrs = {};
  const list = (career.coachReports ??= []);
  list.unshift(r);
  list.length = Math.min(list.length, REPORT_LIMIT);
  const caText = r.ca[1] > r.ca[0] ? `naik ${r.ca[1] - r.ca[0]} poin` : r.ca[1] < r.ca[0] ? `turun ${r.ca[0] - r.ca[1]} poin` : 'stabil';
  career.inbox.unshift({
    id: `report-${prevMonth}`,
    date: career.currentDate,
    from: r.coach,
    title: `Laporan pelatih: ${monthName(prevMonth)} (nilai ${r.grade})`,
    body: `${GRADE_TEXT[r.grade]} ${r.train !== null ? `Nilai latihan rata-rata ${r.train.toFixed(1)}. ` : ''}Kemampuan ${caText}. ${r.apps ? `${r.apps} laga, ${r.minutes} menit${r.rating !== null ? `, rating ${r.rating.toFixed(2)}` : ''}. ` : 'Tidak ada menit bermain. '}${r.advice[0]} Detail lengkap ada di halaman Latihan.`,
  });
  notes.push(`📋 Laporan pelatih bulan ${monthName(prevMonth)}: nilai ${r.grade}.`);
}
