// Nomor punggung (v0.64). Nomor pemain AI tidak disimpan: dihitung dari skuad, pemain terbaik
// memilih nomor favorit posisinya lebih dulu (striker terbaik dapat 9, playmaker 10, dst).
// Kamu memilih nomor saat bergabung dengan klub, dan klub bisa menawarkan nomor ikonik
// begitu kamu jadi pemain terpenting di posisimu.

import type { Career, Club, Message, Player, World } from '../types';
import type { Position } from '../data/attributes';
import type { EventCtx, EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addFans, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addMoment } from './moments';

/** Nomor favorit tiap posisi, urut dari yang paling diincar */
export const PREF: Record<Position, number[]> = {
  GK: [1, 13, 12, 25, 31, 30, 33, 40],
  DC: [4, 5, 6, 3, 15, 16, 24, 26, 32],
  DL: [3, 12, 21, 23, 26, 28],
  WBL: [3, 12, 21, 23, 26, 28],
  DR: [2, 12, 22, 24, 27, 29],
  WBR: [2, 12, 22, 24, 27, 29],
  DM: [6, 4, 8, 16, 14, 18, 20, 21],
  MC: [8, 6, 10, 14, 16, 18, 20, 23],
  ML: [7, 11, 17, 19, 20, 22],
  MR: [7, 11, 17, 19, 20, 22],
  AMC: [10, 8, 14, 20, 22, 18],
  AML: [11, 7, 17, 19, 21, 23],
  AMR: [7, 11, 17, 19, 21, 23],
  ST: [9, 10, 11, 19, 14, 18, 20, 27],
};
export const ICONIC = new Set([7, 9, 10]);
const LUCKY = [14, 17, 18, 19, 20, 21, 22, 23, 27, 28, 29, 30, 33, 44, 66, 77, 88, 99];

const rank = (q: Player) => q.ca + q.reputation.home * 0.15;

/**
 * Nomor punggung skuad utama: pemain diurutkan dari yang terbaik, masing-masing mengambil
 * nomor favorit posisinya yang masih kosong. `reserve` = nomor yang sudah dipegang (nomormu).
 */
export function squadNumbers(squad: Player[], reserve?: { id: string; number: number }): Map<string, number> {
  const list = squad.filter((q) => !q.isYouth && q.id !== reserve?.id).sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
  const used = new Set<number>();
  const out = new Map<string, number>();
  if (reserve) {
    used.add(reserve.number);
    out.set(reserve.id, reserve.number);
  }
  for (const q of list) {
    let n = PREF[q.mainPosition].find((x) => !used.has(x));
    if (n === undefined) {
      const r = new Rng(`shirt:${q.id}`);
      for (let i = 0; i < 40 && n === undefined; i++) {
        const t = r.int(12, 45);
        if (!used.has(t)) n = t;
      }
      for (let t = 2; n === undefined; t++) if (!used.has(t)) n = t;
    }
    used.add(n);
    out.set(q.id, n);
  }
  return out;
}

const firstTeam = (world: World, clubId: string, p: Player) => [...world.players.filter((q) => q.contract?.clubId === clubId && q.id !== p.id && !q.isYouth), p];

/** Nomor punggungmu di klub sekarang (kalau sudah dipilih) */
export function myShirt(career: Career, p: Player): number | undefined {
  const s = career.shirts?.[0];
  return s && p.contract && s.clubId === p.contract.clubId ? s.number : undefined;
}

const pending = (career: Career) => career.inbox.some((m) => (m.eventId === 'shirt_pick' || m.eventId === 'shirt_upgrade') && m.choices?.length && m.chosen === undefined);

type Kind = 'iconic' | 'classic' | 'free' | 'birthday' | 'lucky' | 'old';
const HINT: Record<Kind, string> = {
  iconic: 'Nomor ikonik: fans senang, sorotan makin besar',
  classic: 'Nomor klasik untuk posisimu',
  free: 'Nomor yang tersedia untuk posisimu',
  birthday: 'Tanggal lahirmu, keluarga senang',
  lucky: 'Nomor keberuntunganmu',
  old: 'Nomor yang menemanimu selama ini',
};

