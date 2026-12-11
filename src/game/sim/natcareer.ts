// Karier timnas yang lebih dalam (v0.65): pelatih timnas punya nama dan kepercayaan padamu,
// debut yang dirayakan, ban kapten timnas, drama dicoret dari skuad, pelatih dipecat setelah
// turnamen buruk, dan pensiun dari timnas.

import type { Career, Message, NationalCareer, Player, World } from '../types';
import type { EventCtx, EventDef } from './events';
import { COUNTRY_BY_ID } from '../data/countries';
import { Rng, clamp } from '../rng';
import { ageOn } from '../gen/player';
import { fullName, generateName } from '../gen/names';
import { recentForm } from './match';
import { addManager, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';
import { addMoment } from './moments';
import { countryName, natRank, nationalSquad, stageReached } from './national';

export type NatCoach = NonNullable<NationalCareer['coach']>;

const COACH_NATIONS = ['ITA', 'ESP', 'GER', 'NED', 'POR', 'FRA', 'ARG', 'BRA'];

export function trustLabel(t: number): string {
  return t >= 30 ? 'Andalan pelatih' : t >= 10 ? 'Dipercaya' : t > -10 ? 'Netral' : t > -30 ? 'Diragukan' : 'Tidak disukai';
}

/** Bonus seleksi timnas untuk pemain kita: kepercayaan pelatih & ban kapten */
export function natBonus(career: Career | undefined): number {
  const nc = career?.intl;
  if (!nc) return 0;
  return (nc.coach?.trust ?? 0) / 10 + (nc.captain === 'captain' ? 3 : nc.captain === 'vice' ? 1 : 0);
}

function newCoach(world: World, country: string, date: string, trust = 0): NatCoach {
  const rng = new Rng(`${world.seed}:natcoach:${country}:${date}`);
  const rep = COUNTRY_BY_ID[country]?.footballRep ?? 60;
  const foreign = rng.chance(rep < 70 ? 0.5 : 0.15);
  const nat = foreign ? rng.pick(COACH_NATIONS.filter((c) => c !== country && COUNTRY_BY_ID[c])) : country;
  return { name: fullName(generateName(rng, nat)), nat, since: date, trust, country };
}

const capsOf = (world: World, career: Career, q: Player) => (q.isUser ? (career.intl?.caps ?? 0) : (world.tallies?.natCaps[q.id] ?? 0));

/** Ban kapten timnas: pengalaman (caps), Leadership, reputasi, usia, dan kepercayaan pelatih */
function pickCaptain(world: World, career: Career, p: Player): { captain?: Player; vice?: Player } {
  const date = career.currentDate;
  const squad = nationalSquad(world, p.nationalityId, 'senior', date, career.intl?.retired ? undefined : p, career);
  const scored = squad
    .filter((q) => !q.isUser || (career.intl?.caps ?? 0) >= 5)
    .map((q) => {
      const age = ageOn(q.birthDate, date);
      let s = capsOf(world, career, q) * 0.6 + q.mental.Leadership * 2.5 + q.reputation.world * 0.3 + q.ca * 0.1 + (age >= 27 ? 6 : age >= 24 ? 2 : 0);
      if (q.isUser) s += (career.intl?.coach?.trust ?? 0) * 0.3;
      return [q, s] as const;
    })
    .sort((a, b) => b[1] - a[1]);
  return { captain: scored[0]?.[0], vice: scored[1]?.[0] };
}

const pending = (career: Career, id: string) => career.inbox.some((m) => m.eventId === id && m.choices?.length && m.chosen === undefined);

/** Dipanggil tiap minggu setelah laga timnas: pelatih, kepercayaan, debut, dicoret, kapten, turnamen */
export function natCareerWeek(o: { world: World; prev: Career; career: Career; player: Player; notes: string[] }) {
  const { world, prev, career, player: p, notes } = o;
  const nc = career.intl;
  if (!nc || career.retired) return;
  const country = p.nationalityId;
  const cname = countryName(country);
  const date = career.currentDate;
  const rng = new Rng(`${career.characterSeed}:natcareer:${career.week}`);
  const nick = nickOf(p);
  const hype = hypeOf(career, p);

  // 1. Pelatih timnas (dibuat saat pertama dibutuhkan)
  if (!nc.coach || nc.coach.country !== country) nc.coach = newCoach(world, country, date);
  const coach = nc.coach;

  // 2. Kepercayaan pelatih dari laga timnas minggu ini
  const natGames = career.matches.filter((m) => m.comp === 'Timnas' && m.date >= prev.currentDate && m.date < date && m.minutes > 0);
  for (const m of natGames) {
    let d = clamp(((m.rating ?? 6.6) - 6.6) * 4, -6, 6) + m.goals * 1.5 + (m.motm ? 3 : 0);
    if (m.card === 'R' || m.card === 'YR') d -= 6;
    coach.trust = clamp(Math.round((coach.trust + d) * 10) / 10, -50, 50);
  }

  // 3. Debut timnas: momen yang dirayakan
  if (nc.caps > 0 && !(prev.intl?.caps ?? 0) && !nc.retired) {
    const m = natGames[0];
    career.inbox.unshift({
      id: `nat-debut-${date}`,
      date,
      from: `Timnas ${cname}`,
      title: `Debut untuk ${cname}!`,
      body: `Lagu kebangsaan berkumandang dan kamu berdiri di barisan ${cname}${m ? ` melawan ${m.opponent}` : ''}. Pelatih ${coach.name} menepuk pundakmu setelah laga. Apa yang kamu lakukan dengan jersey debutmu?`,
      eventId: 'nat_debut',
      data: { opp: m?.opponent ?? '' },
      choices: [
        { label: 'Bingkai untuk orang tua', hint: 'Keluargamu sangat bangga' },
        { label: 'Tukar jersey dengan bintang lawan', hint: 'Fotonya viral, follower naik' },
        { label: 'Dedikasikan untuk kampung halaman', hint: 'Fans di negaramu makin sayang' },
      ],
    });
  }

  // 4. Dicoret dari skuad setelah jadi langganan
  const was = prev.intl?.called === 'senior';
  const dropped = was && nc.called === null && nc.calledFor && nc.calledFor !== prev.intl?.calledFor && !career.injury && !nc.retired && nc.caps >= 3;
  if (dropped && !pending(career, 'nat_dropped')) {
    const { rank, cut } = natRank(world, p, career, 'senior');
    const form = recentForm(career, 5);
    const reasons: string[] = [];
    if (rank > cut) reasons.push(`${rank - cut} pemain lain di posisimu dinilai sedang lebih baik`);
    if (form !== null && form <= 6.4) reasons.push(`performamu di klub sedang turun (rata-rata ${form.toFixed(1)})`);
    if (coach.trust <= -10) reasons.push('pelatih belum yakin dengan sikap dan permainanmu');
    if ((career.sharpness ?? 60) < 55) reasons.push('kamu jarang bermain di klub');
    if (!reasons.length) reasons.push('pelatih ingin mencoba pemain baru');
    career.inbox.unshift({
      id: `nat-drop-${nc.calledFor}`,
      date,
      from: `Federasi Sepak Bola ${cname}`,
      title: `Dicoret dari skuad ${cname}`,
      body: `Namamu tidak ada di daftar ${coach.name} untuk agenda timnas berikutnya. Wartawan sudah menunggu komentarmu.`,
      eventId: 'nat_dropped',
      data: { reason: reasons.join(', ') },
      choices: [
        { label: 'Terima dan buktikan di klub', hint: 'Pelatih menghargai sikapmu' },
        { label: 'Minta penjelasan ke pelatih', hint: 'Kamu tahu apa yang harus diperbaiki' },
        { label: 'Kritik pelatih di media', hint: 'Fans terbelah, pelatih tersinggung' },
      ],
    });
  }

  // 5. Setelah turnamen: pelatih bisa dipecat, tawaran pensiun untuk veteran
  const t = world.intl?.tournament;
  if (t && nc.seenT !== t.id && (t.champion || !t.teams.includes(country))) {
    nc.seenT = t.id;
    const inT = t.teams.includes(country);
    const stage = inT ? stageReached(t, country) : 'Tidak lolos';
    const years = (Date.parse(date) - Date.parse(coach.since)) / (365 * 864e5);
    const sackChance =
      ({ 'Tidak lolos': 0.8, 'Fase grup': 0.5, '16 besar': 0.3, 'Perempat final': 0.15, Semifinal: 0.06, Final: 0.04, Juara: 0.02 } as Record<string, number>)[stage] ??
      0.3;
    if (years >= 1 && rng.chance(Math.min(0.95, sackChance + (years >= 6 ? 0.4 : 0)))) {
      const old = coach.name;
      nc.coach = newCoach(world, country, date, clamp(Math.round(coach.trust * 0.2), -5, 10));
      const nw = nc.coach;
      const why = stage === 'Juara' ? `mundur setelah membawa ${cname} juara` : stage === 'Tidak lolos' ? `dipecat setelah ${cname} gagal lolos` : `dipecat setelah ${cname} terhenti di ${stage.toLowerCase()}`;
      career.inbox.unshift({
        id: `nat-coach-${date}`,
        date,
        from: `Federasi Sepak Bola ${cname}`,
        title: `Pelatih baru Timnas ${cname}: ${nw.name}`,
        body: `${old} ${why} ${t.name}. Federasi menunjuk ${nw.name}${nw.nat !== country ? ` dari ${countryName(nw.nat)}` : ''} sebagai pelatih baru. Semua pemain mulai dari nol di matanya.`,
      });
      addNews(career, { kind: 'intl', source: paper(rng), title: `${nw.name} resmi latih Timnas ${cname}`, body: `${old} ${why} ${t.name}. ${nw.name} diperkenalkan sebagai pelatih baru.`, tone: 0 });
      notes.push(`Timnas ${cname} punya pelatih baru: ${nw.name}.`);
    }
    const age = ageOn(p.birthDate, date);
    if (age >= 31 && nc.caps >= 15 && !nc.retired && !pending(career, 'nat_retire')) {
      career.inbox.unshift({
        id: `nat-retire-${t.id}`,
        date,
        from: 'Agen & keluarga',
        title: 'Pensiun dari timnas?',
        body: `${t.name} sudah selesai. Di usia ${age} tahun dengan ${nc.caps} caps, banyak yang bertanya apakah ini turnamen terakhirmu bersama ${cname}. Pensiun dari timnas memberi waktu istirahat lebih dan memperpanjang kariermu di klub.`,
        eventId: 'nat_retire',
        choices: [
          { label: 'Pensiun dari timnas', hint: 'Lebih banyak istirahat, manajer klub senang' },
          { label: 'Masih ingin membela negara', hint: 'Tetap bersaing untuk dipanggil' },
        ],
      });
    }
  }

  // 6. Ban kapten timnas: dipilih ulang tiap pelatih baru dan tiap siklus turnamen
  const key = `${nc.coach.since}:${world.intl?.cycle ?? ''}`;
  if (nc.captainKey !== key && nc.caps >= 1) {
    nc.captainKey = key;
    const before = nc.captain;
    const { captain, vice } = pickCaptain(world, career, p);
    nc.captain = captain?.isUser ? 'captain' : vice?.isUser ? 'vice' : undefined;
    nc.captainName = captain && !captain.isUser ? fullName(captain) : undefined;
    if (nc.captain === 'captain' && before !== 'captain') {
      career.inbox.unshift({
        id: `nat-cap-${key}`,
        date,
        from: `Timnas ${cname}`,
        title: `Kamu kapten Timnas ${cname}!`,
        body: `${nc.coach.name} menyerahkan ban kapten ${cname} kepadamu. Kamu yang akan memimpin barisan saat lagu kebangsaan berkumandang.`,
      });
      addNews(career, { kind: 'intl', source: paper(rng), me: true, tone: 1, title: `${nick} jadi kapten Timnas ${cname}`, body: `Pelatih ${nc.coach.name} menunjuk ${fullName(p)} sebagai kapten baru ${cname}.`, fans: comments(rng, 3, [['natCap', 1, { name: cname }]], { nick }, hype) });
      p.reputation.world = clamp(p.reputation.world + 2, 1, 100);
      addMoment(career, { key: `natcap:${key}`, date, kind: 'natCaptain', title: `Kapten Timnas ${cname}`, text: `Ditunjuk oleh ${nc.coach.name}` });
    } else if (nc.captain === 'vice' && !before) {
      notes.push(`Kamu jadi wakil kapten Timnas ${cname}.`);
    } else if (before === 'captain' && nc.captain !== 'captain') {
      career.inbox.unshift({
        id: `nat-cap-lost-${key}`,
        date,
        from: `Timnas ${cname}`,
        title: 'Ban kapten timnas berpindah',
        body: `${nc.coach.name} memberikan ban kapten ${cname} kepada ${nc.captainName ?? 'pemain lain'}.${nc.captain === 'vice' ? ' Kamu menjadi wakil kapten.' : ''}`,
      });
    }
  }
}

/** Pensiun dari timnas (dari pesan atau tombol di panel Timnas) */
export function retireIntl(career: Career, p: Player, rng: Rng): string {
  const nc = career.intl;
  if (!nc || nc.retired) return '';
  const cname = countryName(p.nationalityId);
  nc.retired = career.currentDate;
  nc.called = null;
  nc.captain = undefined;
  career.stress = clamp(career.stress - 5, 0, 100);
  addManager(career, 4);
  const nick = nickOf(p);
  addNews(career, {
    kind: 'intl',
    source: paper(rng),
    me: true,
    tone: 0,
    title: `${nick} pensiun dari Timnas ${cname}`,
    body: `${fullName(p)} mengakhiri karier internasionalnya dengan ${nc.caps} caps dan ${nc.goals} gol untuk ${cname}.`,
    fans: comments(rng, 3, [['natRetire', 1, { name: cname }]], { nick }, hypeOf(career, p)),
  });
  addMoment(career, { key: 'intl:retire', date: career.currentDate, kind: 'intlRetire', title: `Pensiun dari Timnas ${cname}`, text: `${nc.caps} caps, ${nc.goals} gol` });
  return `Kamu pensiun dari Timnas ${cname} setelah ${nc.caps} caps dan ${nc.goals} gol. Lebih banyak waktu istirahat di jeda internasional.`;
}

const trust = (c: EventCtx, d: number) => {
  const coach = c.career.intl?.coach;
  if (coach) coach.trust = clamp(coach.trust + d, -50, 50);
};

export const NAT_EVENTS: EventDef[] = [
  {
    id: 'nat_debut',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Timnas', title: 'Debut timnas', body: '' }),
    resolve: (c, choice, msg) => {
      const cname = countryName(c.player.nationalityId);
      const nick = nickOf(c.player);
      if (choice === 0) {
        c.career.family.support = clamp(c.career.family.support + 2, 1, 20);
        return 'Jersey debutmu kini terbingkai di ruang tamu orang tuamu. Ayahmu memamerkannya ke semua tamu.';
      }
      if (choice === 1) {
        if (c.career.social) c.career.social.followers = Math.round(c.career.social.followers * 1.05);
        addNews(c.career, { kind: 'intl', source: paper(c.rng), me: true, tone: 1, title: `Foto ${nick} tukar jersey usai debut viral`, body: `${nick} bertukar jersey dengan pemain bintang ${msg.data?.opp ?? 'lawan'} setelah debutnya bersama ${cname}.`, fans: comments(c.rng, 3, [['call', 1, { name: cname }]], { nick }, hypeOf(c.career, c.player)) });
        return 'Foto tukar jersey itu viral di media sosial.';
      }
      c.player.reputation.home = clamp(c.player.reputation.home + 1, 1, 100);
      addConfidence(c.career, 2);
      return `Kampung halamanmu mengadakan nonton bareng untuk laga berikutnya. Seluruh ${cname} mulai mengenal namamu.`;
    },
  },
  {
    id: 'nat_dropped',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Federasi', title: 'Dicoret dari timnas', body: '' }),
    resolve: (c, choice, msg) => {
      const coach = c.career.intl?.coach?.name ?? 'Pelatih';
      const nick = nickOf(c.player);
      const cname = countryName(c.player.nationalityId);
      if (choice === 0) {
        trust(c, 3);
        addConfidence(c.career, -1);
        return 'Kamu menjawab dengan tenang: "Aku akan bekerja keras di klub." Pelatih timnas mencatat sikapmu.';
      }
      if (choice === 1) {
        trust(c, 1);
        return `${coach} menjelaskan alasannya: ${msg.data?.reason ?? 'ia ingin mencoba pemain lain'}. Sekarang kamu tahu apa yang harus diperbaiki.`;
      }
      trust(c, -15);
      addMedia(c.career, -3);
      if (c.rng.chance(0.3)) c.player.personality.Controversy = clamp(c.player.personality.Controversy + 1, 1, 20);
      addNews(c.career, { kind: 'intl', source: paper(c.rng), me: true, tone: -1, title: `${nick} serang pelatih timnas ${coach}`, body: `"Aku tidak mengerti keputusan pelatih," kata ${nick} setelah dicoret dari skuad ${cname}.`, fans: comments(c.rng, 3, [['critic', 0, { name: cname }]], { nick }, hypeOf(c.career, c.player)) });
      return `Komentarmu jadi berita besar. ${coach} tidak akan melupakannya dalam waktu dekat.`;
    },
  },
  {
    id: 'nat_retire',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Keluarga', title: 'Pensiun dari timnas?', body: '' }),
    resolve: (c, choice) => {
      if (choice === 0) return retireIntl(c.career, c.player, c.rng);
      trust(c, 2);
      return 'Kamu belum selesai dengan seragam negaramu. Pelatih senang mendengarnya.';
    },
  },
];

/** Untuk UI: pesan berisi pilihan pensiun timnas yang belum dijawab */
export const natRetirePending = (career: Career): Message | undefined => career.inbox.find((m) => m.eventId === 'nat_retire' && m.chosen === undefined);
