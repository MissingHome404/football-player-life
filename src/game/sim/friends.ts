// v0.70 Teman & ruang ganti: tingkat persahabatan, chemistry dengan sahabat di lapangan (duet),
// reuni dengan sahabat lama di kubu lawan, menyambut pemain baru, sahabat pensiun, dan kejadian
// sehari-hari bersama rekan setim (pernikahan, ulang tahun, karaoke tim, tukar kado, berebut eksekusi).

import type { Career, Mate, MatchRecord, Player, World } from '../types';
import type { EventCtx, EventDef } from './events';
import { Rng, clamp } from '../rng';
import { fullName } from '../gen/names';
import { addManager, setMate } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';
import { addMoment } from './moments';
import { groupOf } from './match';

/** Tingkat persahabatan dari nilai relasi */
export function friendLevel(v: number): string {
  return v >= 70 ? 'Seperti saudara' : v >= 45 ? 'Sahabat' : v >= 25 ? 'Teman dekat' : v >= 0 ? 'Teman' : 'Renggang';
}

const bound = (v: number) => clamp(Math.round(v * 10) / 10, -100, 100);

/** Ubah relasi dengan satu rekan tertentu */
export function bumpMate(career: Career, playerId: string, d: number) {
  const m = career.rel.mates.find((x) => x.playerId === playerId);
  if (m) m.value = bound(m.value + d);
}

/** Semua rekan di klub sekarang (sahabat, mentor, rival) */
export function bumpClubMates(career: Career, d: number) {
  for (const m of career.rel.mates) if (m.clubId === career.rel.clubId) m.value = bound(m.value + d);
}

/** Sahabat terdekat (di klub sekarang kalau `here`) */
export function bestFriend(career: Career, here = true, min = 0): Mate | undefined {
  return career.rel.mates
    .filter((m) => m.tag === 'sahabat' && m.value >= min && (!here || m.clubId === career.rel.clubId))
    .sort((a, b) => b.value - a.value)[0];
}

/** Sahabat (relasi 40+) di klub yang ikut bermain: bonus chemistry di match engine */
export const CHEM_MIN = 40;
export function chemistryFriend(career: Career, ids: Set<string>): Mate | undefined {
  return career.rel.mates.filter((m) => m.tag === 'sahabat' && m.value >= CHEM_MIN && m.clubId === career.rel.clubId && ids.has(m.playerId)).sort((a, b) => b.value - a.value)[0];
}
export const chemBonus = (m: Mate) => (m.value >= 70 ? 1.5 : 1);

const DUO_MARKS = [5, 10, 20, 35, 50];

const log = (career: Career) => (career.friends ??= { duos: {}, seen: [] });

/**
 * Akhir minggu: hitung duet dengan sahabat, reuni dengan sahabat lama di kubu lawan, sambut pemain baru,
 * dan kabar sahabat yang gantung sepatu.
 */
