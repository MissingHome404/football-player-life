// Kondisi mental & cerita kepribadian (v0.59): kepercayaan diri yang naik-turun dari performa,
// menit bermain, dan suara fans/manajer (dan sedikit memengaruhi permainanmu di lapangan), plus
// cerita bersambung yang lahir dari kepribadianmu: burnout, rindu rumah, emosi meledak, ambisi,
// dan membimbing pemain muda. Pilihanmu di cerita bisa mengubah kepribadian (Pressure,
// Adaptability, Temperament, Loyalty, Leadership) sepanjang karier.

import type { Career, Club, MindArc, Player, World } from '../types';
import type { EventCtx, EventDef } from './events';
import type { EAttrs } from './engine';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { ageOn } from '../gen/player';
import { fullName } from '../gen/names';
import { recentForm } from './match';
import { clubStrengths, squadOf } from './season';
import { addFans, addManager, addMedia, addPartner } from './relations';
import { addNews, nickOf, paper } from './news';
import { econOf } from './economy';

export const CONF_LABEL = (v: number) =>
  v >= 80 ? 'Sangat percaya diri' : v >= 62 ? 'Percaya diri' : v > 38 ? 'Biasa' : v > 20 ? 'Ragu-ragu' : 'Kehilangan kepercayaan diri';

const conf = (c: Career) => c.mind?.confidence ?? 50;

/** Perubahan kepercayaan diri dari event (dibatasi 0..100) */
export function addConfidence(career: Career, d: number) {
  const m = (career.mind ??= { confidence: 50, stressWeeks: 0 });
  m.confidence = clamp(Math.round(m.confidence + d), 0, 100);
}

/** Catat perubahan kepribadian (untuk panel Kondisi mental) */
function grow(career: Career, p: Player, key: keyof Player['personality'] | 'Leadership', d: number, why: string): boolean {
  if (key === 'Leadership') {
    const before = p.mental.Leadership;
    p.mental.Leadership = clamp(before + d, 1, 20);
    if (p.mental.Leadership === before) return false;
  } else {
    const before = p.personality[key];
    p.personality[key] = clamp(before + d, 1, 20);
    if (p.personality[key] === before) return false;
  }
  const m = (career.mind ??= { confidence: 50, stressWeeks: 0 });
  (m.growth ??= []).unshift({ date: career.currentDate, attr: key, d, why });
  if (m.growth.length > 12) m.growth.length = 12;
  return true;
}

/** Ke mana kepercayaan diri bergerak minggu ini, beserta alasannya */
export function confidenceTarget(career: Career, p: Player): { target: number; parts: [string, number][] } {
  const parts: [string, number][] = [];
  const form = recentForm(career, 4);
  if (form !== null) {
    const v = Math.round(clamp((form - 6.8) * 30, -20, 20));
    if (v) parts.push([v > 0 ? 'Performa bagus' : 'Performa buruk', v]);
  }
  const since = addDays(career.currentDate, -42);
  const recent = career.matches.filter((m) => m.date >= since && m.comp !== 'Amatir' && m.status !== 'Cedera' && m.status !== 'Skorsing');
  if (p.contract && recent.length >= 3) {
    const starts = recent.filter((m) => m.status === 'Inti').length / recent.length;
    if (starts >= 0.7) parts.push(['Main reguler', 5]);
    else if (starts === 0) parts.push(['Jarang dimainkan', -12]);
  }
  const goals = career.matches.filter((m) => m.date >= since).reduce((a, m) => a + m.goals, 0);
  if (goals >= 4) parts.push([`${goals} gol dalam 6 minggu`, 4]);
  const mgr = career.rel.manager?.value ?? 0;
  if (mgr >= 40) parts.push(['Dipercaya manajer', 4]);
  else if (mgr <= -30) parts.push(['Manajer meragukanmu', -6]);
  const fans = career.rel.clubId ? (career.rel.fans[career.rel.clubId] ?? 0) : 0;
  if (fans >= 50) parts.push(['Dicintai fans', 3]);
  else if (fans <= -30) parts.push(['Dihujat fans', -6]);
  if (career.stress >= 75) parts.push(['Stres berat', -10]);
  if (career.injury) parts.push(['Cedera', -6]);
  // kepribadian: Pressure tinggi lebih stabil di bawah, Ambition tinggi lebih keras pada diri sendiri
  if (p.personality.Pressure >= 15) parts.push(['Mental baja', 4]);
  else if (p.personality.Pressure <= 7) parts.push(['Mudah goyah', -4]);
  const target = clamp(50 + parts.reduce((a, [, v]) => a + v, 0), 5, 95);
  return { target, parts };
}

