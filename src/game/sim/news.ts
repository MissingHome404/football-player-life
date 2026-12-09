// Berita & reaksi fans: tiap minggu media fiktif menulis tentang laga-lagamu, liga, rumor transfer,
// cedera, pencapaian, dan gosip. Laga-lagamu juga mendapat komentar netizen yang nadanya ikut
// ditentukan performa, hubungan dengan fans, dan kepribadianmu. Komentar pedas bisa menambah stres
// (tergantung Pressure & Temperament), pujian bisa menenangkan.

import type { Career, Club, FanComment, LeagueSeason, MatchRecord, NewsItem, NewsKind, Player, World } from '../types';
import { Rng, clamp } from '../rng';
import { fullName } from '../gen/names';
import { countryName } from './national';
import { standings, lastPlayedRound } from './season';

export const NEWS_LIMIT = 80;
export const NEWS_KIND_LABEL: Record<NewsKind, string> = {
  match: 'Laga',
  league: 'Liga',
  transfer: 'Transfer',
  injury: 'Cedera',
  milestone: 'Rekor',
  gossip: 'Gosip',
  intl: 'Timnas',
  award: 'Prestasi',
  world: 'Dunia',
};

const SENIOR = new Set(['Liga', 'Piala', 'Kontinental', 'Timnas']);
const NATIONAL_PAPERS = ['Kabar Bola', 'Tribun Lapangan', 'Sorotan Sport', 'Harian Gol', 'Warta Olahraga'];
const TABLOIDS = ['Gosip Lapangan', 'Tabloid Bintang Bola', 'Kamera Malam'];

/** Nama panggilan pemain kita di berita & komentar fans */
export const nickOf = (p: Player) => p.lastName || p.firstName;

function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 12);
}

/** Nama akun netizen fiktif: fans klub, fans lawan, atau akun umum */
export function fanHandle(rng: Rng, club?: Club | { name: string; city?: string }, rival = false): string {
  const base = club ? slug(rng.chance(0.5) && 'city' in club && club.city ? club.city : club.name) : '';
  const opts = club
    ? rival
      ? [`${base}_sejati`, `${base}army`, `real_${base}`, `${base}_fc_fans`]
      : [`${base}_ultras`, `${base}mania`, `${base}_til_die`, `tribun_${base}`, `${base}_sejak_kecil`]
    : ['bola_garis_keras', 'analis_kursi', 'pundit_warung', 'bola_tiap_hari', 'mata_elang_bola', 'si_paling_taktik'];
  const h = rng.pick(opts);
  return `@${h}${rng.chance(0.4) ? rng.int(7, 99) : ''}`;
}

const pick = (rng: Rng, xs: string[], vars: Record<string, string | number>) =>
  rng.pick(xs).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