export function friendsWeek(o: { world: World; prevWorld: World; career: Career; prev: Career; player: Player; games: MatchRecord[]; notes: string[] }) {
  const { world, prevWorld, career, prev, player: p, games, notes } = o;
  if (career.retired) return;
  const rng = new Rng(`${career.characterSeed}:friends:${career.week}`);
  const f = log(career);
  const date = career.currentDate;

  // 1. duet dengan sahabat di lapangan
  for (const g of games) {
    if (!g.duo || !g.minutes) continue;
    const d = (f.duos[g.duo.id] ??= { name: g.duo.name, apps: 0, links: 0 });
    const before = d.links;
    d.apps++;
    d.links += g.duo.links;
    bumpMate(career, g.duo.id, 0.5 + g.duo.links);
    const mark = DUO_MARKS.find((x) => before < x && d.links >= x);
    if (mark) {
      notes.push(`🤝 Duetmu dengan ${d.name} sudah menghasilkan ${d.links} gol.`);
      addNews(career, {
        kind: 'match',
        source: paper(rng),
        me: true,
        tone: 1,
        title: `Duet maut ${nickOf(p)} dan ${d.name}`,
        body: `Sudah ${d.links} gol lahir dari kombinasi ${nickOf(p)} dan sahabatnya, ${d.name}. Di luar lapangan pun mereka tak terpisahkan.`,
        fans: comments(rng, 3, [['heart', 1, undefined]], { nick: nickOf(p) }, hypeOf(career, p)),
      });
      if (mark === 10 || mark === 35) addMoment(career, { key: `duo:${g.duo.id}:${mark}`, date, kind: 'friend', title: `Duet maut dengan ${d.name}: ${mark} gol bersama` });
    }
  }

  // 2. reuni: melawan klub tempat sahabat lama bermain (sekali per sahabat per musim)
  for (const g of games) {
    if (!g.opponentId) continue;
    const old = career.rel.mates.find((m) => m.tag === 'sahabat' && m.value >= 25 && m.clubId === g.opponentId && m.clubId !== career.rel.clubId);
    if (!old) continue;
    const key = `reunion:${old.playerId}:${g.season}`;
    if (f.seen.includes(key)) continue;
    f.seen.push(key);
    bumpMate(career, old.playerId, 3);
    const won = g.score[0] > g.score[1];
    notes.push(`🤝 Reuni dengan ${old.name} di kubu ${g.opponent}. ${won ? 'Kamu menang, dia traktir makan malam.' : g.score[0] < g.score[1] ? 'Dia menang dan tidak berhenti meledekmu.' : 'Hasil imbang, kalian bertukar jersey.'}`);
    if (!(career.moments ?? []).some((m) => m.key.startsWith(`reunion:${old.playerId}`))) {
      addMoment(career, { key: `reunion:${old.playerId}:${g.date}`, date: g.date, kind: 'friend', title: `Berhadapan dengan sahabat lama, ${old.name}`, text: `${g.team} ${g.score[0]}-${g.score[1]} ${g.opponent}` });
    }
  }

  // 3. sahabat dekat yang gantung sepatu (hilang dari daftar pemain dunia)
  for (const m of prev.rel.mates) {
    if (m.tag !== 'sahabat' || m.value < 35) continue;
    if (career.rel.mates.some((x) => x.playerId === m.playerId)) continue;
    if (world.players.some((q) => q.id === m.playerId)) continue;
    career.inbox.unshift({
      id: `w${career.week}-friend-retire-${m.playerId}`,
      date,
      from: m.name,
      title: `${m.name} gantung sepatu`,
      body: `Sahabatmu ${m.name} mengumumkan pensiun. Dia mengirim foto lama kalian berdua dengan pesan: "Terima kasih sudah jadi saudaraku di lapangan. Sekarang giliranmu membuat kita bangga."`,
    });
    addMoment(career, { key: `friendretire:${m.playerId}`, date, kind: 'friend', title: `Sahabatmu ${m.name} pensiun` });
    career.stress = clamp(career.stress + 2, 0, 100);
  }

  // 4. sahabat naik jadi "seperti saudara"
  for (const m of career.rel.mates) {
    if (m.tag !== 'sahabat' || m.value < 70 || f.seen.includes(`brother:${m.playerId}`)) continue;
    f.seen.push(`brother:${m.playerId}`);
    notes.push(`🤝 ${m.name} sekarang sudah seperti saudaramu sendiri.`);
    addMoment(career, { key: `brother:${m.playerId}`, date, kind: 'friend', title: `${m.name} jadi sahabat seperti saudara` });
  }
  if (f.seen.length > 200) f.seen = f.seen.slice(-200);

  // 5. pemain baru datang ke klubmu
  const clubId = career.rel.clubId;
  if (clubId && p.contract?.clubId === clubId && !p.isYouth) {
    const before = new Set(prevWorld.players.filter((q) => q.contract?.clubId === clubId).map((q) => q.id));
    const arrivals = world.players.filter((q) => q.contract?.clubId === clubId && !q.isUser && !q.isYouth && !before.has(q.id) && !career.rel.mates.some((m) => m.playerId === q.id));
    const last = career.cooldowns['newcomer_welcome'];
    if (arrivals.length && (last === undefined || career.week - last >= 12) && rng.chance(0.6)) {
      const q = rng.pick(arrivals);
      const foreign = q.nationalityId !== world.clubs.find((c) => c.id === clubId)?.countryId;
      const same = groupOf(q.mainPosition) === groupOf(p.mainPosition);
      career.cooldowns['newcomer_welcome'] = career.week;
      career.inbox.unshift({
        id: `w${career.week}-newcomer-${q.id}`,
        date,
        from: 'Ruang ganti',
        title: `Rekan baru: ${fullName(q)}`,
        body: `${fullName(q)} (${q.mainPosition}) baru saja bergabung${foreign ? ' dari luar negeri dan belum kenal siapa pun di kota ini' : ''}. ${same ? 'Dia bermain di posisi yang sama denganmu. ' : ''}Bagaimana kamu menyambutnya?`,
        eventId: 'newcomer_welcome',
        data: { playerId: q.id, foreign: foreign ? 1 : 0, same: same ? 1 : 0 },
        choices: [
          { label: foreign ? 'Ajak keliling kota dan bantu cari rumah' : 'Ajak makan malam bareng anak-anak', hint: 'Bisa jadi sahabat baru' },
          { label: 'Sapa seperlunya', hint: 'Biasa saja' },
          { label: same ? 'Tunjukkan siapa pemilik posisi ini' : 'Biarkan dia membuktikan diri dulu', hint: same ? 'Persaingan memanas, kamu lebih percaya diri' : 'Kamu tetap jaga jarak' },
        ],
      });
    }
  }
}

