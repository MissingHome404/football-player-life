// Target musim dari manajer: tiap musim liga (atau saat bergabung dengan klub baru) manajer memberi
// 3-4 target pribadi sesuai posisi, peran di skuad, dan kekuatan klub. Progresnya bisa dilihat kapan
// saja; di tengah musim manajer memberi evaluasi singkat, dan di akhir musim target dinilai:
// hubungan dengan manajer, bonus, stres, dan status di skuad (Pelapis -> Rotasi -> Inti) bisa berubah.

import type { Career, LeagueSeason, Player, SeasonTarget, SeasonTargets, SquadRole, World } from '../types';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { fullName } from '../gen/names';
import { ASSIST_W, GOAL_W, groupOf } from './match';
import { clubStrengths, lastPlayedRound, roundDate, standings } from './season';
import { payBonus } from './bonus';
import { addNews, nickOf, paper } from './news';

const ROLE_APPS: Record<SquadRole, number> = { Inti: 0.72, Rotasi: 0.45, Pelapis: 0.22, 'Pemain muda': 0.12 };
const ROLE_RATING: Record<SquadRole, number> = { Inti: 6.9, Rotasi: 6.75, Pelapis: 6.6, 'Pemain muda': 6.5 };
const PROMOTE: Partial<Record<SquadRole, SquadRole>> = { 'Pemain muda': 'Rotasi', Pelapis: 'Rotasi', Rotasi: 'Inti' };

/** Statistik liga musim ini di klub ini */
function leagueRows(career: Career, t: SeasonTargets) {
  const rows = career.stats.filter((x) => x.season === t.season && x.comp === 'Liga' && x.clubId === t.clubId);
  const sum = (k: 'apps' | 'starts' | 'goals' | 'assists' | 'cleanSheets' | 'ratingSum' | 'red') => rows.reduce((a, x) => a + (x[k] ?? 0), 0);
  return { apps: sum('apps'), starts: sum('starts'), goals: sum('goals'), assists: sum('assists'), cs: sum('cleanSheets'), ratingSum: sum('ratingSum'), red: sum('red') };
}

/** Nilai saat ini untuk satu target (posisi klasemen untuk 'finish') */
export function targetValue(world: World, career: Career, t: SeasonTargets, item: SeasonTarget): number {
  const r = leagueRows(career, t);
  switch (item.kind) {
    case 'apps':
      return r.apps;
    case 'goals':
      return r.goals;
    case 'assists':
      return r.assists;
    case 'cs':
      return r.cs;
    case 'rating':
      return r.apps ? Math.round((r.ratingSum / r.apps) * 100) / 100 : 0;
    case 'discipline':
      return r.red;
    case 'finish': {
      const s = world.seasons[t.leagueId];
      if (!s || s.label !== t.season) return t.final?.finish ?? 0;
      return standings(s).findIndex((x) => x.clubId === t.clubId) + 1;
    }
  }
}

/** Target tercapai? (posisi & kartu merah: makin kecil makin baik; rating butuh minimal 5 laga) */
export function targetMet(world: World, career: Career, t: SeasonTargets, item: SeasonTarget): boolean {
  const v = targetValue(world, career, t, item);
  if (item.kind === 'finish') return v > 0 && v <= item.value;
  if (item.kind === 'discipline') return v <= item.value;
  if (item.kind === 'rating') return leagueRows(career, t).apps >= 5 && v >= item.value;
  return v >= item.value;
}

/** Teks progres, mis. "7 / 12" atau "posisi 3 (target 4 besar)" */
export function targetProgressText(world: World, career: Career, t: SeasonTargets, item: SeasonTarget): string {
  const v = targetValue(world, career, t, item);
  if (item.kind === 'finish') return v ? `posisi ${v}` : 'belum mulai';
  if (item.kind === 'rating') return v ? v.toFixed(2) : '-';
  if (item.kind === 'discipline') return `${v} kartu merah`;
  return `${v} / ${item.value}`;
}