const FAN_TEXT = {
  hattrick: ['HATTRICK! {nick} bukan manusia 🔥🔥🔥', 'Bingkai bola ini, simpan di museum klub. {nick}!!', 'Tiga gol. Tiga! Kasih kontrak seumur hidup sekarang juga'],
  goals: ['{nick} lagi panas-panasnya 🔥', 'Gol {nick} bikin satu stadion merinding', 'Beli tiket cuma buat lihat {nick} cetak gol. Worth it', '{nick} harus dipanggil timnas!'],
  hero: ['{nick} pahlawan malam ini 🙌', 'Kalau bukan karena {nick}, kita sudah kalah', 'MOTM tanpa debat: {nick}'],
  good: ['Kerja keras {nick} luar biasa hari ini', 'Rating {rating}? Pantas. {nick} main bagus', '{nick} makin matang tiap minggu', 'Ini yang kita mau dari {nick} 👏'],
  ok: ['Lumayan, tapi {nick} masih bisa lebih', '{nick} biasa saja. Butuh konsistensi', 'Main aman terus, kapan berani ambil risiko {nick}?', 'Tidak jelek, tidak spesial'],
  bad: ['{nick} main seperti belum bangun tidur', 'Gaji besar, main kecil. {nick} kenapa sih', 'Cadangkan {nick} minggu depan', 'Rating {rating} itu masih kebaikan hati 🙄', 'Jual saja {nick}!'],
  red: ['Kartu merah bodoh. {nick} bikin tim rugi', 'Emosi {nick} harus diatur. Kita main 10 orang gara-gara dia', 'Kontrol diri, {nick}!'],
  bench: ['Kenapa {nick} nggak dimainkan??', 'Pelatih harus kasih {nick} kesempatan', 'Mainkan {nick}, dia lebih lapar dari yang di lapangan', '{nick} di bangku lagi... sabar ya'],
  win: ['Tiga poin! Kita on fire 💪', 'Menang itu wajib. Mantap', 'Lanjutkan, puncak klasemen menunggu'],
  draw: ['Satu poin, lumayan lah', 'Harusnya bisa menang ini', 'Imbang lagi... penyelesaian akhir harus diperbaiki'],
  loss: ['Satu tim main jelek hari ini', 'Malu. Harus ada evaluasi', 'Sudah, jangan cari kambing hitam, semua harus lebih baik'],
  rivalGood: ['{nick} overrated. Lihat saja minggu depan', 'Beruntung saja itu, {nick} biasa saja', 'Hmm... {nick} lumayan juga ternyata 😤'],
  rivalBad: ['Ini pemain yang katanya bintang? 😂', '{nick} cuma jago di media sosial', 'Terima kasih {nick} untuk poinnya 😂'],
  injury: ['Cepat sembuh {nick} 🙏', 'Semoga cederanya tidak parah, kita butuh {nick}', 'Jaga badan, {nick}. Kami tunggu kembali'],
  welcome: ['Selamat datang {nick}! 💙', 'Akhirnya resmi! Siap lihat {nick} di stadion kita', 'Transfer terbaik musim ini, percaya deh'],
  farewell: ['Pengkhianat. Semoga gagal di sana', 'Terima kasih untuk semuanya, {nick}. Sukses di klub baru', 'Pergi demi uang ya {nick}? Oke'],
  gossip: ['Profesional dong {nick}, jangan pesta terus', 'Namanya juga anak muda, biarin', 'Pantas mainnya loyo 🙄', 'Hidupnya {nick}, urusannya dia'],
  milestone: ['Legenda in the making 🐐', 'Selamat {nick}! Masih banyak lagi', 'Dari awal aku sudah yakin sama {nick}'],
  call: ['Akhirnya! {nick} pantas di timnas', 'Bangga! Bawa nama klub kita ke timnas, {nick}', 'Ada yang lebih pantas sebenarnya, tapi oke'],
};

export function comments(
  rng: Rng,
  n: number,
  moods: [keyof typeof FAN_TEXT, 1 | 0 | -1, Club | { name: string; city?: string } | undefined, boolean?][],
  vars: Record<string, string | number>,
  hype: number,
): FanComment[] {
  const out: FanComment[] = [];
  const used = new Set<string>();
  for (let i = 0; i < n && moods.length; i++) {
    const [key, mood, club, rival] = rng.pick(moods);
    let text = pick(rng, FAN_TEXT[key], vars);
    if (used.has(text)) text = pick(rng, FAN_TEXT[key], vars);
    if (used.has(text)) continue;
    used.add(text);
    const likes = Math.round(rng.float(0.2, 1.2) * hype * (i === 0 ? 2 : 1));
    out.push({ user: fanHandle(rng, club, rival), text, likes, mood });
  }
  return out.sort((a, b) => b.likes - a.likes);
}

/** Seberapa ramai komentar (jumlah like) dari jumlah follower & reputasi */
export function hypeOf(career: Career, p: Player): number {
  const f = career.social?.followers ?? 500;
  return clamp(Math.round(Math.sqrt(f) * 0.6 + p.reputation.home * 2), 5, 25000);
}

interface Ctx {
  world: World;
  prev: Career;
  career: Career;
  before: Player;
  player: Player;
  games: MatchRecord[];
  seasons: Record<string, LeagueSeason>;
  rng: Rng;
  notes: string[];
}

