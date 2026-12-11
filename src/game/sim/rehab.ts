// v0.69 Rehab & comeback: fase pemulihan cedera panjang, kemunduran dan kemajuan selama rehab,
// kunjungan rekan setim dan dukungan fans, lalu rasa takut di duel setelah kembali bermain.

import type { Career, Injury, Player } from '../types';
import { clamp, Rng } from '../rng';
import type { EAttrs } from './engine';
import type { EventDef } from './events';
import { addFans, addManager, addMate, addMedia, addPartner } from './relations';
import { addConfidence } from './mind';
import { econOf } from './economy';
import { clubKey, learnTactic } from './understanding';

export const REHAB_PHASES: { label: string; desc: string }[] = [
  { label: 'Istirahat', desc: 'Bagian yang cedera diistirahatkan, bengkak dan nyeri dikendalikan.' },
  { label: 'Rehab di gym', desc: 'Latihan kekuatan dan keseimbangan bersama fisioterapis.' },
  { label: 'Lari & bola', desc: 'Mulai berlari, lalu latihan dengan bola sendirian.' },
  { label: 'Latihan tim', desc: 'Kembali berlatih bersama tim, belum boleh dimainkan.' },
];

/** Cedera yang cukup panjang untuk punya fase rehab */
export const hasRehab = (inj: Injury | null | undefined): inj is Injury => !!inj && (inj.weeks ?? inj.weeksLeft) >= 4;

/** Fase rehab sekarang (0..3) dan progresnya (0..1) */
export function rehabPhase(inj: Injury): { idx: number; progress: number } {
  const total = Math.max(1, inj.weeks ?? inj.weeksLeft);
  const progress = clamp(1 - inj.weeksLeft / total, 0, 1);
  const idx = progress < 0.25 ? 0 : progress < 0.55 ? 1 : progress < 0.82 ? 2 : 3;
  return { idx, progress };
}

const seen = (inj: Injury, key: string) => (inj.seen ?? []).includes(key);
const mark = (inj: Injury, key: string) => (inj.seen ??= []).push(key);

/**
 * Seminggu rehab (dipanggil di akhir advanceWeek): kabar fase baru, kemunduran atau kemajuan, kejadian
 * selama cedera panjang, dan rasa takut yang memudar tiap laga setelah comeback.
 */