/** 0..1 untuk bar progres */
export function targetFraction(world: World, career: Career, t: SeasonTargets, item: SeasonTarget): number {
  const v = targetValue(world, career, t, item);
  if (item.kind === 'finish') return v ? clamp(1 - (v - item.value) / 6, 0, 1) : 0;
  if (item.kind === 'discipline') return v <= item.value ? 1 : 0;
  if (item.kind === 'rating') return v ? clamp((v - 6) / (item.value - 6), 0, 1) : 0;
  return item.value ? clamp(v / item.value, 0, 1) : 1;
}

/** Susun target musim untuk pemain di klubnya. `share` = porsi musim yang tersisa (0..1). */
export function makeTargets(world: World, career: Career, p: Player, s: LeagueSeason, share: number): SeasonTargets | null {
  if (!p.contract || p.isYouth) return null;
  const club = world.clubs.find((c) => c.id === p.contract!.clubId);
  const league = club && world.leagues.find((l) => l.id === club.leagueId);
  if (!club || !league) return null;
  const role = p.contract.role;
  const games = Math.max(1, Math.round(s.rounds.length * share));
  const apps = Math.max(2, Math.round(games * ROLE_APPS[role]));
  const str = clubStrengths(world);
  const order = [...s.clubs].sort((a, b) => (str.get(b)?.senior ?? 0) - (str.get(a)?.senior ?? 0));
  const rank = Math.max(1, order.indexOf(club.id) + 1);
  // klub kuat mencetak lebih banyak gol & kebobolan lebih sedikit
  const quality = 1.3 - (0.55 * (rank - 1)) / Math.max(1, s.clubs.length - 1);
  const mine = str.get(club.id)?.senior ?? p.ca;
  const rel = clamp(p.ca / Math.max(1, mine), 0.75, 1.35);
  const items: SeasonTarget[] = [{ kind: 'apps', value: apps, label: `Main minimal ${apps} laga liga` }];
  const group = groupOf(p.mainPosition);
  const teamGoals = 1.4 * quality;
  const goals = Math.round(apps * GOAL_W[p.mainPosition] * teamGoals * rel * 0.9);
  const assists = Math.round(apps * ASSIST_W[p.mainPosition] * teamGoals * rel * 0.9);
  const cs = Math.round(apps * clamp(0.1 + 0.25 * (quality - 0.75) / 0.55, 0.08, 0.4));
  if (group === 'ATT' && goals >= 2) items.push({ kind: 'goals', value: goals, label: `Cetak ${goals} gol liga` });
  if ((group === 'MID' || (group === 'ATT' && p.mainPosition !== 'ST') || /^(DR|DL|WBR|WBL)$/.test(p.mainPosition)) && assists >= 2) {
    items.push({ kind: 'assists', value: assists, label: `Beri ${assists} assist liga` });
  }
  if ((group === 'GK' || group === 'DEF') && cs >= 2) items.push({ kind: 'cs', value: cs, label: `Raih ${cs} clean sheet liga` });
  if (role === 'Inti' || role === 'Rotasi') {
    const r = ROLE_RATING[role];
    items.push({ kind: 'rating', value: r, label: `Rating rata-rata minimal ${r.toFixed(2)}` });
  }
  const pred = career.seasonPred?.[`${league.id}:${s.label}`] ?? rank;
  const safe = s.clubs.length - league.relegated;
  if (league.relegated && pred > safe - 2) {
    items.push({ kind: 'finish', value: safe, label: `Hindari degradasi (finis di posisi ${safe} atau lebih baik)` });
  } else {
    const finish = clamp(pred <= 2 ? pred : pred + 1, 1, s.clubs.length);
    items.push({ kind: 'finish', value: finish, label: finish === 1 ? 'Bawa tim juara liga' : finish <= 8 ? `Bawa tim finis di ${finish} besar` : `Bawa tim finis di posisi ${finish} atau lebih baik` });
  }
  if (p.personality.Temperament <= 8 || p.hidden.Dirtiness >= 15) items.push({ kind: 'discipline', value: 0, label: 'Tanpa kartu merah di liga' });
  return { season: s.label, leagueId: league.id, clubId: club.id, set: career.currentDate, role, items: items.slice(0, 5) };
}

function managerName(world: World, clubId: string): string {
  const club = world.clubs.find((c) => c.id === clubId);
  const st = club && world.staff.find((x) => x.id === club.managerId);
  return st ? `Manajer ${fullName(st)}` : `Manajer ${club?.name ?? ''}`.trim();
}

