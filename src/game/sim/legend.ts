// Status di klub & legenda (v0.67). Setiap klub yang kamu bela mencatat laga, gol, musim, trofi,
// dan ban kapten. Dari situ kamu naik status: pendatang baru, pemain penting, favorit fans,
// ikon klub, sampai legenda klub. Pemain setia (8+ musim, atau legenda di usia senja) mendapat
// laga testimonial: pilih lawannya, nikmati malam penghormatan, lalu tentukan ke mana hasilnya.

import type { Career, Club, MatchRecord, Player, World } from '../types';
import type { EventCtx, EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { ageOn } from '../gen/player';
import { fullName } from '../gen/names';
import { econOf } from './economy';
import { addFans } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addMoment } from './moments';

export const STANDING = ['Pendatang baru', 'Pemain penting', 'Favorit fans', 'Ikon klub', 'Legenda klub'] as const;
const THRESH = [0, 60, 160, 320, 520];
const CLUB_COMPS = new Set(['Liga', 'Piala', 'Kontinental']);
const APP_MARKS = [100, 200, 300, 400, 500, 600];

export interface ClubRecord {
  clubId: string;
  team: string;
  seasons: number;
  apps: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  trophies: number;
  captain: boolean;
  since?: string;
}

/** Catatanmu di satu klub (laga resmi klub senior) */
export function clubRecord(career: Career, club: Pick<Club, 'id' | 'name'>): ClubRecord {
  const rows = career.stats.filter((s) => CLUB_COMPS.has(s.comp) && (s.clubId ? s.clubId === club.id : s.team === club.name));
  const seasons = new Set(rows.filter((s) => s.comp === 'Liga' && s.apps > 0).map((s) => s.season)).size;
  const sum = (k: 'apps' | 'goals' | 'assists' | 'cleanSheets') => rows.reduce((a, s) => a + s[k], 0);
  const spells = career.history.filter((h) => h.clubId === club.id && (h.kind === 'Senior' || h.kind === 'Pinjaman'));
  return {
    clubId: club.id,
    team: club.name,
    seasons,
    apps: sum('apps'),
    goals: sum('goals'),
    assists: sum('assists'),
    cleanSheets: sum('cleanSheets'),
    trophies: (career.trophies ?? []).filter((t) => t.team === club.name).length,
    captain: (career.moments ?? []).some((m) => m.key === `captain:${club.id}`) || (career.captaincy?.clubId === club.id && career.captaincy.captainId === career.playerId),
    since: spells[0]?.from,
  };
}

export function standingScore(r: ClubRecord, fans: number, defensive: boolean): number {
  return r.apps + r.goals * 2 + r.assists + (defensive ? r.cleanSheets * 1.5 : 0) + r.trophies * 35 + r.seasons * 12 + (r.captain ? 30 : 0) + Math.max(0, fans) * 0.5;
}

export function standingOf(career: Career, p: Player, club: Pick<Club, 'id' | 'name'>): { level: number; score: number; next?: number; rec: ClubRecord } {
  const rec = clubRecord(career, club);
  const defensive = ['GK', 'DC', 'DL', 'DR', 'WBL', 'WBR', 'DM'].includes(p.mainPosition);
  const score = Math.round(standingScore(rec, career.rel.fans[club.id] ?? 0, defensive));
  let level = 0;
  for (let i = 0; i < THRESH.length; i++) if (score >= THRESH[i]) level = i;
  return { level, score, next: THRESH[level + 1], rec };
}

/** Status di semua klub senior yang pernah kamu bela (terbaru di depan) */
export function careerStandings(world: World, career: Career, p: Player) {
  const ids = [...new Set(career.history.filter((h) => h.clubId && (h.kind === 'Senior' || h.kind === 'Pinjaman')).map((h) => h.clubId!))].reverse();
  return ids
    .map((id) => world.clubs.find((c) => c.id === id))
    .filter((c): c is Club => !!c)
    .map((club) => ({ club, ...standingOf(career, p, club) }));
}

const pending = (career: Career, id: string) => career.inbox.some((m) => m.eventId === id && m.choices?.length && m.chosen === undefined);

