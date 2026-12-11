// Linimasa momen karier (v0.64): debut, gol pertama, hattrick, pindah klub, trofi, debut timnas,
// ban kapten, nomor punggung, cedera panjang & comeback, sampai pensiun. Dicatat tiap minggu dari
// perubahan karier (prev -> career), save lama diisi dari riwayat yang sudah ada.

import type { Career, ClubSpell, MatchRecord, Moment, MomentKind, Player, World } from '../types';
import { APP_MARKS, GOAL_MARKS, crossed, seniorTotals } from './news';
import { ageOn } from '../gen/player';
import { countryName } from './national';

export const MOMENT_ICON: Record<MomentKind, string> = {
  start: '🌱',
  academy: '🎓',
  club: '✍️',
  loan: '🔁',
  debut: '👟',
  goal: '⚽',
  apps: '📈',
  goals: '🎯',
  hattrick: '🎩',
  derby: '🔥',
  best: '⭐',
  trophy: '🏆',
  award: '🏅',
  cap: '🧢',
  intlGoal: '🌍',
  caps: '🧢',
  captain: '©️',
  shirt: '👕',
  injury: '🩹',
  comeback: '💪',
  season: '📅',
  tour: '✈️',
  legend: '🏛️',
  family: '🏠',
  friend: '🤝',
  fans: '📣',
  natCaptain: '©️',
  intlRetire: '🎖️',
  retire: '👋',
};

/** Kelompok untuk filter di linimasa */
export const MOMENT_GROUP: Record<MomentKind, 'laga' | 'klub' | 'prestasi' | 'timnas' | 'keluarga'> = {
  start: 'klub',
  academy: 'klub',
  club: 'klub',
  loan: 'klub',
  debut: 'laga',
  goal: 'laga',
  apps: 'laga',
  goals: 'laga',
  hattrick: 'laga',
  derby: 'laga',
  best: 'laga',
  trophy: 'prestasi',
  award: 'prestasi',
  cap: 'timnas',
  intlGoal: 'timnas',
  caps: 'timnas',
  captain: 'klub',
  shirt: 'klub',
  injury: 'laga',
  comeback: 'laga',
  season: 'klub',
  tour: 'klub',
  legend: 'klub',
  family: 'keluarga',
  friend: 'keluarga',
  fans: 'klub',
  natCaptain: 'timnas',
  intlRetire: 'timnas',
  retire: 'klub',
};

const SENIOR = new Set(['Liga', 'Piala', 'Kontinental', 'Timnas']);
const CAP_MARKS = [10, 25, 50, 75, 100, 125, 150];
const BEST_MIN = 9.3;

export function addMoment(career: Career, m: Moment) {
  const list = (career.moments ??= []);
  if (list.some((x) => x.key === m.key)) return;
  list.unshift(m);
  // tetap urut terbaru di depan walau momen dicatat tidak berurutan (mis. trofi di akhir musim)
  list.sort((a, b) => b.date.localeCompare(a.date));
  if (list.length > 400) list.length = 400;
}

const score = (m: MatchRecord) => `${m.score[0]}-${m.score[1]}`;
const vs = (m: MatchRecord) => `${m.team} ${score(m)} ${m.opponent}${m.comp === 'Liga' ? '' : ` · ${m.comp}`}`;

/** Akhir musim kira-kira dari label musim ("2026/27" -> Mei 2027, "2027" -> Desember 2027) */
function seasonEnd(season: string): string {
  const y = Number(season.slice(0, 4));
  if (!y) return '2000-01-01';
  return season.includes('/') ? `${y + 1}-05-31` : `${y}-12-01`;
}

function spellMoment(s: ClubSpell, first: boolean): Moment {
  const key = `spell:${s.kind}:${s.team}:${s.from}`;
  switch (s.kind) {
    case 'Amatir':
      return { key, date: s.from, kind: 'start', title: first ? `Mulai bermain di ${s.team}` : `Kembali ke sepak bola amatir: ${s.team}`, team: s.team };
    case 'Akademi':
      return { key, date: s.from, kind: 'academy', title: `Masuk akademi ${s.team}`, team: s.team };
    case 'Pinjaman':
      return { key, date: s.from, kind: 'loan', title: `Dipinjamkan ke ${s.team}`, team: s.team };
    default:
      return { key, date: s.from, kind: 'club', title: `Gabung ${s.team}`, team: s.team };
  }
}