/** Tawarkan nomor saat bergabung dengan klub baru, dan nomor ikonik saat kamu pantas */
export function shirtWeek(o: { world: World; career: Career; player: Player; notes: string[] }) {
  const { world, career, player: p, notes } = o;
  if (career.retired || !p.contract || p.isYouth || pending(career)) return;
  const clubId = p.contract.clubId;
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return;
  const cur = career.shirts?.[0];

  if (cur?.clubId !== clubId) {
    // kembali ke klub lama (mis. selesai dipinjamkan): nomor lamamu dikembalikan
    const old = career.shirts?.find((s) => s.clubId === clubId);
    if (old) {
      career.shirts!.unshift({ ...old, from: career.currentDate });
      notes.push(`Kamu kembali memakai nomor ${old.number} di ${club.name}.`);
      return;
    }
    pickMessage(world, career, p, club);
    return;
  }

  // nomor ikonik: hanya menjelang/awal musim, setelah 4 bulan di klub
  const league = world.leagues.find((l) => l.id === club.leagueId);
  const month = Number(career.currentDate.slice(5, 7));
  const start = league?.seasonStartMonth ?? 8;
  const window = month === start || month === ((start + 10) % 12) + 1;
  const days = (Date.parse(career.currentDate) - Date.parse(cur.from)) / 864e5;
  const cd = career.cooldowns.shirt_upgrade;
  if (!window || days < 120 || (cd !== undefined && career.week - cd < 40)) return;
  const pref = PREF[p.mainPosition];
  const target = squadNumbers(firstTeam(world, clubId, p)).get(p.id)!;
  const idx = (n: number) => (pref.includes(n) ? pref.indexOf(n) : 99);
  if (target === cur.number || idx(target) > 1 || idx(target) >= idx(cur.number)) return;
  const rng = new Rng(`${career.characterSeed}:shirt:${career.week}`);
  if (!rng.chance(0.35)) return;
  career.cooldowns.shirt_upgrade = career.week;
  const holderId = [...squadNumbers(firstTeam(world, clubId, p), { id: p.id, number: cur.number })].find(([, n]) => n === target)?.[0];
  const holder = holderId ? world.players.find((q) => q.id === holderId) : undefined;
  const msg: Message = {
    id: `shirt-up-${career.currentDate}`,
    date: career.currentDate,
    from: `Manajemen ${club.name}`,
    title: `Nomor ${target} untukmu?`,
    body: `Kamu sekarang pemain paling penting di posisimu, jadi klub menawarkan nomor ${target} untuk musim ini.${holder ? ` ${holder.firstName} ${holder.lastName} yang memakainya akan pindah ke nomor lain.` : ` Nomor ${target} sedang kosong.`} Atau kamu tetap setia dengan nomor ${cur.number}?`,
    eventId: 'shirt_upgrade',
    data: { clubId, number: target, old: cur.number },
    choices: [
      { label: `Ambil nomor ${target}`, hint: ICONIC.has(target) ? HINT.iconic : HINT.classic },
      { label: `Tetap pakai nomor ${cur.number}`, hint: 'Fans menghargai kesetiaanmu pada nomormu' },
    ],
  };
  career.inbox.unshift(msg);
}

function pickMessage(world: World, career: Career, p: Player, club: Club) {
  const squad = firstTeam(world, club.id, p);
  const map = squadNumbers(squad);
  const offer = map.get(p.id)!;
  const taken = new Set([...map].filter(([id]) => id !== p.id).map(([, n]) => n));
  const pref = PREF[p.mainPosition];
  const opts: { n: number; k: Kind }[] = [{ n: offer, k: ICONIC.has(offer) ? 'iconic' : pref.indexOf(offer) >= 0 && pref.indexOf(offer) <= 2 ? 'classic' : 'free' }];
  const free = (n: number) => n >= 1 && n <= 99 && !taken.has(n) && !opts.some((o) => o.n === n);
  const prevNum = career.shirts?.[0]?.number;
  if (prevNum !== undefined && free(prevNum)) opts.push({ n: prevNum, k: 'old' });
  const bday = Number(p.birthDate.slice(8, 10));
  if (free(bday) && bday !== 1) opts.push({ n: bday, k: 'birthday' });
  const rng = new Rng(`${career.characterSeed}:lucky`);
  for (const n of rng.shuffle([...LUCKY])) {
    if (opts.length >= 3) break;
    if (free(n)) opts.push({ n, k: 'lucky' });
  }
  const top = opts.slice(0, 3);
  const data: Record<string, string | number> = { clubId: club.id, team: club.name };
  top.forEach((o, i) => {
    data[`n${i}`] = o.n;
    data[`k${i}`] = o.k;
  });
  career.inbox.unshift({
    id: `shirt-${club.id}-${career.currentDate}`,
    date: career.currentDate,
    from: `Kitman ${club.name}`,
    title: 'Pilih nomor punggungmu',
    body:
      (Date.parse(career.currentDate) - Date.parse(career.joined)) / 864e5 > 30
        ? `${club.name} sedang mendata nomor punggung skuad. Nomor berapa yang mau kamu pakai?`
        : `Selamat datang di ${club.name}! Jersey-mu sedang disiapkan. Nomor berapa yang mau kamu pakai?`,
    eventId: 'shirt_pick',
    data,
    choices: top.map((o) => ({ label: `Nomor ${o.n}`, hint: HINT[o.k] })),
  });
}