export function legendWeek(o: { world: World; prev: Career; career: Career; player: Player; notes: string[] }) {
  const { world, prev, career, player: p, notes } = o;
  const club = p.contract && !p.isYouth ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
  const nick = nickOf(p);
  const rng = new Rng(`${career.characterSeed}:legend:${career.week}`);
  const hype = hypeOf(career, p);

  // pensiun sebagai pemain satu klub
  if (career.retired && !prev.retired) {
    const senior = career.history.filter((h) => h.kind === 'Senior');
    const one = senior.length > 0 && senior.every((h) => h.clubId === senior[0].clubId);
    const c1 = one ? world.clubs.find((c) => c.id === senior[0].clubId) : undefined;
    if (c1 && clubRecord(career, c1).seasons >= 10) {
      addMoment(career, { key: `oneclub:${c1.id}`, date: career.currentDate, kind: 'legend', title: `One-club man: seluruh karier di ${c1.name}`, team: c1.name });
      addNews(career, { kind: 'milestone', source: paper(rng), me: true, tone: 1, title: `${nick}, pemain satu klub, pensiun`, body: `${fullName(p)} menutup karier yang seluruhnya ia habiskan bersama ${c1.name}. Hal langka di sepak bola modern.`, fans: comments(rng, 3, [['natRetire', 1, c1]], { nick }, hype) });
    }
  }
  if (!club || career.retired) return;

  // laga testimonial yang sudah dijadwalkan
  const t = career.testimonial;
  if (t && !t.played && t.clubId === club.id && t.date < career.currentDate) playTestimonial(career, p, club, rng);

  // status naik
  const st = standingOf(career, p, club);
  const seen = (career.standing ??= {});
  const before = seen[club.id] ?? 0;
  if (st.level > before) {
    seen[club.id] = st.level;
    const name = STANDING[st.level];
    addFans(career, club.id, st.level * 2);
    if (st.level >= 2) {
      career.inbox.unshift({
        id: `standing-${club.id}-${st.level}`,
        date: career.currentDate,
        from: `Fans ${club.name}`,
        title: st.level === 4 ? `Kamu legenda ${club.name}!` : `Status baru di ${club.name}: ${name}`,
        body:
          st.level === 4
            ? `${st.rec.apps} laga, ${st.rec.goals} gol, ${st.rec.trophies} trofi dalam ${st.rec.seasons} musim. Namamu kini disebut sejajar dengan legenda-legenda ${club.name}. Muralmu mulai dilukis di dekat stadion.`
            : st.level === 3
              ? `Fans ${club.name} menganggapmu ikon klub. Jersey dengan namamu jadi yang paling laku di toko klub.`
              : `Fans ${club.name} mulai menyanyikan namamu di tribun. Kamu sudah jadi favorit mereka.`,
      });
      addMoment(career, { key: `standing:${club.id}:${st.level}`, date: career.currentDate, kind: 'legend', title: `${name} ${club.name}`, text: `${st.rec.apps} laga, ${st.rec.goals} gol, ${st.rec.seasons} musim`, team: club.name });
      if (st.level >= 3) {
        addNews(career, {
          kind: 'milestone',
          source: paper(rng),
          me: true,
          tone: 1,
          title: st.level === 4 ? `${nick} resmi jadi legenda ${club.name}` : `${nick}, ikon baru ${club.name}`,
          body: `${fullName(p)} sudah tampil ${st.rec.apps} kali dan mencetak ${st.rec.goals} gol untuk ${club.name}.`,
          fans: comments(rng, 3, [['legend', 1, club]], { nick }, hype),
        });
        if (st.level === 4) {
          p.reputation.home = clamp(p.reputation.home + 2, 1, 100);
          if (career.social) career.social.followers = Math.round(career.social.followers * 1.05);
        }
      }
      if (st.level >= 2) notes.push(`⭐ Statusmu di ${club.name} naik: ${name}.`);
    }
  }

  // laga ke-100, 200, ... untuk klub ini
  const prevApps = clubRecord(prev, club).apps;
  const mark = APP_MARKS.filter((x) => prevApps < x && st.rec.apps >= x).pop();
  if (mark) {
    addMoment(career, { key: `clubapps:${club.id}:${mark}`, date: career.currentDate, kind: 'legend', title: `Laga ke-${mark} untuk ${club.name}`, text: `${st.rec.goals} gol sejauh ini`, team: club.name });
    addNews(career, { kind: 'milestone', source: paper(rng), me: true, tone: 1, title: `${mark} laga untuk ${club.name}!`, body: `${nick} mencapai laga ke-${mark} bersama ${club.name}. Klub menyerahkan jersey berbingkai bertuliskan angka ${mark} sebelum kick-off.`, fans: comments(rng, 3, [['legend', 1, club], ['milestone', 1, club]], { nick }, hype) });
  }

  // tawaran laga testimonial untuk pemain setia
  const done = career.testimonials ?? [];
  const age = ageOn(p.birthDate, career.currentDate);
  if (!done.includes(club.id) && !career.testimonial && !pending(career, 'testimonial') && (st.rec.seasons >= 8 || (st.level >= 4 && age >= 32))) {
    const former = [...career.history].reverse().find((h) => h.kind === 'Senior' && h.clubId && h.clubId !== club.id);
    career.inbox.unshift({
      id: `testimonial-${club.id}`,
      date: career.currentDate,
      from: `Manajemen ${club.name}`,
      title: 'Laga testimonial untukmu',
      body: `Sebagai penghargaan atas ${st.rec.seasons} musim dan ${st.rec.apps} laga bersama ${club.name}, klub ingin menggelar laga testimonial untukmu di ${club.name === career.teamLabel ? 'stadion kebanggaan kita' : 'stadion klub'}. Siapa lawan yang kamu mau?`,
      eventId: 'testimonial',
      data: { clubId: club.id, former: former?.team ?? '' },
      choices: [
        { label: 'Tim legenda klub', hint: 'Nostalgia, fans terharu' },
        former ? { label: `Mantan klubku, ${former.team}`, hint: 'Reuni dengan fans lama' } : { label: 'Klub rival sekota', hint: 'Stadion penuh, suasana panas' },
        { label: 'Tim All-Star teman-temanku', hint: 'Bintang-bintang datang, media heboh' },
      ],
    });
  }
}