export function rehabWeek(o: { career: Career; prev: Career; player: Player; notes: string[] }) {
  const { career, prev, player: p, notes } = o;
  const rng = new Rng(`${career.characterSeed}:rehab:${career.week}`);
  const inj = career.injury;

  if (hasRehab(inj) && inj.weeksLeft > 1) {
    const { idx, progress } = rehabPhase(inj);
    if ((inj.phase ?? 0) < idx) {
      inj.phase = idx;
      notes.push(`🩺 Rehab masuk fase baru: ${REHAB_PHASES[idx].label.toLowerCase()}.`);
    }
    // kemunduran: lebih sering kalau dipaksakan cepat, lebih jarang dengan fisioterapi / spesialis
    const setback = (inj.plan === 'cepat' ? 0.08 : inj.plan === 'fisio' ? 0.03 : 0.04) - (inj.surgery === 'spesialis' ? 0.01 : 0) + (inj.surgery === 'konservatif' ? 0.015 : 0);
    if ((inj.setbacks ?? 0) < 2 && progress > 0.15 && rng.chance(setback)) {
      const add = rng.int(1, inj.severity === 'berat' ? 3 : 2);
      inj.weeksLeft += add;
      inj.setbacks = (inj.setbacks ?? 0) + 1;
      career.stress = clamp(career.stress + 4, 0, 100);
      career.inbox.unshift({
        id: `w${career.week}-rehab-setback`,
        date: career.currentDate,
        from: 'Tim medis',
        title: 'Kemunduran dalam rehab',
        body: rng.pick([
          `${cap(inj.part ?? 'Bagian yang cedera')}mu kembali bengkak setelah sesi latihan kemarin. Rehabmu mundur sekitar ${add} minggu.`,
          `Pemeriksaan ulang menunjukkan penyembuhannya lebih lambat dari perkiraan. Tambah sekitar ${add} minggu.`,
          `Kamu merasakan nyeri tajam saat mencoba berlari. Tim medis menghentikan sesi dan menambah ${add} minggu rehab.`,
        ]),
      });
      notes.push(`Rehab mundur ${add} minggu.`);
    } else if (inj.weeksLeft >= 3 && rng.chance(inj.plan === 'fisio' ? 0.08 : 0.05)) {
      inj.weeksLeft -= 1;
      notes.push('💪 Rehabmu berjalan lebih cepat dari jadwal, kembali seminggu lebih awal.');
    }

    // kejadian selama cedera panjang (sekali per cedera)
    // paling banyak satu kejadian per minggu
    const long = (inj.weeks ?? 0) >= 8;
    let ev = false;
    if (long && progress >= 0.12 && !seen(inj, 'visit') && rng.chance(0.35)) {
      ev = true;
      mark(inj, 'visit');
      addMate(career, 'sahabat', 4);
      career.stress = clamp(career.stress - 3, 0, 100);
      career.inbox.unshift({
        id: `w${career.week}-rehab-visit`,
        date: career.currentDate,
        from: 'Rekan setim',
        title: 'Dijenguk rekan setim',
        body: rng.pick([
          'Beberapa rekan setim datang membawa makanan dan main game bersamamu sampai larut malam. Suasana hatimu jauh lebih baik.',
          'Setelah latihan, separuh skuad mampir ke rumahmu. Mereka bilang ruang ganti sepi tanpa candaanmu.',
          'Kapten tim menelepon dan bilang tim mendedikasikan kemenangan terakhir untukmu.',
        ]),
      });
    }
    if (!ev && long && progress >= 0.3 && !seen(inj, 'low') && rng.chance(0.35)) {
      ev = true;
      mark(inj, 'low');
      career.inbox.unshift({
        id: `w${career.week}-rehab-low`,
        date: career.currentDate,
        from: 'Fisioterapis',
        title: 'Rehab terasa berat',
        body: 'Minggu demi minggu di ruang gym yang sama mulai menguras semangatmu. Kamu menonton timmu bermain dari TV dan merasa jauh dari semuanya. Fisioterapis menyarankan sesuatu untuk menjaga kepalamu tetap jernih.',
        eventId: 'rehab_low',
        choices: [
          { label: 'Datang ke stadion menonton tim dari tribun', hint: 'Manajer dan fans senang, tapi kamu makin gatal ingin main' },
          { label: 'Pulang sebentar ke keluarga', hint: 'Stres turun, keluarga senang' },
          { label: 'Pakai waktunya untuk belajar taktik', hint: 'Pemahaman taktik naik sedikit' },
        ],
      });
    }
    if (!ev && long && progress >= 0.45 && !seen(inj, 'fans') && (p.reputation.home >= 8 || (career.social?.followers ?? 0) >= 5000) && rng.chance(0.35)) {
      mark(inj, 'fans');
      addFans(career, career.rel.clubId, 3);
      addConfidence(career, 3);
      career.inbox.unshift({
        id: `w${career.week}-rehab-fans`,
        date: career.currentDate,
        from: 'Fans',
        title: 'Spanduk "Cepat sembuh!"',
        body: `Di laga kandang terakhir, tribun membentangkan spanduk besar bertuliskan "Cepat sembuh, ${p.lastName || p.firstName}!" dan menyanyikan namamu di menit ke-${p.contract ? rng.int(7, 90) : 10}.`,
      });
    }
  }

  // rasa takut memudar tiap laga yang kamu mainkan
  const fear = career.fear;
  if (fear && !career.injury) {
    const played = career.matches.filter((m) => m.date > prev.currentDate && m.date <= career.currentDate && m.minutes > 0).length;
    if (played > 0) {
      fear.left = Math.max(0, fear.left - played);
      fear.level = Math.ceil(fear.left / 3);
      if (fear.left <= 0) {
        career.fear = undefined;
        addConfidence(career, 3);
        notes.push('Rasa ragu di duel sudah hilang. Kamu kembali bermain lepas.');
      }
    }
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Rasa takut setelah cedera panjang: menahan diri saat duel, tekel, dan menyundul */
export function applyFear(a: EAttrs, career: Career) {
  const l = career.fear?.level ?? 0;
  if (!l) return;
  a.bra = clamp(a.bra - 1.5 * l, 1, 20);
  a.agg = clamp(a.agg - 1 * l, 1, 20);
  a.tck = clamp(a.tck - 0.6 * l, 1, 20);
}

/** Untuk laga tanpa match engine */
export const fearRating = (career: Career) => -(career.fear?.level ?? 0) * 0.06;

export const FEAR_LABEL = ['', 'Sedikit ragu', 'Ragu-ragu', 'Takut'];

export const REHAB_EVENTS: EventDef[] = [
  {
    id: 'rehab_low',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Fisioterapis', title: 'Rehab', body: '' }),
    resolve: (c, choice) => {
      const k = c.career;
      if (choice === 0) {
        addManager(k, 2);
        addFans(k, k.rel.clubId, 2);
        k.stress = clamp(k.stress + 1, 0, 100);
        return 'Fans bertepuk tangan saat wajahmu muncul di layar stadion. Manajer menyapamu di lorong setelah laga.';
      }
      if (choice === 1) {
        k.family.support = clamp(k.family.support + 1, 1, 20);
        addPartner(k, 3);
        k.stress = clamp(k.stress - 8, 0, 100);
        return 'Masakan rumah dan obrolan panjang dengan keluargamu membuat kepalamu jauh lebih ringan.';
      }
      const lvl = c.club ? learnTactic(k, clubKey(c.club), c.player, 0.1) : null;
      k.stress = clamp(k.stress - 3, 0, 100);
      return `Kamu menonton ulang laga-laga timmu bersama analis klub. Kamu jadi lebih paham pergerakan yang diminta pelatih.${lvl ? ` ${lvl}` : ''}`;
    },
  },
  {
    id: 'comeback_fear',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Tim medis', title: 'Comeback', body: '' }),
    resolve: (c, choice) => {
      const k = c.career;
      const f = k.fear;
      if (!f) return 'Kamu sudah bermain lepas lagi.';
      if (choice === 0) {
        const cost = Math.round(600 * econOf(c.player.nationalityId));
        if (k.money < cost) return 'Uangmu belum cukup untuk psikolog olahraga. Kamu memutuskan membiarkan waktu yang menyembuhkan.';
        k.money = Math.round((k.money - cost) * 100) / 100;
        f.psych = true;
        f.left = Math.max(1, Math.ceil(f.left / 2));
        f.level = Math.ceil(f.left / 3);
        k.stress = clamp(k.stress - 4, 0, 100);
        return `Beberapa sesi dengan psikolog olahraga (€${cost.toLocaleString('id-ID')}) membantumu memisahkan rasa sakit kemarin dari duel hari ini.`;
      }
      if (choice === 1) return 'Kamu memilih bersabar. Setiap laga akan membuatmu sedikit lebih berani.';
      if (c.rng.chance(0.55)) {
        f.left = Math.max(0, f.left - 4);
        f.level = Math.ceil(f.left / 3);
        addConfidence(k, 4);
        addMedia(k, 1);
        if (!f.left) k.fear = undefined;
        return 'Kamu menonton momen itu berkali-kali sampai tidak lagi merinding. Rasanya seperti menutup satu bab.';
      }
      f.left += 2;
      f.level = Math.min(3, Math.ceil(f.left / 3));
      k.stress = clamp(k.stress + 4, 0, 100);
      return 'Melihat lagi momen itu malah membuatmu susah tidur. Butuh waktu lebih lama untuk benar-benar lepas.';
    },
  },
];