function paperFor(c: Ctx, club: Club | undefined, local = false): string {
  if (local && club) return `Suara ${club.city}`;
  return c.rng.pick(NATIONAL_PAPERS);
}

/** Tambah satu berita (juga dipakai event inbox, mis. jawaban konferensi pers jadi judul berita) */
export function addNews(career: Career, item: Omit<NewsItem, 'id' | 'date'>) {
  const news = (career.news ??= []);
  news.unshift({ id: `n${career.week}-${news.length}-${item.kind}`, date: career.currentDate, ...item });
  if (news.length > NEWS_LIMIT) news.length = NEWS_LIMIT;
}
const push = (c: Ctx, item: Omit<NewsItem, 'id' | 'date'>) => addNews(c.career, item);
export const paper = (rng: Rng) => rng.pick(NATIONAL_PAPERS);

const resultMood = (s: [number, number]): ['win' | 'draw' | 'loss', 1 | 0 | -1] => (s[0] > s[1] ? ['win', 1] : s[0] < s[1] ? ['loss', -1] : ['draw', 0]);
const resultWord = (s: [number, number]) => (s[0] > s[1] ? 'menang' : s[0] < s[1] ? 'kalah' : 'imbang');
const scoreStr = (s: [number, number]) => `${s[0]}-${s[1]}`;