function playTestimonial(career: Career, p: Player, club: Club, rng: Rng) {
  const t = career.testimonial!;
  t.played = true;
  (career.testimonials ??= []).push(club.id);
  const crowd = Math.round(club.stadiumCapacity * rng.float(0.82, 1));
  const price = Math.round((15 + club.reputation * 0.5) * econOf(club.countryId));
  const revenue = Math.round(crowd * price * 0.6);
  t.revenue = revenue;
  const goals = rng.chance(0.75) ? rng.int(1, 3) : 0;
  const s: [number, number] = [goals + rng.int(1, 3), rng.int(1, 4)];
  const rec: MatchRecord = {
    date: t.date,
    comp: 'Uji coba',
    season: t.date.slice(0, 4),
    team: club.name,
    opponent: t.opp,
    home: true,
    score: s,
    status: 'Inti',
    minutes: 90,
    rating: clamp(Math.round((7.6 + goals * 0.5 + rng.normal(0, 0.3)) * 10) / 10, 6.5, 10),
    goals,
    assists: rng.int(0, 1),
    stage: 'Laga testimonial',
    crowd,
  } as MatchRecord;
  career.matches.unshift(rec);
  career.matches.sort((a, b) => b.date.localeCompare(a.date));
  if (career.matches.length > 30) career.matches.length = 30;
  const nick = nickOf(p);
  addNews(career, {
    kind: 'milestone',
    source: paper(rng),
    me: true,
    tone: 1,
    title: `Malam penghormatan untuk ${nick}`,
    body: `${crowd.toLocaleString('id-ID')} penonton memenuhi stadion untuk laga testimonial ${fullName(p)}. ${club.name} ${s[0]}-${s[1]} ${t.opp}${goals ? `, dan sang bintang mencetak ${goals} gol` : ''}. Tepuk tangan berdiri mengiringi saat ia digantikan.`,
    fans: comments(rng, 3, [['legend', 1, club], ['heart', 1, club]], { nick }, hypeOf(career, p)),
  });
  addFans(career, club.id, 6);
  addMoment(career, { key: `testimonial:${club.id}`, date: t.date, kind: 'legend', title: `Laga testimonial di ${club.name}`, text: `${crowd.toLocaleString('id-ID')} penonton · ${club.name} ${s[0]}-${s[1]} ${t.opp}`, team: club.name });
  career.inbox.unshift({
    id: `testimonial-money-${club.id}`,
    date: career.currentDate,
    from: `Manajemen ${club.name}`,
    title: 'Hasil laga testimonial',
    body: `Laga testimonialmu ditonton ${crowd.toLocaleString('id-ID')} orang dan menghasilkan €${revenue.toLocaleString('id-ID')}. Ke mana uang ini akan disalurkan?`,
    eventId: 'testimonial_money',
    data: { clubId: club.id, revenue },
    choices: [
      { label: 'Donasikan semua ke amal', hint: 'Reputasi & fans naik, keluarga bangga' },
      { label: 'Bagi dua dengan yayasan', hint: 'Separuh untukmu, separuh untuk amal' },
      { label: 'Simpan untuk masa depan', hint: `+€${revenue.toLocaleString('id-ID')}` },
    ],
  });
}