/** Rekan di klub sekarang (untuk event): sahabat terdekat */
const friendHere = (c: EventCtx, min = 0) => bestFriend(c.career, true, min);
const friendAny = (c: EventCtx, min = 0) => bestFriend(c.career, false, min);
const seen = (c: EventCtx, key: string) => (c.career.friends?.seen ?? []).includes(key);
const mark = (c: EventCtx, key: string) => log(c.career).seen.push(key);
const atClub = (c: EventCtx) => !!c.club && c.player.contract?.clubId === c.club.id && !c.player.isYouth;
const eur = (v: number) => `€${Math.round(v).toLocaleString('id-ID')}`;

export const FRIEND_EVENTS: EventDef[] = [
  {
    id: 'newcomer_welcome',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Ruang ganti', title: 'Rekan baru', body: '' }),
    resolve: (c, choice, msg) => {
      const q = c.world.players.find((x) => x.id === msg.data?.playerId);
      if (!q) return 'Dia sudah tidak di klub.';
      const foreign = !!msg.data?.foreign;
      if (choice === 0) {
        setMate(c.career, q, 'sahabat', foreign ? 38 : 30);
        c.career.money = Math.round((c.career.money - 60 * c.econ) * 100) / 100;
        c.career.stress = clamp(c.career.stress - 2, 0, 100);
        return foreign
          ? `Kamu mengajak ${q.firstName} keliling kota dan menemaninya melihat beberapa rumah. Dia bilang kamu orang pertama yang membuatnya merasa diterima.`
          : `Makan malam bareng anak-anak berjalan seru. ${q.firstName} ternyata humoris, kalian cepat akrab.`;
      }
      if (choice === 1) return `Kamu menjabat tangannya dan kembali ke latihan.`;
      if (msg.data?.same) {
        setMate(c.career, q, 'rival', -15);
        addConfidence(c.career, 2);
        return `Di sesi latihan pertama kamu langsung mengejarnya di setiap bola. Pesannya jelas: posisi ini milikmu.`;
      }
      return `Kamu menunggu dia membuktikan diri dulu sebelum akrab.`;
    },
  },
  {
    id: 'friend_wedding',
    cooldown: 40,
    weight: (c) => {
      const m = friendAny(c, 45);
      return m && !seen(c, `wed:${m.playerId}`) ? 0.3 : 0;
    },
    create: (c) => {
      const m = friendAny(c, 45)!;
      const far = m.clubId !== c.career.rel.clubId;
      return {
        from: m.name,
        title: `Undangan pernikahan ${m.name}`,
        body: `${m.name} akan menikah bulan depan dan memintamu jadi salah satu pendamping pengantin pria.${far ? ' Acaranya di kota lain, jadi kamu harus terbang setelah laga.' : ''}`,
        eventId: 'friend_wedding',
        data: { playerId: m.playerId, far: far ? 1 : 0 },
        choices: [
          { label: 'Datang dan jadi pendamping pengantin', hint: `Sekitar ${eur((far ? 900 : 300) * c.econ)}, persahabatan naik besar` },
          { label: 'Tidak bisa datang, kirim hadiah mewah', hint: `Sekitar ${eur(1500 * c.econ)}` },
          { label: 'Minta maaf, jadwalmu terlalu padat', hint: 'Dia kecewa' },
        ],
      };
    },
    resolve: (c, choice, msg) => {
      const id = String(msg.data?.playerId ?? '');
      const name = c.career.rel.mates.find((m) => m.playerId === id)?.name ?? 'Sahabatmu';
      mark(c, `wed:${id}`);
      if (choice === 0) {
        c.career.money = Math.round((c.career.money - (msg.data?.far ? 900 : 300) * c.econ) * 100) / 100;
        bumpMate(c.career, id, 12);
        c.career.stress = clamp(c.career.stress - 4, 0, 100);
        if (msg.data?.far) c.career.fitness = clamp(c.career.fitness - 4, 0, 100);
        addMoment(c.career, { key: `wed:${id}`, date: c.career.currentDate, kind: 'friend', title: `Jadi pendamping pengantin di pernikahan ${name}` });
        return `Pidato pendamping pengantinmu membuat semua tamu tertawa lalu menangis. ${name} memelukmu lama sekali.`;
      }
      if (choice === 1) {
        c.career.money = Math.round((c.career.money - 1500 * c.econ) * 100) / 100;
        bumpMate(c.career, id, 4);
        return `${name} berterima kasih atas hadiahnya, meski dia berharap kamu bisa datang.`;
      }
      bumpMate(c.career, id, -8);
      return `${name} bilang dia mengerti, tapi balasan pesannya terasa dingin.`;
    },
  },
  {
    id: 'friend_birthday',
    cooldown: 26,
    weight: (c) => (atClub(c) && friendHere(c, 20) ? 0.45 : 0),
    create: (c) => {
      const m = friendHere(c, 20)!;
      return {
        from: m.name,
        title: `Pesta ulang tahun ${m.name}`,
        body: `${m.name} mengadakan pesta ulang tahun di rumahnya malam ini. Separuh skuad datang, dan ada lusinan kamera ponsel.`,
        eventId: 'friend_birthday',
        data: { playerId: m.playerId },
        choices: [
          { label: 'Datang dan hidupkan pesta', hint: 'Seru, tapi bisa jadi bahan tabloid' },
          { label: 'Datang sebentar, pulang sebelum larut', hint: 'Aman' },
          { label: 'Tidak datang, istirahat', hint: 'Dia sedikit kecewa' },
        ],
      };
    },
    resolve: (c, choice, msg) => {
      const id = String(msg.data?.playerId ?? '');
      const k = c.career;
      if (choice === 0) {
        bumpMate(k, id, 8);
        k.stress = clamp(k.stress - 5, 0, 100);
        k.fitness = clamp(k.fitness - 3, 0, 100);
        if (c.rng.chance(0.25)) {
          addManager(k, -3);
          addNews(k, { kind: 'gossip', source: paper(c.rng), me: true, tone: -1, title: `${nickOf(c.player)} berjoget sampai pagi`, body: 'Video pesta ulang tahun rekan setimnya beredar luas. Manajer disebut tidak senang.' });
          return 'Pestanya luar biasa, tapi video kamu berjoget di atas meja tersebar ke mana-mana. Manajer memanggilmu ke ruangannya.';
        }
        return 'Kamu jadi bintang pesta. Malam yang tidak akan dilupakan siapa pun.';
      }
      if (choice === 1) {
        bumpMate(k, id, 4);
        k.stress = clamp(k.stress - 2, 0, 100);
        return 'Kamu datang membawa kado, ikut meniup lilin, lalu pulang tepat waktu.';
      }
      bumpMate(k, id, -3);
      return 'Kamu mengirim ucapan lewat pesan. Dia membalas dengan satu emoji.';
    },
  },
  {
    id: 'team_karaoke',
    cooldown: 24,
    weight: (c) => (atClub(c) && c.career.rel.mates.some((m) => m.clubId === c.career.rel.clubId) ? 0.35 : 0),
    create: () => ({
      from: 'Kapten tim',
      title: 'Malam karaoke tim',
      body: 'Kapten memesan ruang karaoke untuk seluruh skuad setelah rentetan hasil berat. Katanya, tim yang bernyanyi bersama akan berjuang bersama.',
      eventId: 'team_karaoke',
      choices: [
        { label: 'Ambil mikrofon dan nyanyi paling keras', hint: 'Semua makin akrab, mungkin viral' },
        { label: 'Ikut, tapi duduk di pojok', hint: 'Cukup' },
        { label: 'Tidak ikut', hint: 'Rekan setim menganggapmu menjauh' },
      ],
    }),
    resolve: (c, choice) => {
      const k = c.career;
      if (choice === 0) {
        bumpClubMates(k, 4);
        k.stress = clamp(k.stress - 6, 0, 100);
        addConfidence(k, 1);
        if (k.social && c.rng.chance(0.4)) {
          k.social.followers = Math.round(k.social.followers * 1.03 + 50);
          return 'Duetmu dengan kapten jadi video yang ditonton ratusan ribu kali. Ruang ganti terasa jauh lebih hangat.';
        }
        return 'Suaramu fals, tapi semangatmu menular. Ruang ganti terasa jauh lebih hangat.';
      }
      if (choice === 1) {
        bumpClubMates(k, 2);
        k.stress = clamp(k.stress - 3, 0, 100);
        return 'Kamu lebih banyak bertepuk tangan dan tertawa. Tetap menyenangkan.';
      }
      bumpClubMates(k, -2);
      return 'Besok paginya grup chat tim penuh foto semalam, dan tidak ada kamu di sana.';
    },
  },
  {
    id: 'secret_santa',
    cooldown: 40,
    weight: (c) => (atClub(c) && c.career.currentDate.slice(5, 7) === '12' && !seen(c, `santa:${c.career.currentDate.slice(0, 4)}`) ? 3 : 0),
    create: () => ({
      from: 'Ruang ganti',
      title: 'Tukar kado Natal',
      body: 'Tim mengadakan tukar kado rahasia sebelum libur akhir tahun. Kamu kebagian membelikan kado untuk pemain paling pendiam di skuad.',
      eventId: 'secret_santa',
      choices: [
        { label: 'Kado lucu yang bikin satu ruangan tertawa', hint: 'Rekan setim senang' },
        { label: 'Kado mahal yang benar-benar dia butuhkan', hint: 'Agak boros' },
        { label: 'Lupa beli, bungkus barang seadanya', hint: 'Bisa memalukan' },
      ],
    }),
    resolve: (c, choice) => {
      const k = c.career;
      mark(c, `santa:${k.currentDate.slice(0, 4)}`);
      if (choice === 0) {
        bumpClubMates(k, 3);
        return 'Kostum dinosaurus yang kamu pilih langsung dipakai keliling ruang ganti. Semua tertawa sampai sakit perut.';
      }
      if (choice === 1) {
        k.money = Math.round((k.money - 500 * c.econ) * 100) / 100;
        bumpClubMates(k, 2);
        return 'Headphone mahal itu membuat si pendiam tersenyum lebar. Dia memakainya di bus tim setiap hari.';
      }
      bumpClubMates(k, -3);
      return 'Botol sampo setengah pakai yang kamu bungkus jadi bahan ledekan sampai musim berikutnya.';
    },
  },
  {
    id: 'friend_fallout',
    cooldown: 30,
    weight: (c) => (atClub(c) && friendHere(c, 30) ? 0.2 : 0),
    create: (c) => {
      const m = friendHere(c, 30)!;
      return {
        from: m.name,
        title: `Ribut dengan ${m.name}`,
        body: `Di laga terakhir kamu dan ${m.name} sama-sama ngotot mengambil tendangan bebas di depan kotak penalti. Wasit menunggu, penonton bersiul, dan kalian bertengkar di depan kamera.`,
        eventId: 'friend_fallout',
        data: { playerId: m.playerId },
        choices: [
          { label: 'Minta maaf duluan', hint: 'Persahabatan pulih, harga dirimu sedikit tergores' },
          { label: 'Bertahan, kamu yang benar', hint: 'Kalian saling diam' },
          { label: 'Minta kapten menengahi', hint: 'Manajer menghargai, sahabatmu merasa dilaporkan' },
        ],
      };
    },
    resolve: (c, choice, msg) => {
      const id = String(msg.data?.playerId ?? '');
      const k = c.career;
      if (choice === 0) {
        bumpMate(k, id, 4);
        addConfidence(k, -1);
        return 'Kalian berpelukan di lapangan latihan. Rekan-rekan bersorak "akhirnya!"';
      }
      if (choice === 1) {
        bumpMate(k, id, -18);
        addConfidence(k, 2);
        k.stress = clamp(k.stress + 3, 0, 100);
        return 'Kalian tidak saling sapa selama berhari-hari. Ruang ganti terasa canggung.';
      }
      bumpMate(k, id, -5);
      addManager(k, 2);
      return 'Kapten menetapkan urutan eksekutor. Masalah selesai, tapi sahabatmu merasa kamu mengadukannya.';
    },
  },
];