/** Berita laga + komentar fans untuk satu laga pemain kita */
function matchNews(c: Ctx, m: MatchRecord): number {
  const { player: p, rng } = c;
  const nick = nickOf(p);
  const club = p.contract ? c.world.clubs.find((k) => k.id === p.contract!.clubId) : undefined;
  const nat = m.comp === 'Timnas' || m.comp === 'Timnas U20';
  const myFans = nat ? { name: countryName(p.nationalityId) } : club;
  const opp = m.opponentId ? c.world.clubs.find((k) => k.id === m.opponentId) : undefined;
  const oppFans = opp ?? { name: m.opponent };
  const r = m.rating ?? 6.5;
  const res = resultWord(m.score);
  const sc = scoreStr(m.score);
  const vars = { nick, rating: r.toFixed(1), team: m.team, opp: m.opponent, score: sc };
  const played = m.minutes > 0;
  const benched = m.status === 'Cadangan' && !played;
  if (!played && !benched) return 0;
  const big = SENIOR.has(m.comp);
  const notable = played && (m.goals > 0 || m.assists > 0 || m.motm || m.card || r >= 7.6 || r <= 5.8);
  if (!big && !notable) return 0;

  let title: string;
  let tone: 1 | 0 | -1 = 0;
  const moods: Parameters<typeof comments>[2] = [];
  const winner = res === 'menang' && m.goals > 0 && m.score[0] - m.score[1] === 1;
  if (benched) {
    title = `${m.team} ${res} ${sc} lawan ${m.opponent}, ${nick} tak dimainkan`;
    moods.push(['bench', 0, myFans], ['bench', 0, myFans], [...resultMood(m.score), myFans]);
  } else if (m.card === 'R' || m.card === 'YR') {
    title = `Kartu merah ${nick} rugikan ${m.team}`;
    tone = -1;
    moods.push(['red', -1, myFans], ['red', -1, myFans], ['rivalBad', -1, oppFans, true]);
  } else if (m.goals >= 3) {
    title = `HATTRICK! ${nick} hancurkan ${m.opponent}`;
    tone = 1;
    moods.push(['hattrick', 1, myFans], ['hattrick', 1, myFans], ['goals', 1, myFans], ['rivalGood', -1, oppFans, true]);
  } else if (m.goals + m.assists >= 3) {
    title = `${nick} terlibat dalam ${m.goals + m.assists} gol, ${m.team} ${res} ${sc}`;
    tone = 1;
    moods.push(['hero', 1, myFans], ['goals', 1, myFans], ['good', 1, myFans], ['rivalGood', -1, oppFans, true]);
  } else if (m.goals === 2) {
    title = res === 'menang' ? `Dua gol ${nick} bawa ${m.team} menang ${sc}` : `Brace ${nick} belum cukup, ${m.team} ${res} ${sc}`;
    tone = 1;
    moods.push(['goals', 1, myFans], ['goals', 1, myFans], ['good', 1, myFans], ['rivalGood', -1, oppFans, true]);
  } else if (winner) {
    title = `${nick} jadi pahlawan, ${m.team} menang ${sc}`;
    tone = 1;
    moods.push(['hero', 1, myFans], ['goals', 1, myFans], ['win', 1, myFans], ['rivalGood', -1, oppFans, true]);
  } else if (m.goals === 1) {
    title = res === 'kalah' ? `Gol ${nick} tak cukup, ${m.team} takluk ${sc}` : `${nick} mencetak gol, ${m.team} ${res} ${sc}`;
    tone = res === 'kalah' ? 0 : 1;
    moods.push(['goals', 1, myFans], [...resultMood(m.score), myFans], ['good', 1, myFans]);
  } else if (m.motm || r >= 7.6) {
    title = `${nick} bintang lapangan saat ${m.team} ${res} ${sc}`;
    tone = 1;
    moods.push(['hero', 1, myFans], ['good', 1, myFans], ['good', 1, myFans], ['rivalGood', -1, oppFans, true]);
  } else if (r <= 5.8) {
    title = `Malam kelam ${nick}, ${m.team} ${res} ${sc}`;
    tone = -1;
    moods.push(['bad', -1, myFans], ['bad', -1, myFans], ['rivalBad', -1, oppFans, true], ['ok', 0, myFans]);
  } else {
    title = `${m.team} ${res} ${sc} lawan ${m.opponent}`;
    const good = r >= 7;
    moods.push([good ? 'good' : r < 6.3 ? 'bad' : 'ok', good ? 1 : r < 6.3 ? -1 : 0, myFans], [...resultMood(m.score), myFans], ['ok', 0, myFans]);
  }
  if (m.assists > 0 && !benched) moods.push(['good', 1, myFans]);
  // hubungan dengan fans klub menggeser nada komentar
  const fanRel = nat ? 0 : club ? (c.career.rel.fans[club.id] ?? 0) : 0;
  if (fanRel >= 40) moods.push(['good', 1, myFans]);
  if (fanRel <= -30) moods.push(['bad', -1, myFans]);

  const stage = m.stage ? ` (${m.stage})` : m.comp !== 'Liga' ? ` (${m.comp})` : '';
  const line = played
    ? `${nick} bermain ${m.minutes} menit dengan rating ${r.toFixed(1)}${m.goals ? `, mencetak ${m.goals} gol` : ''}${m.assists ? `, ${m.assists} assist` : ''}${m.motm ? ' dan terpilih pemain terbaik' : ''}.`
    : `${nick} hanya duduk di bangku cadangan sepanjang laga.`;
  const scorers = (m.scorers ?? []).filter((s) => s[1] === 0).map((s) => `${s[2]} ${s[0]}'`);
  const fixed = m.home ? `${m.team} ${res} ${sc} saat menjamu ${m.opponent}${stage}.` : `${m.team} ${res} ${sc} di kandang ${m.opponent}${stage}.`;
  const fans = comments(rng, rng.int(3, 5), moods, vars, hypeOf(c.career, p));
  push(c, {
    kind: 'match',
    source: paperFor(c, nat ? undefined : club, !nat && rng.chance(0.4)),
    title,
    body: `${fixed} ${line}${scorers.length ? ` Gol ${m.team}: ${scorers.join(', ')}.` : ''}`,
    me: true,
    tone,
    fans,
  });
  // mood komentar dibaca pemain: pujian menenangkan, hujatan menambah stres (tergantung mental)
  return fans.reduce((a, f) => a + f.mood, 0);
}