const OPP_NAME = (c: EventCtx, choice: number, former: string) => {
  const club = c.club;
  if (choice === 0) return `Legenda ${club?.name ?? 'Klub'}`;
  if (choice === 1 && former) return former;
  if (choice === 1) return `Rival sekota`;
  return `All-Star ${nickOf(c.player)}`;
};

export const LEGEND_EVENTS: EventDef[] = [
  {
    id: 'testimonial',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Klub', title: 'Laga testimonial', body: '' }),
    resolve: (c, choice, msg) => {
      const d = msg.data ?? {};
      const opp = OPP_NAME(c, choice, String(d.former ?? ''));
      const date = addDays(c.career.currentDate, 10);
      c.career.testimonial = { clubId: String(d.clubId), date, opp, played: false };
      return `Laga testimonial melawan ${opp} dijadwalkan tanggal ${date.slice(8)}/${date.slice(5, 7)}. Tiket ludes dalam hitungan jam.`;
    },
  },
  {
    id: 'testimonial_money',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Klub', title: 'Hasil testimonial', body: '' }),
    resolve: (c, choice, msg) => {
      const rev = Number(msg.data?.revenue ?? 0);
      const k = c.career;
      const nick = nickOf(c.player);
      const club = c.world.clubs.find((x) => x.id === msg.data?.clubId);
      if (choice === 0) {
        c.player.reputation.home = clamp(c.player.reputation.home + 3, 1, 100);
        addFans(k, club?.id, 6);
        k.family.support = clamp(k.family.support + 2, 1, 20);
        addNews(k, { kind: 'gossip', source: paper(c.rng), me: true, tone: 1, title: `${nick} donasikan seluruh hasil testimonial`, body: `Semua pendapatan laga testimonial ${nick} (€${rev.toLocaleString('id-ID')}) disalurkan ke yayasan anak-anak.`, fans: comments(c.rng, 3, [['heart', 1, club]], { nick }, hypeOf(k, c.player)) });
        return 'Seluruh hasilnya kamu donasikan. Namamu harum, dan keluargamu sangat bangga.';
      }
      if (choice === 1) {
        k.money = Math.round((k.money + rev / 2) * 100) / 100;
        c.player.reputation.home = clamp(c.player.reputation.home + 1, 1, 100);
        addFans(k, club?.id, 3);
        return `Separuh (€${Math.round(rev / 2).toLocaleString('id-ID')}) masuk tabunganmu, separuh lagi untuk yayasan.`;
      }
      k.money = Math.round((k.money + rev) * 100) / 100;
      return `€${rev.toLocaleString('id-ID')} masuk ke tabunganmu untuk masa depan.`;
    },
  },
];