/**
 * Target musim tiap minggu: buat target baru (minggu sebelum musim mulai, atau saat pindah klub),
 * evaluasi tengah musim, dan penilaian akhir musim. `seasons` = musim liga setelah laga minggu ini.
 */
export function targetsWeek(o: {
  world: World;
  career: Career;
  player: Player;
  seasons: Record<string, LeagueSeason>;
  leaguesPlayed: Iterable<string>;
  notes: string[];
}): void {
  const { world, career, player: p, notes } = o;
  if (career.retired) return;
  const played = new Set(o.leaguesPlayed);
  const cur = career.targets;
  // 1. Penilaian akhir musim / tengah musim untuk target yang berjalan
  if (cur && !cur.final) {
    const s = o.seasons[cur.leagueId];
    const moved = !p.contract || p.contract.clubId !== cur.clubId;
    if (moved) {
      cur.final = { met: 0, total: cur.items.length, grade: 'Pindah klub', finish: 0 };
    } else if (s && s.label === cur.season && played.has(cur.leagueId)) {
      const r = lastPlayedRound(s);
      if (r === s.rounds.length - 1) evaluate(world, career, p, cur, s, notes);
      else if (!cur.mid && r + 1 >= Math.ceil(s.rounds.length / 2)) midReview(world, career, p, cur, notes);
    }
  }
  // 2. Target baru
  if (!p.contract || p.isYouth) return;
  const club = world.clubs.find((c) => c.id === p.contract!.clubId);
  const s = club && world.seasons[club.leagueId];
  if (!club || !s) return;
  const t = career.targets;
  if (t && t.season === s.label && t.clubId === club.id) return;
  const last = lastPlayedRound(s);
  let share = 1;
  if (last === -1 && s.results[0].every((x) => !x)) {
    // musim baru: target diberikan minggu sebelum pekan pertama
    if (roundDate(s, 0) > addDays(career.currentDate, 7)) return;
  } else {
    // pindah klub di tengah musim: target untuk sisa musim (kalau masih cukup panjang)
    const left = s.rounds.length - 1 - last;
    if (left < 8) return;
    share = left / s.rounds.length;
  }
  const next = makeTargets(world, career, p, s, share);
  if (!next) return;
  if (t) (career.targetHistory ??= []).unshift(summary(t));
  if (career.targetHistory && career.targetHistory.length > 20) career.targetHistory.length = 20;
  career.targets = next;
  career.inbox.unshift({
    id: `targets-${s.label}-${club.id}`,
    date: career.currentDate,
    from: managerName(world, club.id),
    title: `Target musim ${s.label} untukmu`,
    body: `${share < 1 ? 'Selamat datang di klub. Untuk sisa musim ini' : 'Musim baru segera dimulai. Musim ini'} aku ingin kamu: ${next.items.map((x) => x.label.toLowerCase()).join('; ')}. Penuhi target ini dan statusmu di skuad bisa naik. Progresnya bisa kamu lihat di Beranda.`,
  });
}

function summary(t: SeasonTargets) {
  return { season: t.season, clubId: t.clubId, met: t.final?.met ?? 0, total: t.items.length, grade: t.final?.grade ?? 'Belum dinilai' };
}

function midReview(world: World, career: Career, p: Player, t: SeasonTargets, notes: string[]) {
  t.mid = true;
  // separuh musim: target kumulatif dibandingkan dengan separuh nilainya
  const onTrack = t.items.filter((x) => {
    if (x.kind === 'finish' || x.kind === 'discipline' || x.kind === 'rating') return targetMet(world, career, t, x);
    return targetValue(world, career, t, x) >= x.value * 0.45;
  }).length;
  const ok = onTrack / t.items.length >= 0.5;
  if (career.rel.manager) career.rel.manager.value = clamp(career.rel.manager.value + (ok ? 3 : -3), -100, 100);
  if (!ok && p.personality.Pressure < 11) career.stress = clamp(career.stress + 3, 0, 100);
  career.inbox.unshift({
    id: `targets-mid-${t.season}-${t.clubId}`,
    date: career.currentDate,
    from: managerName(world, t.clubId),
    title: ok ? 'Evaluasi paruh musim: kamu di jalur yang benar' : 'Evaluasi paruh musim: kamu tertinggal',
    body: `${onTrack} dari ${t.items.length} targetmu sesuai jalur. ${t.items.map((x) => `${x.label}: ${targetProgressText(world, career, t, x)}`).join('. ')}. ${ok ? 'Pertahankan.' : 'Paruh kedua musim harus lebih baik.'}`,
  });
  notes.push(ok ? '📋 Evaluasi paruh musim dari manajer: kamu di jalur yang benar.' : '📋 Evaluasi paruh musim: manajer menilai kamu tertinggal dari target.');
}