function leagueNews(c: Ctx, leagueId: string, me: boolean): void {
  const s = c.seasons[leagueId];
  const league = c.world.leagues.find((l) => l.id === leagueId);
  if (!s || !league) return;
  const r = lastPlayedRound(s);
  if (r < 1) return;
  const name = (id: string) => c.world.clubs.find((k) => k.id === id)?.name ?? id;
  const table = standings(s);
  const [a, b] = table;
  const gap = a.pts - b.pts;
  const left = s.rounds.length - 1 - r;
  // laga paling mencolok di pekan terakhir
  let big: { h: string; a: string; sc: [number, number] } | null = null;
  s.rounds[r].forEach(([h, aw], i) => {
    const res = s.results[r][i];
    if (!res) return;
    const d = Math.abs(res[0] - res[1]);
    if (d >= 3 && (!big || d > Math.abs(big.sc[0] - big.sc[1]))) big = { h: s.clubs[h], a: s.clubs[aw], sc: res };
  });
  const myClub = me && c.player.contract ? c.player.contract.clubId : undefined;
  const myPos = myClub ? table.findIndex((x) => x.clubId === myClub) + 1 : 0;
  let title: string;
  if (left === 0) title = `${name(a.clubId)} juara ${league.name}!`;
  else if (left <= 4 && gap <= 3) title = `Perebutan gelar memanas: ${name(a.clubId)} vs ${name(b.clubId)}, selisih ${gap} poin`;
  else if (gap >= 8) title = `${name(a.clubId)} melaju sendirian di puncak, unggul ${gap} poin`;
  else if (big && Math.abs((big as { sc: [number, number] }).sc[0] - (big as { sc: [number, number] }).sc[1]) >= 4) {
    const g = big as { h: string; a: string; sc: [number, number] };
    title = `Pesta gol: ${name(g.h)} ${g.sc[0]}-${g.sc[1]} ${name(g.a)}`;
  } else title = `${name(a.clubId)} di puncak ${league.name} setelah pekan ${r + 1}`;
  const parts = [`Klasemen ${league.name} setelah pekan ${r + 1}: ${name(a.clubId)} ${a.pts} poin, ${name(b.clubId)} ${b.pts} poin.`];
  if (big) {
    const g = big as { h: string; a: string; sc: [number, number] };
    if (!title.startsWith('Pesta')) parts.push(`Hasil mencolok: ${name(g.h)} ${g.sc[0]}-${g.sc[1]} ${name(g.a)}.`);
  }
  if (myClub && myPos) {
    const n = table.length;
    const zone = n - league.relegated;
    parts.push(
      myPos === 1
        ? `${name(myClub)} memimpin klasemen.`
        : league.relegated && myPos > zone
          ? `${name(myClub)} terancam degradasi di posisi ${myPos}.`
          : `${name(myClub)} di posisi ${myPos}, ${table[0].pts - table[myPos - 1].pts} poin dari puncak.`,
    );
  }
  push(c, { kind: me ? 'league' : 'world', source: c.rng.pick(NATIONAL_PAPERS), title, body: parts.join(' ') });
}

/** Total laga & gol senior pemain kita */
function seniorTotals(k: Career): { apps: number; goals: number } {
  let apps = 0;
  let goals = 0;
  for (const s of k.stats) {
    if (!SENIOR.has(s.comp)) continue;
    apps += s.apps;
    goals += s.goals;
  }
  return { apps, goals };
}
const APP_MARKS = [1, 50, 100, 150, 200, 250, 300, 400, 500, 600, 700];
const GOAL_MARKS = [1, 10, 25, 50, 100, 150, 200, 250, 300, 400, 500];
const crossed = (marks: number[], a: number, b: number) => marks.filter((x) => a < x && b >= x).pop();

/**
 * Tulis berita minggu ini. Dipanggil di akhir advanceWeek, setelah kontrak & relasi diproses.
 * `seasons` = musim liga setelah laga minggu ini (sebelum pergantian musim).
 */