/** Isi linimasa save lama dari riwayat klub, trofi, penghargaan, dan debut timnas */
export function backfillMoments(career: Career, p: Player) {
  if (career.moments) return;
  career.moments = [];
  career.history.forEach((s, i) => addMoment(career, spellMoment(s, i === 0)));
  for (const t of career.trophies ?? []) addMoment(career, { key: `trophy:${t.id}:${t.season}:${t.team}`, date: seasonEnd(t.season), kind: 'trophy', title: `Juara ${t.name}`, text: `Musim ${t.season}`, team: t.team });
  for (const a of career.awards ?? []) addMoment(career, { key: `award:${a.id}:${a.season}`, date: seasonEnd(a.season), kind: 'award', title: a.name, text: `Musim ${a.season}${a.detail ? ` · ${a.detail}` : ''}` });
  if (career.intl?.debut) addMoment(career, { key: 'intl:debut', date: career.intl.debut, kind: 'cap', title: `Debut timnas ${countryName(p.nationalityId)}` });
  for (const m of [...career.matches].reverse()) if (m.goals >= 3 && m.comp !== 'Uji coba') addMoment(career, hatMoment(m));
}

function hatMoment(m: MatchRecord): Moment {
  return {
    key: `hat:${m.date}:${m.comp}`,
    date: m.date,
    kind: 'hattrick',
    title: m.goals === 3 ? `Hattrick melawan ${m.opponent}` : `${m.goals} gol melawan ${m.opponent}`,
    text: vs(m),
    team: m.team,
  };
}

