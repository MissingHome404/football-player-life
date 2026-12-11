// Keluarga kecil (v0.68): kabar kehamilan setelah menikah, kelahiran anak dengan pilihan cuti,
// anak ikut jadi maskot di laga kandang, dan anak-anak yang meredakan stres.

import type { Career, Player, World } from '../types';
import type { EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { ageOn } from '../gen/player';
import { generateName } from '../gen/names';
import { addFans, addManager, addPartner } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';
import { addMoment } from './moments';

export const MAX_CHILDREN = 3;

/** Stres dari keluarga kecil: bayi bikin kurang tidur, anak-anak menenangkan */
export function familyStress(career: Career): [string, number][] {
  const kids = career.life.children ?? [];
  if (!kids.length) return [];
  const babies = kids.filter((k) => ageOn(k.born, career.currentDate) < 1).length;
  const parts: [string, number][] = [];
  if (babies) parts.push(['Bayi di rumah (kurang tidur)', 2]);
  parts.push(['Anak-anak di rumah', -Math.min(4, (kids.length - babies) * 2)]);
  return parts.filter(([, v]) => v !== 0);
}

export function familyWeek(o: { world: World; career: Career; player: Player; notes: string[] }) {
  const { career, player: p, notes } = o;
  if (career.retired) return;
  const life = career.life;
  const partner = career.rel.partner;
  const kids = (life.children ??= []);
  const rng = new Rng(`${career.characterSeed}:family:${career.week}`);
  const date = career.currentDate;

  // kelahiran
  if (life.expecting && life.expecting <= date) {
    const sex = rng.chance(0.5) ? 'L' : 'P';
    let name = generateName(rng, p.nationalityId).firstName;
    for (let i = 0; i < 5 && kids.some((k) => k.name === name); i++) name = generateName(rng, p.nationalityId).firstName;
    kids.push({ name, born: date, sex });
    life.expecting = undefined;
    const nth = kids.length;
    career.inbox.unshift({
      id: `baby-${date}`,
      date,
      from: partner?.name ?? 'Keluarga',
      title: `${name} lahir! 👶`,
      body: `${partner ? `${partner.name} melahirkan` : 'Lahir'} ${sex === 'L' ? 'seorang putra' : 'seorang putri'} yang sehat: ${name}. ${nth === 1 ? 'Kamu resmi jadi orang tua!' : `Anak ke-${nth} di keluarga kecilmu.`} Klub memberimu pilihan soal minggu ini.`,
      eventId: 'baby',
      data: { name },
      choices: [
        { label: 'Ambil cuti beberapa hari', hint: 'Keluarga senang, sedikit kehilangan ketajaman' },
        { label: 'Langsung kembali berlatih', hint: 'Manajer senang, pasangan kecewa' },
        { label: 'Siapkan selebrasi gol untuknya', hint: 'Percaya diri naik, fans gemas' },
      ],
    });
    addMoment(career, { key: `baby:${date}`, date, kind: 'family', title: `${sex === 'L' ? 'Putra' : 'Putri'} ${nth === 1 ? 'pertama' : `ke-${nth}`} lahir: ${name}` });
    addNews(career, { kind: 'gossip', source: paper(rng), me: true, tone: 1, title: `Selamat! ${nickOf(p)} jadi ${nth === 1 ? 'ayah' : `ayah dari ${nth} anak`}`, body: `${nickOf(p)} dan ${partner?.name ?? 'pasangannya'} menyambut kelahiran ${name}.`, fans: comments(rng, 3, [['heart', 1, undefined]], { nick: nickOf(p) }, hypeOf(career, p)) });
    return;
  }

  // kabar kehamilan (setelah menikah, jeda antar anak)
  const last = kids[kids.length - 1];
  const gapOk = !last || last.born <= addDays(date, -7 * 60);
  if (partner?.stage === 'menikah' && !life.expecting && kids.length < MAX_CHILDREN && gapOk && partner.stageSince <= addDays(date, -7 * 20)) {
    const chance = partner.value >= 40 ? 0.025 : partner.value >= 0 ? 0.012 : 0;
    if (rng.chance(chance)) {
      life.expecting = addDays(date, 7 * rng.int(30, 36));
      career.inbox.unshift({
        id: `expecting-${date}`,
        date,
        from: partner.name,
        title: 'Kabar bahagia!',
        body: `${partner.name} memberimu hasil tes dengan senyum lebar: kalian akan punya ${kids.length ? 'anak lagi' : 'anak'}! Perkiraan lahir ${life.expecting.slice(8)}/${life.expecting.slice(5, 7)}/${life.expecting.slice(0, 4)}.`,
      });
      addPartner(career, 8);
      notes.push('👶 Kamu akan jadi orang tua!');
    }
  }

  // anak ikut jadi maskot saat berumur 5-8 tahun (sekali per anak)
  for (const k of kids) {
    const age = ageOn(k.born, date);
    const key = `mascot:${k.name}:${k.born}`;
    if (age >= 5 && age <= 8 && !(career.moments ?? []).some((m) => m.key === key) && p.contract && rng.chance(0.08)) {
      career.inbox.unshift({ id: `mascot-${k.name}-${date}`, date, from: 'Keluarga', title: `${k.name} jadi maskot!`, body: `${k.name} menggandeng tanganmu saat masuk lapangan. Satu stadion bertepuk tangan, dan fotonya jadi sampul berita olahraga besok pagi.` });
      addMoment(career, { key, date, kind: 'family', title: `${k.name} jadi maskot di laga kandang` });
      addFans(career, p.contract.clubId, 3);
      break;
    }
  }
}

export const FAMILY_EVENTS: EventDef[] = [
  {
    id: 'baby',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Keluarga', title: 'Anak lahir', body: '' }),
    resolve: (c, choice, msg) => {
      const name = String(msg.data?.name ?? 'si kecil');
      const k = c.career;
      if (choice === 0) {
        addPartner(k, 12);
        k.family.support = clamp(k.family.support + 1, 1, 20);
        k.sharpness = clamp((k.sharpness ?? 60) - 4, 5, 100);
        k.stress = clamp(k.stress - 6, 0, 100);
        return `Beberapa hari penuh bersama ${name}. Kamu kurang tidur tapi tidak pernah sebahagia ini.`;
      }
      if (choice === 1) {
        addManager(k, 3);
        addPartner(k, -8);
        return 'Manajer menghargai profesionalismemu. Di rumah, suasananya sedikit dingin.';
      }
      addConfidence(k, 4);
      addFans(k, k.rel.clubId, 2);
      return `Kamu sudah menyiapkan selebrasi ayunan bayi untuk ${name}. Tinggal cetak golnya.`;
    },
  },
];