export function newsWeek(o: {
  world: World;
  prev: Career;
  career: Career;
  before: Player;
  player: Player;
  games: MatchRecord[];
  seasons: Record<string, LeagueSeason>;
  leaguesPlayed: Iterable<string>;
  rng: Rng;
  notes: string[];
}): void {
  const c: Ctx = { ...o };
  const { career, prev, player: p, before, rng, world } = c;
  if (career.retired) return;
  const nick = nickOf(p);
  const name = fullName(p);
  const hype = hypeOf(career, p);
  const club = p.contract ? world.clubs.find((k) => k.id === p.contract!.clubId) : undefined;
  const age = Number(career.currentDate.slice(0, 4)) - Number(p.birthDate.slice(0, 4));

  // 1. Laga-laga minggu ini
  let mood = 0;
  for (const m of [...o.games].sort((a, b) => a.date.localeCompare(b.date))) mood += matchNews(c, m);

  // 2. Liga
  const played = new Set(o.leaguesPlayed);
  const myLeague = club && !p.isYouth ? club.leagueId : undefined;
  if (myLeague && played.has(myLeague) && rng.chance(0.7)) leagueNews(c, myLeague, true);
  // sesekali kabar dari liga terbesar dunia game (dunia terasa hidup)
  const topLeague = [...world.leagues].filter((l) => l.division === 1 && played.has(l.id) && l.id !== myLeague).sort((a, b) => b.reputation - a.reputation)[0];
  if (topLeague && rng.chance(0.35)) leagueNews(c, topLeague.id, false);

  // 3. Transfer: tawaran baru = rumor, pindah klub = resmi
  const prevOffers = new Set(prev.offers.map((x) => x.id));
  const fresh = career.offers.filter((x) => !prevOffers.has(x.id) && x.type !== 'perpanjangan');
  if (fresh.length) {
    const x = fresh[0];
    const k = world.clubs.find((q) => q.id === x.clubId);
    if (k) {
      const others = fresh.length > 1 ? ` ${fresh.length - 1} klub lain juga disebut-sebut memantau.` : '';
      push(c, {
        kind: 'transfer',
        source: rng.pick(NATIONAL_PAPERS),
        title: x.type === 'pinjaman' ? `${k.name} ingin meminjam ${nick}` : `Rumor: ${k.name} incar ${nick}`,
        body: `Menurut sumber dekat klub, ${k.name} sudah mengajukan proposal untuk ${name}${x.fee ? ` senilai sekitar €${Math.round(x.fee).toLocaleString('id-ID')}` : ''}.${others}`,
        me: true,
        fans: club
          ? comments(rng, 3, [['farewell', -1, club], ['ok', 0, club], ['welcome', 1, k]], { nick }, hype)
          : undefined,
      });
    }
  }
  const oldClubId = before.contract?.clubId;
  const newClubId = p.contract?.clubId;
  if (newClubId && oldClubId !== newClubId && club) {
    const old = oldClubId ? world.clubs.find((q) => q.id === oldClubId) : undefined;
    const loan = career.loan && !prev.loan;
    push(c, {
      kind: 'transfer',
      source: paperFor(c, club, true),
      title: loan ? `RESMI: ${nick} dipinjamkan ke ${club.name}` : `RESMI: ${nick} gabung ${club.name}`,
      body: `${club.name} resmi mendatangkan ${name}${old ? ` dari ${old.name}` : ''}. Kontrak berlaku hingga ${p.contract!.expires.slice(0, 4)}, dan ia diproyeksikan sebagai pemain ${p.contract!.role.toLowerCase()}.`,
      me: true,
      tone: 1,
      fans: comments(rng, 4, old ? [['welcome', 1, club], ['welcome', 1, club], ['ok', 0, club], ['farewell', -1, old]] : [['welcome', 1, club], ['ok', 0, club]], { nick }, hype),
    });
  }

  // 4. Cedera
  if (career.injury && !prev.injury) {
    const inj = career.injury;
    push(c, {
      kind: 'injury',
      source: rng.pick(NATIONAL_PAPERS),
      title: `${nick} cedera ${inj.name.toLowerCase()}, absen sekitar ${inj.weeksLeft} minggu`,
      body: `Tim medis ${club?.name ?? 'tim'} memastikan ${name} mengalami ${inj.name.toLowerCase()}${inj.severity ? ` (${inj.severity})` : ''}. Ia diperkirakan menepi sekitar ${inj.weeksLeft} minggu.`,
      me: true,
      tone: -1,
      fans: comments(rng, 3, [['injury', 1, club], ['injury', 1, club], ['ok', 0, club]], { nick }, hype),
    });
  }
  if (!career.injury && prev.injury) {
    push(c, { kind: 'injury', source: paperFor(c, club, true), title: `${nick} kembali berlatih`, body: `Kabar baik untuk ${club?.name ?? 'tim'}: ${name} sudah pulih dan kembali berlatih bersama tim.`, me: true, tone: 1 });
  }

  // 5. Pencapaian: laga & gol senior ke-N
  const t0 = seniorTotals(prev);
  const t1 = seniorTotals(career);
  const app = crossed(APP_MARKS, t0.apps, t1.apps);
  const goal = crossed(GOAL_MARKS, t0.goals, t1.goals);
  if (app === 1) {
    push(c, { kind: 'milestone', source: paperFor(c, club, true), title: `Debut profesional ${nick}!`, body: `${name} akhirnya merasakan laga senior pertamanya di usia ${age} tahun. Awal dari perjalanan panjang?`, me: true, tone: 1, fans: comments(rng, 3, [['milestone', 1, club], ['good', 1, club]], { nick, rating: '' }, hype) });
  } else if (app) {
    push(c, { kind: 'milestone', source: rng.pick(NATIONAL_PAPERS), title: `${nick} capai ${app} laga profesional`, body: `${name} kini sudah tampil ${t1.apps} kali di level senior dengan ${t1.goals} gol.`, me: true, tone: 1, fans: comments(rng, 3, [['milestone', 1, club]], { nick }, hype) });
  }
  if (goal === 1) {
    push(c, { kind: 'milestone', source: paperFor(c, club, true), title: `Gol profesional pertama ${nick}!`, body: `Momen yang tidak akan dilupakan ${name}: gol pertamanya di level senior.`, me: true, tone: 1, fans: comments(rng, 3, [['milestone', 1, club], ['goals', 1, club]], { nick }, hype) });
  } else if (goal) {
    push(c, { kind: 'milestone', source: rng.pick(NATIONAL_PAPERS), title: `${goal} gol! ${nick} cetak sejarah pribadi`, body: `${name} kini mengoleksi ${t1.goals} gol dari ${t1.apps} laga profesional.`, me: true, tone: 1, fans: comments(rng, 3, [['milestone', 1, club], ['goals', 1, club]], { nick }, hype) });
  }

  // 6. Timnas
  const ci = career.intl;
  if (ci?.called === 'senior' && (prev.intl?.calledFor !== ci.calledFor || prev.intl?.called !== 'senior')) {
    const first = !(prev.intl?.caps ?? 0);
    push(c, {
      kind: 'intl',
      source: rng.pick(NATIONAL_PAPERS),
      title: first ? `${nick} dapat panggilan pertama timnas ${countryName(p.nationalityId)}` : `${nick} kembali masuk skuad timnas`,
      body: `Pelatih timnas ${countryName(p.nationalityId)} memasukkan ${name} ke skuad${first ? ' untuk pertama kalinya' : ''}.`,
      me: true,
      tone: 1,
      fans: comments(rng, 3, [['call', 1, club], ['call', 1, { name: countryName(p.nationalityId) }]], { nick }, hype),
    });
  }

  // 7. Trofi & penghargaan
  const newTrophies = (career.trophies ?? []).slice((prev.trophies ?? []).length);
  for (const t of newTrophies) {
    push(c, { kind: 'award', source: rng.pick(NATIONAL_PAPERS), title: `JUARA! ${t.team} angkat trofi ${t.name}`, body: `${t.team} juara ${t.name} musim ${t.season}, dan ${name} ikut jadi bagian dari skuad juara.`, me: true, tone: 1, fans: comments(rng, 3, [['win', 1, club], ['milestone', 1, club]], { nick }, hype) });
  }
  const newAwards = (career.awards ?? []).slice(0, Math.max(0, (career.awards ?? []).length - (prev.awards ?? []).length));
  for (const a of newAwards) {
    push(c, { kind: 'award', source: rng.pick(NATIONAL_PAPERS), title: `${nick} raih ${a.name}`, body: `${name} dinobatkan sebagai ${a.name} musim ${a.season}${a.detail ? ` (${a.detail})` : ''}.`, me: true, tone: 1 });
  }

  // 8. Manajer baru di klubmu
  const mgr = career.rel.manager;
  if (mgr && prev.rel.manager && mgr.staffId !== prev.rel.manager.staffId && prev.rel.clubId === career.rel.clubId && club) {
    const st = world.staff.find((x) => x.id === mgr.staffId);
    push(c, { kind: 'league', source: paperFor(c, club, true), title: `Era baru di ${club.name}: ${st ? fullName(st) : 'manajer baru'} ditunjuk`, body: `${club.name} resmi berganti pelatih. Semua pemain, termasuk ${nick}, harus membuktikan diri lagi.` });
  }

  // 9. Gosip: pesta, asmara, citra media sosial
  const ctrl = p.personality.Controversy ?? 10;
  if (career.plan.activity === 'pesta' && rng.chance(0.15 + ctrl / 80 + Math.min(0.2, hype / 20000))) {
    push(c, {
      kind: 'gossip',
      source: rng.pick(TABLOIDS),
      title: `${nick} tertangkap kamera berpesta sampai pagi`,
      body: `Foto ${name} di sebuah klub malam beredar luas di media sosial. Pihak ${club?.name ?? 'klub'} belum berkomentar.`,
      me: true,
      tone: -1,
      fans: comments(rng, 4, [['gossip', -1, club], ['gossip', 0, club], ['gossip', -1, undefined]], { nick }, hype),
    });
    career.rel.media = clamp(career.rel.media - 2, -100, 100);
    if (club) career.rel.fans[club.id] = clamp((career.rel.fans[club.id] ?? 0) - 1, -100, 100);
    c.notes.push('📰 Fotomu saat berpesta masuk tabloid. Media dan fans sedikit kecewa.');
  }
  if (career.rel.partner && !prev.rel.partner) {
    push(c, { kind: 'gossip', source: rng.pick(TABLOIDS), title: `Asmara: ${nick} dikabarkan dekat dengan ${career.rel.partner.name}`, body: `${name} beberapa kali terlihat makan malam bersama ${career.rel.partner.name}. Netizen langsung heboh.`, me: true });
  } else if (career.rel.partner?.stage === 'menikah' && prev.rel.partner?.stage !== 'menikah') {
    push(c, { kind: 'gossip', source: rng.pick(TABLOIDS), title: `${nick} resmi menikah dengan ${career.rel.partner.name}`, body: `Selamat! ${name} dan ${career.rel.partner.name} menggelar pernikahan dihadiri keluarga dan rekan setim.`, me: true, tone: 1 });
  }

  // 10. Komentar netizen dibaca pemain: efek kecil ke stres
  if (mood) {
    const thick = (p.mental.Composure ?? 10) / 2 + (p.personality.Pressure ?? 10) / 2; // 1..20
    const temper = p.personality.Temperament ?? 10;
    let d = 0;
    if (mood <= -3) d = Math.round(clamp((14 - thick) / 3 + (10 - temper) / 6, 0, 4));
    else if (mood >= 4) d = -1;
    if (d) {
      career.stress = clamp(career.stress + d, 0, 100);
      c.notes.push(d > 0 ? `📱 Komentar pedas netizen membuatmu kepikiran (stres +${d}).` : '📱 Pujian netizen membuatmu lebih tenang (stres -1).');
    }
  }

  if (career.news && career.news.length > NEWS_LIMIT) career.news.length = NEWS_LIMIT;
}

/** Jumlah berita yang belum dibaca */
export const unreadNews = (career: Career) => (career.news ?? []).filter((n) => n.date > (career.newsSeen ?? '')).length;