function wear(c: EventCtx, clubId: string, team: string, n: number, big: boolean, upgrade: boolean): string {
  const k = c.career;
  (k.shirts ??= []).unshift({ clubId, team, number: n, from: k.currentDate });
  const nick = nickOf(c.player);
  const club = c.world.clubs.find((x) => x.id === clubId);
  addMoment(k, {
    key: `shirt:${clubId}:${n}`,
    date: k.currentDate,
    kind: 'shirt',
    title: upgrade ? `Mewarisi nomor ${n} di ${team}` : `Memakai nomor ${n} di ${team}`,
    team,
  });
  if (big) {
    addFans(k, clubId, upgrade ? 4 : 3);
    k.stress = clamp(k.stress + 1, 0, 100);
    if (k.social) k.social.followers = Math.round(k.social.followers * 1.03);
  }
  if (big || upgrade || c.player.reputation.home >= 20) {
    addNews(k, {
      kind: 'transfer',
      source: paper(c.rng),
      me: true,
      tone: 1,
      title: upgrade ? `${nick} resmi pakai nomor ${n} di ${team}` : `${nick} pilih nomor ${n} di ${team}`,
      body: upgrade
        ? `${team} menyerahkan nomor ${n} kepada ${nick}. Tanda bahwa klub menganggapnya pemain kunci.`
        : `${nick} akan mengenakan nomor ${n} bersama ${team}.${big ? ' Toko klub langsung kebanjiran pesanan jersey.' : ''}`,
      fans: comments(c.rng, 3, [[big ? 'shirtBig' : 'shirt', 1, club]], { nick, n }, hypeOf(k, c.player)),
    });
  }
  return big ? `Jersey nomor ${n} dengan namamu langsung jadi incaran fans.` : `Nomor ${n} resmi jadi milikmu di ${team}.`;
}

export const SHIRT_EVENTS: EventDef[] = [
  {
    id: 'shirt_pick',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Kitman', title: 'Pilih nomor punggungmu', body: '' }),
    resolve: (c, choice, msg) => {
      const d = msg.data ?? {};
      const n = Number(d[`n${choice}`] ?? d.n0);
      const k = String(d[`k${choice}`] ?? d.k0) as Kind;
      if (k === 'birthday') c.career.family.support = clamp(c.career.family.support + 1, 1, 20);
      const extra = k === 'birthday' ? ' Keluargamu tersenyum melihatnya.' : k === 'old' ? ' Nomor yang sudah membawamu sejauh ini.' : '';
      return wear(c, String(d.clubId), String(d.team), n, ICONIC.has(n), false) + extra;
    },
  },
  {
    id: 'shirt_upgrade',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Manajemen klub', title: 'Nomor baru untukmu?', body: '' }),
    resolve: (c, choice, msg) => {
      const d = msg.data ?? {};
      const clubId = String(d.clubId);
      const team = c.world.clubs.find((x) => x.id === clubId)?.name ?? c.career.teamLabel;
      if (choice === 0) return wear(c, clubId, team, Number(d.number), ICONIC.has(Number(d.number)), true);
      addFans(c.career, clubId, 2);
      addMedia(c.career, 1);
      return `Kamu tetap memakai nomor ${d.old}. Fans suka pemain yang setia pada nomornya.`;
    },
  },
];

/** Nomor punggung skuad sebuah klub untuk tampilan (nomormu dipesan bila kamu main di sana) */
export function clubNumbers(squad: Player[], clubId: string, career: Career | null | undefined): Map<string, number> {
  const s = career?.shirts?.[0];
  return squadNumbers(squad, s && s.clubId === clubId ? { id: career!.playerId, number: s.number } : undefined);
}
