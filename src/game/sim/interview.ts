// Wawancara setelah laga (v0.63). Setelah laga yang menonjol (pahlawan laga, derby, kartu merah,
// malam yang buruk) wartawan menunggumu di mixed zone. Jawabanmu jadi kutipan di berita dan
// komentar netizen, dan mengubah hubungan dengan fans, manajer, rekan setim, media, serta
// kepercayaan dirimu. Gaya bicaramu terkumpul jadi "persona media".

import type { Career, Club, MatchRecord, Player, World } from '../types';
import type { EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addFans, addManager, addMate, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';

export type InterviewKind = 'hero' | 'derbyWin' | 'derbyLoss' | 'red' | 'bad';
type Style = 'humble' | 'bold' | 'quiet' | 'heart';

const CLUB_COMPS = new Set(['Liga', 'Piala', 'Kontinental', 'Timnas']);

/** Laga paling menonjol minggu ini yang layak diwawancarai */
export function pickInterview(career: Career, p: Player, games: MatchRecord[]): { kind: InterviewKind; m: MatchRecord } | null {
  const played = games.filter((m) => m.minutes > 0 && CLUB_COMPS.has(m.comp));
  const known = p.reputation.home >= 12;
  const win = (m: MatchRecord) => m.score[0] > m.score[1];
  const loss = (m: MatchRecord) => m.score[0] < m.score[1];
  const order: [InterviewKind, (m: MatchRecord) => boolean][] = [
    ['red', (m) => m.card === 'R' || m.card === 'YR'],
    ['hero', (m) => m.goals >= 3],
    ['derbyWin', (m) => !!m.derby && win(m)],
    ['derbyLoss', (m) => !!m.derby && loss(m)],
    ['hero', (m) => known && (!!m.motm || m.goals >= 2 || (m.rating ?? 0) >= 8.2) && !loss(m)],
    ['bad', (m) => known && loss(m) && (m.rating ?? 7) <= 5.8],
  ];
  const cd = career.cooldowns.postmatch;
  const ready = cd === undefined || career.week - cd >= 2;
  for (const [kind, test] of order) {
    const m = played.find(test);
    if (!m) continue;
    // laga besar selalu, sisanya paling sering dua minggu sekali
    if (!ready && kind !== 'red' && !m.derby && m.goals < 3) return null;
    return { kind, m };
  }
  return null;
}

function question(kind: InterviewKind, m: MatchRecord, nick: string): string {
  const nat = m.comp === 'Timnas';
  switch (kind) {
    case 'hero':
      return m.goals >= 3
        ? `"Hattrick! Bola pertandingan ini pasti kamu bawa pulang. Apa yang ada di kepalamu sekarang, ${nick}?"`
        : m.goals === 2
          ? `"Dua gol${nat ? ' untuk negaramu' : ''} malam ini. Apa rahasianya?"`
          : `"Kamu pemain terbaik di lapangan malam ini${nat ? ` dengan seragam ${m.team}` : ''}. Bagaimana perasaanmu?"`;
    case 'derbyWin':
      return `"Menang di ${m.derby}! Ada pesan untuk fans ${m.opponent}?"`;
    case 'derbyLoss':
      return `"Kalah di ${m.derby}. Apa yang salah malam ini?"`;
    case 'red':
      return `"Kartu merah itu membuat timmu bermain dengan sepuluh orang. Apa yang terjadi?"`;
    case 'bad':
      return `"Malam yang sulit untukmu dan tim${m.rating !== undefined ? ` (rating ${m.rating.toFixed(1)})` : ''}. Apa komentarmu?"`;
  }
}

const CHOICES: Record<InterviewKind, { label: string; hint: string; style: Style }[]> = {
  hero: [
    { label: 'Ini hasil kerja tim', hint: 'Manajer & rekan setim senang', style: 'humble' },
    { label: 'Aku memang di level lain', hint: 'Percaya diri & follower naik, manajer kurang suka', style: 'bold' },
    { label: 'Untuk keluarga dan fans', hint: 'Fans makin sayang', style: 'heart' },
  ],
  derbyWin: [
    { label: 'Kota ini milik kami!', hint: 'Fans meledak, fans lawan membencimu', style: 'bold' },
    { label: 'Respek untuk lawan', hint: 'Media memuji sikapmu', style: 'humble' },
    { label: 'Untuk fans yang menunggu ini', hint: 'Fans terharu', style: 'heart' },
  ],
  derbyLoss: [
    { label: 'Kami mengecewakan fans', hint: 'Fans menghargai kejujuranmu', style: 'humble' },
    { label: 'Wasit menentukan laga ini', hint: 'Fans setuju, tapi bisa didenda federasi', style: 'bold' },
    { label: 'Tidak ada komentar', hint: 'Media kesal, kamu tenang', style: 'quiet' },
  ],
  red: [
    { label: 'Aku minta maaf ke tim', hint: 'Manajer & fans memaafkan', style: 'humble' },
    { label: 'Itu bukan kartu merah', hint: 'Bisa didenda, manajer kurang suka', style: 'bold' },
    { label: 'Tidak ada komentar', hint: 'Media kesal', style: 'quiet' },
  ],
  bad: [
    { label: 'Aku harus lebih baik', hint: 'Fans & manajer menghargai', style: 'humble' },
    { label: 'Taktik pelatih tidak cocok untukku', hint: 'Manajer marah besar, jadi berita panas', style: 'bold' },
    { label: 'Tidak ada komentar', hint: 'Media kesal, stres sedikit turun', style: 'quiet' },
  ],
};

/** Buat pesan wawancara untuk laga paling menonjol minggu ini */
export function interviewWeek(o: { world: World; career: Career; player: Player; games: MatchRecord[] }) {
  const { career, player: p, games } = o;
  if (career.retired || career.inbox.some((x) => x.eventId === 'postmatch' && x.choices?.length && x.chosen === undefined)) return;
  const pick = pickInterview(career, p, games);
  if (!pick) return;
  const { kind, m } = pick;
  const rng = new Rng(`${career.characterSeed}:interview:${m.date}`);
  const src = paper(rng);
  career.cooldowns.postmatch = career.week;
  career.inbox.unshift({
    id: `postmatch-${m.date}-${m.comp}`,
    date: career.currentDate,
    from: `Mixed zone · ${src}`,
    title: `Wawancara setelah laga vs ${m.opponent}`,
    body: `${m.team} ${m.score[0]}-${m.score[1]} ${m.opponent}. Wartawan ${src} menghampirimu: ${question(kind, m, nickOf(p))}`,
    eventId: 'postmatch',
    data: { kind, date: m.date, opp: m.opponent, oppId: m.opponentId ?? '', comp: m.comp, src, nat: m.comp === 'Timnas' ? 1 : 0 },
    choices: CHOICES[kind].map(({ label, hint }) => ({ label, hint })),
  });
}

/** Persona media dari gaya wawancaramu */
export function mediaPersona(career: Career): string | null {
  const s = career.mediaStyle;
  if (!s) return null;
  const total = s.humble + s.bold + s.quiet + s.heart;
  if (total < 3) return null;
  const top = (Object.entries(s) as [Style, number][]).sort((a, b) => b[1] - a[1])[0];
  if (top[1] / total < 0.4) return 'Sulit ditebak';
  return { humble: 'Rendah hati', bold: 'Blak-blakan', quiet: 'Irit bicara', heart: 'Dekat dengan fans' }[top[0]];
}

function fine(c: { career: Career; player: Player; rng: Rng }, chance: number): string {
  if (!c.rng.chance(chance)) return '';
  const wage = c.player.contract?.wagePerWeek ?? 0;
  const v = Math.max(50, Math.round(wage * 0.5));
  c.career.money = Math.round((c.career.money - v) * 100) / 100;
  return ` Federasi menjatuhkan denda €${v.toLocaleString('id-ID')} karena komentarmu.`;
}

export const POSTMATCH: EventDef = {
  id: 'postmatch',
  cooldown: 0,
  weight: () => 0,
  create: () => ({ from: 'Mixed zone', title: 'Wawancara setelah laga', body: '' }),
  resolve: (c, choice, msg) => {
    const d = msg.data ?? {};
    const kind = (d.kind as InterviewKind) ?? 'hero';
    const opt = CHOICES[kind][choice] ?? CHOICES[kind][0];
    const nat = d.nat === 1;
    const nick = nickOf(c.player);
    const club: Club | undefined = nat ? undefined : c.club;
    const opp = c.world.clubs.find((k) => k.id === d.oppId);
    const hype = hypeOf(c.career, c.player);
    const s = (c.career.mediaStyle ??= { humble: 0, bold: 0, quiet: 0, heart: 0 });
    s[opt.style]++;
    const news = (title: string, body: string, tone: 1 | 0 | -1, moods: Parameters<typeof comments>[2]) =>
      addNews(c.career, { kind: 'match', source: String(d.src ?? paper(c.rng)), me: true, tone, title, body, fans: comments(c.rng, 3, moods, { nick }, hype) });
    const followers = (f: number) => {
      if (c.career.social) c.career.social.followers = Math.round(c.career.social.followers * f);
    };
    const stress = (v: number) => (c.career.stress = clamp(c.career.stress + v, 0, 100));

    switch (`${kind}:${choice}`) {
      case 'hero:0':
        if (!nat) addManager(c.career, 3);
        addMate(c.career, 'sahabat', 3);
        addMedia(c.career, 2);
        addConfidence(c.career, 2);
        news(`${nick}: "Ini kemenangan tim, bukan cuma aku"`, `Usai laga melawan ${d.opp}, ${nick} menolak menjadi pusat perhatian dan memuji rekan-rekannya.`, 1, [['humble', 1, club]]);
        return 'Rekan setim dan manajer menghargai sikapmu yang rendah hati.';
      case 'hero:1':
        if (!nat) addManager(c.career, -3);
        addFans(c.career, club?.id, 2);
        addConfidence(c.career, 5);
        addMedia(c.career, -1);
        followers(1.04);
        if (c.rng.chance(0.35)) c.player.personality.Controversy = clamp(c.player.personality.Controversy + 1, 1, 20);
        news(`${nick}: "Aku di level yang berbeda"`, `${nick} tampil percaya diri setelah laga melawan ${d.opp}. Kutipannya langsung viral.`, 0, [['bold', 0, club], ['bold', 0, club], ['hero', 1, club]]);
        return 'Kutipanmu viral. Kepercayaan dirimu melambung, tapi tidak semua orang di klub suka gayamu.';
      case 'hero:2':
        addFans(c.career, club?.id, 4);
        c.career.family.support = clamp(c.career.family.support + 1, 1, 20);
        addMedia(c.career, 2);
        news(`${nick} dedikasikan penampilannya untuk keluarga dan fans`, `"Ini untuk keluargaku dan semua yang datang ke stadion," kata ${nick} dengan mata berkaca-kaca.`, 1, [['heart', 1, club]]);
        return 'Fans terharu, keluargamu bangga.';
      case 'derbyWin:0':
        addFans(c.career, club?.id, 6);
        if (opp) addFans(c.career, opp.id, -10);
        addMedia(c.career, -2);
        if (c.rng.chance(0.3)) c.player.personality.Controversy = clamp(c.player.personality.Controversy + 1, 1, 20);
        news(`${nick}: "Kota ini milik kami!"`, `${nick} merayakan kemenangan derby dengan kalimat yang pasti diingat fans ${d.opp} sampai pertemuan berikutnya.`, 0, [['derbyWin', 1, club], ['rivalGloat', -1, opp, true]]);
        return 'Fans memujamu. Fans lawan sekarang membencimu, dan derby berikutnya akan jauh lebih panas.';
      case 'derbyWin:1':
        addMedia(c.career, 3);
        addFans(c.career, club?.id, 1);
        if (opp) addFans(c.career, opp.id, 3);
        news(`${nick} menang derby tapi tetap respek pada lawan`, `"${d.opp} memberi perlawanan hebat. Malam ini kami sedikit lebih beruntung," kata ${nick}.`, 1, [['humble', 1, club]]);
        return 'Media memuji sportivitasmu.';
      case 'derbyWin:2':
        addFans(c.career, club?.id, 4);
        news(`${nick}: "Kemenangan ini untuk fans"`, `${nick} mendedikasikan kemenangan derby untuk fans yang sudah lama menunggunya.`, 1, [['heart', 1, club], ['derbyWin', 1, club]]);
        return 'Fans terharu. Lagu untukmu bergema sampai luar stadion.';
      case 'derbyLoss:0':
      case 'bad:0':
        addFans(c.career, club?.id, 2);
        if (!nat) addManager(c.career, 2);
        addConfidence(c.career, -1);
        news(`${nick}: "Aku harus lebih baik"`, `${nick} mengakui penampilannya melawan ${d.opp} jauh dari harapan dan meminta maaf kepada fans.`, 0, [['humble', 1, club], ['bad', -1, club]]);
        return 'Fans menghargai kejujuranmu.';
      case 'derbyLoss:1':
      case 'red:1': {
        addFans(c.career, club?.id, 1);
        addMedia(c.career, -3);
        if (kind === 'red' && !nat) addManager(c.career, -2);
        if (c.rng.chance(0.3)) c.player.personality.Controversy = clamp(c.player.personality.Controversy + 1, 1, 20);
        const f = fine(c, 0.4);
        news(`${nick} serang wasit setelah laga melawan ${d.opp}`, `"Keputusan wasit malam ini memalukan," kata ${nick}.${f ? ' Federasi langsung bereaksi.' : ''}`, -1, [['blame', 0, club]]);
        return `Kamu meluapkan kekesalan pada wasit.${f}`;
      }
      case 'red:0':
        if (!nat) addManager(c.career, 4);
        addFans(c.career, club?.id, 2);
        if (c.rng.chance(0.2)) c.player.personality.Temperament = clamp(c.player.personality.Temperament + 1, 1, 20);
        news(`${nick} minta maaf atas kartu merahnya`, `"Aku mengecewakan rekan-rekanku. Itu tidak akan terulang," kata ${nick} setelah laga melawan ${d.opp}.`, 0, [['humble', 1, club], ['red', -1, club]]);
        return 'Manajer dan fans memaafkanmu. Kamu belajar dari kesalahan.';
      case 'bad:1':
        addManager(c.career, nat ? 0 : -10);
        addFans(c.career, club?.id, -2);
        addMedia(c.career, -2);
        stress(3);
        news(`${nick} kritik taktik pelatih!`, `"Taktik ini tidak cocok untukku," kata ${nick} setelah kekalahan dari ${d.opp}. Ruang ganti dikabarkan memanas.`, -1, [['critic', 0, club]]);
        return 'Komentarmu jadi berita utama. Manajer sangat tidak senang.';
      default:
        // tidak ada komentar
        addMedia(c.career, -3);
        stress(-2);
        news(`${nick} menolak bicara kepada wartawan`, `${nick} berjalan melewati mixed zone tanpa sepatah kata pun setelah laga melawan ${d.opp}.`, 0, [['quiet', 0, club]]);
        return 'Kamu langsung ke bus tim. Wartawan kecewa, tapi kepalamu lebih tenang.';
    }
  },
};