function evaluate(world: World, career: Career, p: Player, t: SeasonTargets, s: LeagueSeason, notes: string[]) {
  const finish = standings(s).findIndex((x) => x.clubId === t.clubId) + 1;
  // nilai akhir dihitung dari musim yang baru selesai (world.seasons mungkin sudah musim berikutnya)
  const met = t.items.filter((x) => (x.kind === 'finish' ? finish > 0 && finish <= x.value : targetMet(world, career, t, x))).length;
  const total = t.items.length;
  const frac = met / total;
  const grade = frac >= 0.99 ? 'Luar biasa' : frac >= 0.6 ? 'Memuaskan' : frac >= 0.3 ? 'Cukup' : 'Mengecewakan';
  t.final = { met, total, grade, finish };
  if (career.rel.manager) career.rel.manager.value = clamp(career.rel.manager.value + Math.round((frac - 0.5) * 30), -100, 100);
  career.stress = clamp(career.stress + (frac >= 0.6 ? -5 : frac < 0.3 ? 6 : 0), 0, 100);
  const lines: string[] = [];
  let bonus = 0;
  if (frac >= 0.6 && p.contract) {
    bonus = payBonus(career, career.currentDate, `Bonus target musim ${t.season}`, p.contract.wagePerWeek * met);
    if (bonus) lines.push(`Klub membayar bonus target €${Math.round(bonus).toLocaleString('id-ID')} (bersih).`);
  }
  let roleChange: string | null = null;
  if (p.contract && p.contract.clubId === t.clubId) {
    const role = p.contract.role;
    if (frac >= 0.8 && PROMOTE[role]) {
      p.contract.role = PROMOTE[role]!;
      roleChange = `Statusmu di skuad naik dari ${role} menjadi ${p.contract.role}.`;
    } else if (frac <= 0.25 && role === 'Inti') {
      p.contract.role = 'Rotasi';
      roleChange = 'Statusmu di skuad turun dari Inti menjadi Rotasi.';
    }
  }
  if (roleChange) lines.push(roleChange);
  career.inbox.unshift({
    id: `targets-end-${t.season}-${t.clubId}`,
    date: career.currentDate,
    from: managerName(world, t.clubId),
    title: `Penilaian target musim ${t.season}: ${grade}`,
    body: `Kamu memenuhi ${met} dari ${total} target. ${t.items
      .map((x) => `${(x.kind === 'finish' ? finish > 0 && finish <= x.value : targetMet(world, career, t, x)) ? '✅' : '❌'} ${x.label} (${x.kind === 'finish' ? `posisi ${finish}` : targetProgressText(world, career, t, x)})`)
      .join('. ')}. ${lines.join(' ')}`,
  });
  notes.push(`📋 Penilaian target musim: ${met}/${total} (${grade}).${roleChange ? ` ${roleChange}` : ''}`);
  if (roleChange) {
    addNews(career, {
      kind: 'league',
      source: paper(new Rng(`targets:${career.characterSeed}:${career.week}`)),
      title: frac >= 0.8 ? `${nickOf(p)} naik status jadi pemain ${p.contract!.role.toLowerCase()}` : `${nickOf(p)} kehilangan tempat utama`,
      body: `Setelah musim ${t.season}, manajer ${frac >= 0.8 ? 'memberi kepercayaan lebih' : 'menurunkan status'} ${fullName(p)}. ${roleChange}`,
      me: true,
      tone: frac >= 0.8 ? 1 : -1,
    });
  }
}