/** Catat momen baru minggu ini */
export function momentsWeek(o: { world: World; prev: Career; career: Career; player: Player; games: MatchRecord[] }) {
  const { prev, career, player: p, world } = o;
  backfillMoments(career, p);
  const date = career.currentDate;
  const games = [...o.games].sort((a, b) => a.date.localeCompare(b.date));
  const senior = games.filter((m) => SENIOR.has(m.comp) && m.minutes > 0);

  // 1. Klub baru, pinjaman, akademi
  const seen = new Set(prev.history.map((s) => `${s.kind}:${s.team}:${s.from}`));
  for (const s of career.history) {
    if (seen.has(`${s.kind}:${s.team}:${s.from}`)) continue;
    const m = spellMoment(s, false);
    if (s.kind === 'Senior' && p.contract) m.text = `Kontrak sampai ${p.contract.expires.slice(0, 4)} sebagai pemain ${p.contract.role.toLowerCase()}`;
    addMoment(career, m);
  }

  // 2. Debut, gol pertama, laga & gol ke-N
  const t0 = seniorTotals(prev);
  const t1 = seniorTotals(career);
  const app = crossed(APP_MARKS, t0.apps, t1.apps);
  const goal = crossed(GOAL_MARKS, t0.goals, t1.goals);
  if (app === 1) {
    const m = senior[0];
    addMoment(career, {
      key: 'debut',
      date: m?.date ?? date,
      kind: 'debut',
      title: 'Debut profesional',
      text: m ? `${vs(m)} · usia ${ageOn(p.birthDate, m.date)} tahun` : undefined,
      team: m?.team,
    });
  } else if (app) {
    addMoment(career, { key: `apps:${app}`, date, kind: 'apps', title: `${app} laga profesional`, text: `${t1.goals} gol sejauh ini` });
  }
  if (goal === 1) {
    const m = senior.find((x) => x.goals > 0);
    addMoment(career, { key: 'goal1', date: m?.date ?? date, kind: 'goal', title: 'Gol profesional pertama', text: m ? vs(m) : undefined, team: m?.team });
  } else if (goal) {
    addMoment(career, { key: `goals:${goal}`, date, kind: 'goals', title: `Gol ke-${goal}`, text: `dari ${t1.apps} laga profesional` });
  }

  // 3. Laga istimewa: hattrick, gol derby pertama, malam terbaik
  let best = Math.max(BEST_MIN - 0.01, ...(career.moments ?? []).filter((x) => x.kind === 'best').map((x) => x.val ?? 0));
  for (const m of games) {
    if (m.minutes <= 0) continue;
    if (m.goals >= 3) addMoment(career, hatMoment(m));
    if (m.motm && SENIOR.has(m.comp)) addMoment(career, { key: 'motm1', date: m.date, kind: 'best', title: 'Man of the match pertama', text: vs(m), team: m.team });
    if (m.comp === 'Kontinental') addMoment(career, { key: 'kont1', date: m.date, kind: 'debut', title: 'Laga kontinental pertama', text: vs(m), team: m.team });
    if (m.derby) addMoment(career, { key: 'derby1', date: m.date, kind: 'derby', title: `Derby pertama: ${m.derby}`, text: vs(m), team: m.team });
    if (m.derby && m.goals > 0) addMoment(career, { key: 'derbygoal', date: m.date, kind: 'derby', title: `Gol pertama di ${m.derby}`, text: vs(m), team: m.team });
    if ((m.rating ?? 0) > best && SENIOR.has(m.comp)) {
      best = m.rating!;
      addMoment(career, { key: `best:${m.date}`, date: m.date, kind: 'best', title: `Malam terbaik: rating ${best.toFixed(1)}`, text: vs(m), team: m.team, val: best });
    }
  }

  // 4. Trofi & penghargaan
  for (const t of (career.trophies ?? []).slice((prev.trophies ?? []).length)) {
    addMoment(career, { key: `trophy:${t.id}:${t.season}:${t.team}`, date, kind: 'trophy', title: `Juara ${t.name}`, text: `Musim ${t.season}`, team: t.team });
  }
  const nAwards = (career.awards ?? []).length - (prev.awards ?? []).length;
  for (const a of (career.awards ?? []).slice(0, Math.max(0, nAwards))) {
    addMoment(career, { key: `award:${a.id}:${a.season}`, date, kind: 'award', title: a.name, text: `Musim ${a.season}${a.detail ? ` · ${a.detail}` : ''}` });
  }

  // 5. Timnas
  const ci = career.intl;
  const country = countryName(p.nationalityId);
  if (ci && ci.caps > 0 && !(prev.intl?.caps ?? 0)) {
    const m = games.find((x) => x.comp === 'Timnas' && x.minutes > 0);
    addMoment(career, { key: 'intl:debut', date: m?.date ?? date, kind: 'cap', title: `Debut timnas ${country}`, text: m ? `${score(m)} melawan ${m.opponent}${m.stage ? ` · ${m.stage}` : ''}` : undefined });
  }
  if (ci && ci.goals > 0 && !(prev.intl?.goals ?? 0)) {
    const m = games.find((x) => x.comp === 'Timnas' && x.goals > 0);
    addMoment(career, { key: 'intl:goal1', date: m?.date ?? date, kind: 'intlGoal', title: `Gol pertama untuk ${country}`, text: m ? `${score(m)} melawan ${m.opponent}` : undefined });
  }
  const caps = crossed(CAP_MARKS, prev.intl?.caps ?? 0, ci?.caps ?? 0);
  if (caps) addMoment(career, { key: `intl:caps${caps}`, date, kind: 'caps', title: `${caps} caps untuk ${country}`, text: `${ci?.goals ?? 0} gol internasional` });

  // 6. Ban kapten (pertama kali di tiap klub)
  const cap = career.captaincy;
  if (cap && cap.captainId === p.id && p.contract?.clubId === cap.clubId && prev.captaincy?.captainId !== p.id) {
    const club = world.clubs.find((c) => c.id === cap.clubId);
    addMoment(career, { key: `captain:${cap.clubId}`, date, kind: 'captain', title: `Jadi kapten ${club?.name ?? career.teamLabel}`, team: club?.name });
  }

  // 7. Cedera panjang & comeback
  if (career.injury && !prev.injury && career.injury.weeksLeft >= 8) {
    addMoment(career, { key: `inj:${date}`, date, kind: 'injury', title: `Cedera panjang: ${career.injury.name.toLowerCase()}`, text: `Diperkirakan absen ${career.injury.weeksLeft} minggu` });
  }
  if (!career.injury && prev.injury) {
    const inj = (career.moments ?? []).find((x) => x.kind === 'injury');
    if (inj && !(career.moments ?? []).some((x) => x.key === `back:${inj.key}`)) {
      const weeks = Math.round((Date.parse(date) - Date.parse(inj.date)) / (7 * 864e5));
      addMoment(career, { key: `back:${inj.key}`, date, kind: 'comeback', title: 'Kembali dari cedera', text: `Setelah ${weeks} minggu menepi` });
    }
  }

  // 8. Rapor musim (saat target musim dari manajer dinilai)
  const th = career.targetHistory?.[0];
  const th0 = prev.targetHistory?.[0];
  if (th && (!th0 || th0.season !== th.season || th0.clubId !== th.clubId)) {
    const team = world.clubs.find((c) => c.id === th.clubId)?.name;
    const rows = career.stats.filter((s) => s.season === th.season && (s.clubId === th.clubId || s.team === team) && s.comp !== 'Timnas' && SENIOR.has(s.comp));
    const apps = rows.reduce((a, s) => a + s.apps, 0);
    const goals = rows.reduce((a, s) => a + s.goals, 0);
    const rat = rows.reduce((a, s) => a + s.ratingSum, 0) / Math.max(1, apps);
    addMoment(career, {
      key: `season:${th.season}:${th.clubId}`,
      date,
      kind: 'season',
      title: `Rapor musim ${th.season}: ${th.grade}`,
      text: `${apps} laga, ${goals} gol${apps ? `, rating ${rat.toFixed(2)}` : ''} · target ${th.met}/${th.total}`,
      team,
    });
  }

  // 9. Pensiun
  if (career.retired && !prev.retired) {
    addMoment(career, { key: 'retire', date, kind: 'retire', title: 'Pensiun', text: `${t1.apps} laga dan ${t1.goals} gol profesional` });
  }
}