/** Efek kepercayaan diri di lapangan (match engine): ketenangan, keputusan, penyelesaian akhir */
export function applyMind(a: EAttrs, career: Career) {
  const d = (conf(career) - 50) / 50; // -1..1
  if (!d) return;
  a.cmp = clamp(a.cmp + 1.5 * d, 1, 20);
  a.dec = clamp(a.dec + 1 * d, 1, 20);
  a.fin = clamp(a.fin + 1 * d, 1, 20);
}

/** Efek untuk laga tanpa match engine: sedikit geser rating */
export const mindRating = (career: Career) => (conf(career) - 50) / 250;

// ---------------------------------------------------------------------------
// Cerita bersambung

export type ArcId = 'burnout' | 'rindu' | 'emosi' | 'ambisi' | 'mentor';
export const ARC_LABEL: Record<ArcId, string> = {
  burnout: 'Beban di kepala',
  rindu: 'Rindu rumah',
  emosi: 'Emosi yang meledak',
  ambisi: 'Ambisi yang membara',
  mentor: 'Membimbing pemain muda',
};

const DAY = 86400000;
const weeksSince = (a: string, b: string) => Math.floor((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY / 7);

function clubOf(world: World, p: Player): Club | undefined {
  return p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
}

/** Tahap cerita: id event (dibuat dari kode, bukan acak) */
const STEP_EVENT: Record<string, string> = {
  'burnout:1': 'arc_burnout_1',
  'burnout:2': 'arc_burnout_2',
  'burnout:3': 'arc_burnout_3',
  'rindu:1': 'arc_rindu_1',
  'rindu:2': 'arc_rindu_2',
  'emosi:1': 'arc_emosi_1',
  'emosi:2': 'arc_emosi_2',
  'ambisi:1': 'arc_ambisi_1',
  'ambisi:2': 'arc_ambisi_2',
  'mentor:1': 'arc_mentor_1',
  'mentor:2': 'arc_mentor_2',
};

/** Mulai cerita baru kalau syaratnya terpenuhi (paling banyak satu cerita berjalan) */
function startArc(world: World, career: Career, p: Player, rng: Rng): MindArc | null {
  const m = career.mind!;
  if (m.arc || (m.arcCooldown && career.currentDate < m.arcCooldown)) return null;
  const done = new Set(m.arcsDone ?? []);
  const age = ageOn(p.birthDate, career.currentDate);
  const club = clubOf(world, p);
  const make = (id: ArcId, data?: MindArc['data']): MindArc => ({ id, step: 1, due: career.currentDate, since: career.currentDate, ...(data ? { data } : {}) });
  // 1. burnout: stres tinggi berminggu-minggu (bisa terulang)
  if (m.stressWeeks >= 3) return make('burnout');
  // 2. emosi: kartu merah di laga terakhir & temperamen rendah
  const last = career.matches[0];
  if (last && last.date >= addDays(career.currentDate, -7) && (last.card === 'R' || last.card === 'YR') && p.personality.Temperament <= 11 && rng.chance(0.7)) return make('emosi');
  if (!club || p.isYouth) return null;
  // 3. rindu rumah: main di luar negeri, beberapa minggu pertama, Adaptability rendah
  const weeks = weeksSince(career.joined, career.currentDate);
  if (club.countryId !== p.nationalityId && weeks >= 3 && weeks <= 30 && !done.has(`rindu:${club.id}`) && rng.chance(clamp((14 - p.personality.Adaptability) * 0.05, 0.02, 0.4)))
    return make('rindu', { clubId: club.id });
  // 4. ambisi: pemain ambisius yang terlalu bagus untuk klubnya
  const strength = clubStrengths(world).get(club.id)?.senior ?? 0;
  if (p.personality.Ambition >= 14 && age >= 20 && age <= 30 && weeks >= 20 && p.ca >= strength + 8 && !done.has(`ambisi:${club.id}`) && rng.chance(0.06)) return make('ambisi', { clubId: club.id });
  // 5. mentor: pemain senior yang profesional membimbing pemain muda di klubnya
  if (age >= 27 && weeks >= 12 && p.personality.Professionalism >= 13 && !done.has(`mentor:${club.id}`) && rng.chance(0.04)) {
    const kids = squadOf(world, club.id).filter((q) => !q.isUser && ageOn(q.birthDate, career.currentDate) <= 20 && q.pa - q.ca >= 25);
    if (kids.length) {
      const kid = kids.sort((a, b) => b.pa - a.pa)[0];
      return make('mentor', { clubId: club.id, playerId: kid.id, ca: kid.ca });
    }
  }
  return null;
}

function stepMessage(world: World, career: Career, p: Player, arc: MindArc) {
  const id = STEP_EVENT[`${arc.id}:${arc.step}`];
  const def = id ? ARC_EVENT_BY_ID[id] : undefined;
  if (!def) return;
  const club = clubOf(world, p);
  const ctx = { world, career, player: p, club, rng: new Rng(`${career.characterSeed}:arc:${career.week}`), age: ageOn(p.birthDate, career.currentDate), econ: 1, squadOf: (cid: string) => squadOf(world, cid) } as EventCtx;
  career.inbox.unshift({ id: `w${career.week}-${id}`, date: career.currentDate, ...def.create(ctx) });
}

/** Mingguan: kepercayaan diri, hitungan minggu stres tinggi, dan cerita bersambung */
export function mindWeek(o: { world: World; career: Career; player: Player; notes: string[] }): void {
  const { world, career, player: p, notes } = o;
  if (career.retired) return;
  const m = (career.mind ??= { confidence: 50, stressWeeks: 0 });
  const before = m.confidence;
  const { target } = confidenceTarget(career, p);
  m.confidence = clamp(Math.round(m.confidence + (target - m.confidence) * 0.3), 0, 100);
  if (before >= 35 && m.confidence < 35) notes.push('🧠 Kepercayaan dirimu sedang rendah. Penampilan di lapangan bisa terpengaruh.');
  else if (before < 70 && m.confidence >= 70) notes.push('🧠 Kepercayaan dirimu sedang tinggi!');
  m.stressWeeks = career.stress >= 75 ? m.stressWeeks + 1 : 0;

  // cerita berjalan: tahap berikutnya saat jatuh tempo (dan pesan sebelumnya sudah dijawab)
  const arc = m.arc;
  if (arc) {
    const pending = career.inbox.some((x) => x.eventId?.startsWith('arc_') && x.choices?.length && x.chosen === undefined);
    if (!pending && arc.due <= career.currentDate) {
      if (arc.step === 0) endArc(career, arc, notes);
      else stepMessage(world, career, p, arc);
      // jangan kirim pesan yang sama dua kali: tahap baru diatur oleh pilihan
      if (m.arc) m.arc.due = addDays(career.currentDate, 365 * 5);
    }
    return;
  }
  const rng = new Rng(`${career.characterSeed}:mind:${career.week}`);
  const next = startArc(world, career, p, rng);
  if (next) {
    m.arc = next;
    stepMessage(world, career, p, next);
    next.due = addDays(career.currentDate, 365 * 5);
  }
}

function endArc(career: Career, arc: MindArc, notes: string[]) {
  const m = career.mind!;
  m.arc = undefined;
  m.arcCooldown = addDays(career.currentDate, 8 * 7);
  const key = arc.data?.clubId ? `${arc.id}:${arc.data.clubId}` : arc.id;
  if (arc.id !== 'burnout' && arc.id !== 'emosi') (m.arcsDone ??= []).push(key);
  notes.push(`📖 Cerita "${ARC_LABEL[arc.id as ArcId]}" selesai.`);
}

/** Lanjutkan cerita ke tahap `step` dalam `weeks` minggu (0 = cerita selesai di minggu itu) */
function advance(c: EventCtx, step: number, weeks: number) {
  const arc = c.career.mind?.arc;
  if (!arc) return;
  arc.step = step;
  arc.due = addDays(c.career.currentDate, weeks * 7);
}

const stressBy = (c: EventCtx, d: number) => (c.career.stress = clamp(Math.round(c.career.stress + d), 0, 100));
const supportBy = (c: EventCtx, d: number) => (c.career.family.support = clamp(c.career.family.support + d, 1, 20));
const eur = (v: number) => `€${Math.round(v).toLocaleString('id-ID')}`;
/** biaya lokal: mengikuti negara klubmu (main di luar negeri = harga di sana) */
const cost = (c: EventCtx, base: number) => Math.max(10, Math.round(base * (c.club ? econOf(c.club.countryId) : c.econ)));

// --- burnout -------------------------------------------------------------------------

const BURNOUT_1: EventDef = {
  id: 'arc_burnout_1',
  cooldown: 0,
  weight: () => 0,
  create: () => ({
    from: 'Dirimu sendiri',
    title: 'Susah tidur belakangan ini',
    body: 'Sudah beberapa minggu kamu tidur larut dengan pikiran yang tidak mau berhenti: laga berikutnya, komentar netizen, kontrak, keluarga. Pagi hari terasa berat sebelum latihan dimulai.',
    eventId: 'arc_burnout_1',
    choices: [
      { label: 'Bicara dengan psikolog', hint: 'Stres turun, mulai pulih' },
      { label: 'Cerita ke orang terdekat', hint: 'Keluarga/pasangan jadi tempat bersandar' },
      { label: 'Simpan sendiri', hint: 'Tidak ada yang tahu... untuk sekarang' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      const fee = cost(c, 120);
      c.career.money -= fee;
      stressBy(c, -12);
      addConfidence(c.career, 5);
      advance(c, 3, 4);
      return `Sesi pertama dengan psikolog (${eur(fee)}) membuka banyak hal. Kamu belajar mengenali tanda-tandanya.`;
    }
    if (choice === 1) {
      stressBy(c, -8);
      supportBy(c, 1);
      addPartner(c.career, 4);
      advance(c, 3, 4);
      return 'Mereka mendengarkan tanpa menghakimi. Bebanmu terasa sedikit lebih ringan.';
    }
    stressBy(c, 4);
    advance(c, 2, 2);
    return 'Kamu memasang wajah baik-baik saja di depan semua orang.';
  },
};

const BURNOUT_2: EventDef = {
  id: 'arc_burnout_2',
  cooldown: 0,
  weight: () => 0,
  create: () => ({
    from: 'Dirimu sendiri',
    title: 'Serangan panik di ruang ganti',
    body: 'Menjelang laga, dadamu sesak dan tanganmu gemetar. Kamu mengunci diri di kamar mandi beberapa menit sampai napasmu kembali normal. Tidak bisa terus begini.',
    eventId: 'arc_burnout_2',
    choices: [
      { label: 'Minta izin absen & istirahat', hint: 'Manajer tahu, stres turun banyak' },
      { label: 'Buka suara ke publik', hint: 'Berani: media & fans bisa mendukung' },
      { label: 'Tetap main', hint: 'Kepercayaan diri bisa runtuh' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      stressBy(c, -20);
      c.career.plan = { ...c.career.plan, focus: 'istirahat', intensity: 'ringan' };
      addManager(c.career, c.rng.chance(0.7) ? 2 : -3);
      advance(c, 3, 4);
      return 'Manajer memberimu waktu. Rencana minggu ini diganti jadi Istirahat.';
    }
    if (choice === 1) {
      stressBy(c, -15);
      addMedia(c.career, 6);
      addFans(c.career, c.club?.id, 6);
      addNews(c.career, {
        kind: 'milestone',
        source: paper(c.rng),
        title: `${nickOf(c.player)} buka suara soal kesehatan mental`,
        body: `${fullName(c.player)} bercerita jujur tentang tekanan yang ia rasakan dan serangan panik sebelum laga. Banyak pemain dan fans memuji keberaniannya.`,
        me: true,
        tone: 1,
      });
      advance(c, 3, 4);
      return 'Pesan dukungan berdatangan dari fans, rekan setim, bahkan pemain klub lain.';
    }
    addConfidence(c.career, -15);
    stressBy(c, 5);
    advance(c, 0, 1);
    return 'Kamu bermain dengan kepala penuh. Lukanya belum sembuh, hanya disembunyikan.';
  },
};

const BURNOUT_3: EventDef = {
  id: 'arc_burnout_3',
  cooldown: 0,
  weight: () => 0,
  create: (c) => ({
    from: 'Dirimu sendiri',
    title: c.career.stress < 55 ? 'Pelan-pelan kembali' : 'Masih berat',
    body:
      c.career.stress < 55
        ? 'Tidurmu membaik dan kamu kembali menikmati latihan. Kamu tahu tanda-tandanya sekarang, dan tahu kapan harus berhenti sejenak.'
        : 'Kamu sudah mencoba, tapi tekanannya belum hilang. Mungkin butuh lebih banyak waktu dan bantuan.',
    eventId: 'arc_burnout_3',
    choices: [{ label: c.career.stress < 55 ? 'Lanjutkan perjalanan' : 'Terus berusaha', hint: c.career.stress < 55 ? 'Mentalmu lebih tangguh' : 'Pertimbangkan psikolog di rencana mingguan' }],
  }),
  resolve: (c) => {
    if (c.career.stress < 55) {
      addConfidence(c.career, 10);
      const up = grow(c.career, c.player, 'Pressure', 1, 'pulih dari burnout');
      advance(c, 0, 0);
      return up ? 'Kamu keluar dari masa sulit lebih kuat. (Pressure +1)' : 'Kamu keluar dari masa sulit lebih kuat.';
    }
    stressBy(c, -5);
    advance(c, 0, 0);
    return 'Pelan-pelan saja. Psikolog di rencana mingguan bisa membantu menurunkan stres.';
  },
};

// --- rindu rumah ------------------------------------------------------------------------

const RINDU_1: EventDef = {
  id: 'arc_rindu_1',
  cooldown: 0,
  weight: () => 0,
  create: (c) => ({
    from: 'Dirimu sendiri',
    title: 'Rindu rumah',
    body: `Makanan, bahasa, cuaca di ${c.club?.city ?? 'kota ini'}: semuanya terasa asing. Malam-malam kamu menelepon keluarga lebih lama dari biasanya.`,
    eventId: 'arc_rindu_1',
    choices: [
      { label: 'Undang keluarga berkunjung', hint: 'Biaya tiket, stres turun' },
      { label: 'Ambil kursus bahasa', hint: 'Pelan tapi pasti beradaptasi' },
      { label: 'Minta pulang ke negara sendiri', hint: 'Masuk daftar jual, manajer kecewa' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      const fee = Math.round(600 + 300 * c.econ);
      c.career.money -= fee;
      stressBy(c, -10);
      supportBy(c, 1);
      advance(c, 2, 6);
      return `Seminggu bersama keluarga (${eur(fee)}) mengisi ulang semangatmu.`;
    }
    if (choice === 1) {
      const fee = cost(c, 200);
      c.career.money -= fee;
      stressBy(c, -3);
      advance(c, 2, 6);
      return `Kamu mendaftar kursus bahasa (${eur(fee)}). Rekan setim tertawa melihat usahamu, tapi mereka menghargainya.`;
    }
    c.career.listed = true;
    addManager(c.career, -6);
    stressBy(c, -4);
    advance(c, 0, 0);
    return 'Klub memasukkanmu ke daftar jual. Tawaran dari klub di negaramu akan lebih mudah datang.';
  },
};

const RINDU_2: EventDef = {
  id: 'arc_rindu_2',
  cooldown: 0,
  weight: () => 0,
  create: (c) => ({
    from: 'Dirimu sendiri',
    title: 'Mulai betah',
    body: `Kamu mulai punya warung langganan dan bisa bercanda dengan rekan setim dalam bahasa mereka. ${c.club?.city ?? 'Kota ini'} perlahan terasa seperti rumah kedua.`,
    eventId: 'arc_rindu_2',
    choices: [{ label: 'Nikmati hidup baru', hint: 'Adaptasi naik' }],
  }),
  resolve: (c) => {
    stressBy(c, -5);
    for (const mt of c.career.rel.mates) if (mt.clubId === c.career.rel.clubId) mt.value = clamp(mt.value + 4, -100, 100);
    const up = grow(c.career, c.player, 'Adaptability', 1, 'beradaptasi di luar negeri');
    advance(c, 0, 0);
    return up ? 'Kamu berhasil beradaptasi. (Adaptability +1)' : 'Kamu berhasil beradaptasi.';
  },
};

// --- emosi --------------------------------------------------------------------------------

const EMOSI_1: EventDef = {
  id: 'arc_emosi_1',
  cooldown: 0,
  weight: () => 0,
  create: () => ({
    from: 'Komisi disiplin',
    title: 'Dipanggil soal kartu merah',
    body: 'Komisi disiplin ingin mendengar penjelasanmu soal insiden kartu merah di laga terakhir. Media menunggu di luar ruang sidang.',
    eventId: 'arc_emosi_1',
    choices: [
      { label: 'Minta maaf terbuka', hint: 'Media & fans menghargai' },
      { label: 'Bela diri', hint: 'Bisa kena tambahan larangan bertanding' },
      { label: 'Ikut kelas manajemen emosi', hint: 'Butuh waktu, bisa mengubah temperamen' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      addMedia(c.career, 4);
      addFans(c.career, c.club?.id, 3);
      advance(c, 0, 0);
      return 'Permintaan maafmu diterima. Komisi tidak menambah hukuman.';
    }
    if (choice === 1) {
      addMedia(c.career, -4);
      if (c.rng.chance(0.45)) {
        c.career.ban = { club: (c.career.ban?.club ?? 0) + 1, nat: c.career.ban?.nat ?? 0 };
        advance(c, 0, 0);
        return 'Komisi tidak terima pembelaanmu: tambahan larangan bertanding 1 laga.';
      }
      advance(c, 0, 0);
      return 'Pembelaanmu didengar. Tidak ada hukuman tambahan, tapi media menyebutmu keras kepala.';
    }
    const fee = cost(c, 150);
    c.career.money -= fee;
    addManager(c.career, 3);
    advance(c, 2, 6);
    return `Kamu ikut kelas manajemen emosi (${eur(fee)}). Manajer senang melihat inisiatifmu.`;
  },
};

const EMOSI_2: EventDef = {
  id: 'arc_emosi_2',
  cooldown: 0,
  weight: () => 0,
  create: () => ({
    from: 'Psikolog olahraga',
    title: 'Kelas manajemen emosi selesai',
    body: 'Enam minggu belajar mengenali pemicu amarah: tarik napas, hitung sampai lima, menjauh dari wasit. Saatnya mempraktikkannya di lapangan.',
    eventId: 'arc_emosi_2',
    choices: [{ label: 'Terapkan di lapangan', hint: 'Temperamen bisa membaik' }],
  }),
  resolve: (c) => {
    const up = c.rng.chance(0.75) && grow(c.career, c.player, 'Temperament', 1, 'kelas manajemen emosi');
    stressBy(c, -3);
    advance(c, 0, 0);
    return up ? 'Kamu lebih tenang saat diprovokasi. (Temperament +1)' : 'Kamu berusaha, meski emosi lama kadang masih muncul.';
  },
};

// --- ambisi --------------------------------------------------------------------------------

const AMBISI_1: EventDef = {
  id: 'arc_ambisi_1',
  cooldown: 0,
  weight: () => 0,
  create: (c) => ({
    from: 'Dirimu sendiri',
    title: 'Klub ini terasa terlalu kecil',
    body: `Kamu merasa sudah lebih baik dari kebanyakan pemain di ${c.club?.name ?? 'klubmu'}. Melihat pemain lain bermain di panggung besar membuatmu gelisah.`,
    eventId: 'arc_ambisi_1',
    choices: [
      { label: 'Minta dicarikan klub besar', hint: 'Masuk daftar jual, fans kecewa' },
      { label: 'Bicara dengan manajer soal ambisi klub', hint: 'Manajer berjanji membangun tim' },
      { label: 'Tetap setia', hint: 'Fans mencintaimu, ambisimu ditahan' },
    ],
  }),
  resolve: (c, choice) => {
    if (choice === 0) {
      c.career.listed = true;
      addManager(c.career, -6);
      addFans(c.career, c.club?.id, -6);
      advance(c, 0, 0);
      return 'Kamu masuk daftar jual. Klub yang lebih besar kini lebih mudah menawar.';
    }
    if (choice === 1) {
      addManager(c.career, 3);
      stressBy(c, -3);
      advance(c, 2, 16);
      return '"Beri aku waktu. Kita akan membangun tim yang bisa bersaing." Manajer meyakinkanmu untuk bertahan.';
    }
    addFans(c.career, c.club?.id, 8);
    stressBy(c, c.player.personality.Ambition >= 17 ? 4 : 1);
    const up = grow(c.career, c.player, 'Loyalty', 1, 'memilih setia pada klub');
    advance(c, 0, 0);
    return up ? 'Fans memujamu sebagai simbol klub. (Loyalty +1)' : 'Fans memujamu sebagai simbol klub.';
  },
};

const AMBISI_2: EventDef = {
  id: 'arc_ambisi_2',
  cooldown: 0,
  weight: () => 0,
  create: (c) => ({
    from: 'Dirimu sendiri',
    title: 'Janji manajer soal ambisi klub',
    body: `Beberapa bulan sudah lewat sejak manajer berjanji membangun ${c.club?.name ?? 'tim'} yang bisa bersaing. Apa kamu masih percaya?`,
    eventId: 'arc_ambisi_2',
    choices: [
      { label: 'Masih percaya', hint: 'Bertahan' },
      { label: 'Sudah cukup, aku mau pergi', hint: 'Masuk daftar jual' },
    ],
  }),
  resolve: (c, choice) => {
    advance(c, 0, 0);
    if (choice === 0) {
      addManager(c.career, 3);
      return 'Kamu memberi klub kesempatan lagi.';
    }
    c.career.listed = true;
    addManager(c.career, -4);
    return 'Kamu masuk daftar jual. Saatnya mencari panggung yang lebih besar.';
  },
};

// --- mentor --------------------------------------------------------------------------------

const MENTOR_1: EventDef = {
  id: 'arc_mentor_1',
  cooldown: 0,
  weight: () => 0,
  create: (c) => {
    const kid = c.world.players.find((q) => q.id === c.career.mind?.arc?.data?.playerId);
    return {
      from: kid ? fullName(kid) : 'Pemain muda',
      title: 'Pemain muda minta dibimbing',
      body: `${kid ? fullName(kid) : 'Seorang pemain muda'} (${kid ? ageOn(kid.birthDate, c.career.currentDate) : 18} tahun) mendekatimu setelah latihan. "Aku ingin belajar darimu. Boleh aku ikut latihan tambahanmu?"`,
      eventId: 'arc_mentor_1',
      choices: [
        { label: 'Jadi mentornya', hint: 'Butuh waktu dan tenaga, hasilnya terlihat nanti' },
        { label: 'Sibuk, lain kali', hint: 'Tidak ada perubahan' },
      ],
    };
  },
  resolve: (c, choice) => {
    if (choice === 0) {
      stressBy(c, 2);
      addManager(c.career, 3);
      advance(c, 2, 10);
      return 'Kalian mulai latihan tambahan bersama setiap minggu.';
    }
    advance(c, 0, 0);
    return 'Pemain muda itu mengangguk, sedikit kecewa.';
  },
};

const MENTOR_2: EventDef = {
  id: 'arc_mentor_2',
  cooldown: 0,
  weight: () => 0,
  create: (c) => {
    const kid = c.world.players.find((q) => q.id === c.career.mind?.arc?.data?.playerId);
    const grew = kid ? kid.ca - (c.career.mind?.arc?.data?.ca ?? kid.ca) : 0;
    return {
      from: 'Pelatih',
      title: 'Hasil bimbinganmu',
      body: kid
        ? `${fullName(kid)} berkembang ${grew > 0 ? 'pesat' : 'pelan'} sejak kamu membimbingnya. Staf pelatih memperhatikan peranmu di ruang ganti.`
        : 'Pemain muda yang kamu bimbing sudah pindah klub, tapi pengalamannya membentukmu juga.',
      eventId: 'arc_mentor_2',
      choices: [{ label: 'Bangga', hint: 'Leadership bisa naik' }],
    };
  },
  resolve: (c) => {
    const up = c.rng.chance(0.7) && grow(c.career, c.player, 'Leadership', 1, 'membimbing pemain muda');
    stressBy(c, -3);
    advance(c, 0, 0);
    return up ? 'Ruang ganti makin mendengarkanmu. (Leadership +1)' : 'Ruang ganti makin menghargaimu.';
  },
};

export const ARC_EVENTS: EventDef[] = [BURNOUT_1, BURNOUT_2, BURNOUT_3, RINDU_1, RINDU_2, EMOSI_1, EMOSI_2, AMBISI_1, AMBISI_2, MENTOR_1, MENTOR_2];
const ARC_EVENT_BY_ID: Record<string, EventDef> = Object.fromEntries(ARC_EVENTS.map((e) => [e.id, e]));
