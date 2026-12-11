// v0.71 Hari terakhir bursa transfer & perkenalan: tawaran panik di menit terakhir, tawaran yang
// hangus saat bursa tutup, rangkuman bursa, tes medis sebelum pindah, dan presentasi pemain baru
// di stadion di depan fans.

import type { Career, Club, Offer, Player, World } from '../types';
import type { EventDef } from './events';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { ageOn } from '../gen/player';
import { COUNTRY_BY_ID } from '../data/countries';
import { makeOffer, roleAt, transferWindow, SETTLE_DAYS } from './transfer';
import { feeText } from './market';
import { addFans, addManager, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { addConfidence } from './mind';
import { addMoment } from './moments';
import { recentForm } from './match';
import { stadiumName } from './rivals';

const DAY = 864e5;
const daysTo = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** Minggu ini minggu terakhir sebelum bursa tutup? */
export function deadlineWeek(date: string): string | null {
  const w = transferWindow(date);
  if (!w.open) return null;
  const d = daysTo(date, w.until);
  return d >= 0 && d < 7 ? w.until : null;
}

/**
 * Akhir minggu: suasana hari terakhir bursa, tawaran panik dari klub yang butuh pemain, tawaran lain
 * dibatasi sampai bursa tutup, dan rangkuman setelah bursa ditutup.
 */
export function deadlineWeekly(o: { world: World; career: Career; player: Player; notes: string[] }) {
  const { world, career, player: p, notes } = o;
  if (career.retired) return;
  const date = career.currentDate;
  const until = deadlineWeek(date);
  const rng = new Rng(`${career.characterSeed}:deadline:${date}`);

  // rangkuman setelah bursa tutup
  const dl = career.deadline;
  if (dl && !until && date > dl.until) {
    career.deadline = undefined;
    const club = p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
    if (dl.offers > 0 && !dl.moved && club) {
      addFans(career, club.id, 3);
      addNews(career, {
        kind: 'transfer',
        source: `Suara ${club.city}`,
        me: true,
        tone: 1,
        title: `${nickOf(p)} bertahan di ${club.name}`,
        body: `Bursa transfer resmi ditutup. Meski sempat diminati ${dl.offers} klub, ${nickOf(p)} tetap berseragam ${club.name}. Fans menyambut kabar ini dengan lega.`,
        fans: comments(rng, 2, [['signing', 1, club]], {}, hypeOf(career, p) / 2),
      });
    }
    // transfer termahal selama bursa ini (dari catatan bursa dunia)
    const from = addDays(dl.until, dl.until.slice(5, 7) === '01' ? -31 : -78);
    const deals = (world.transfers ?? []).filter((t) => t.date >= from && t.date <= dl.until).slice(0, 3);
    if (deals.length) {
      const name = (id: string) => world.clubs.find((c) => c.id === id)?.name ?? id;
      addNews(career, {
        kind: 'world',
        source: paper(rng),
        title: 'Bursa transfer resmi ditutup',
        body: `Mesin faks sudah dimatikan. Transfer terbesar bursa ini: ${deals.map((t) => `${t.name} ke ${name(t.toId)} (${feeText(t.fee)})`).join(', ')}.`,
      });
    }
    return;
  }
  if (!until) return;

  // minggu terakhir bursa (sekali per bursa)
  if (career.deadline?.until === until) return;
  const open = career.offers.filter((x) => x.type !== 'perpanjangan');
  career.deadline = { until, offers: open.length, moved: false };
  // tawaran klub lain hangus saat bursa tutup
  for (const x of open) if (x.expires > until) x.expires = until;
  if (open.length) notes.push(`⏰ Hari terakhir bursa transfer (${until.slice(8)}/${until.slice(5, 7)}). Tawaran untukmu hangus saat bursa tutup.`);

  // tawaran panik dari klub yang mendadak butuh pemain
  const club = p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;
  const age = ageOn(p.birthDate, date);
  const settled = !!career.signed && career.signed > addDays(date, -SETTLE_DAYS) && !career.listed;
  if (career.loan || career.injury || settled || age < 17 || p.ca < 40 || open.length >= 3) return;
  const form = recentForm(career) ?? 6.5;
  const chance = 0.15 + (career.listed ? 0.35 : 0) + (form >= 7.2 ? 0.1 : 0) + (!p.contract ? 0.2 : 0) + (date.slice(5, 7) === '01' ? -0.05 : 0);
  if (!rng.chance(chance)) return;
  const conf = COUNTRY_BY_ID[club?.countryId ?? p.nationalityId].confederation;
  const curRep = club?.reputation ?? 30;
  const pool = world.clubs.filter((c) => {
    if (c.id === club?.id || career.offers.some((x) => x.clubId === c.id)) return false;
    if (c.reputation < curRep - 12 || c.reputation > curRep + 22) return false;
    if (COUNTRY_BY_ID[c.countryId].confederation !== conf && career.agent?.tier !== 'super') return false;
    const role = roleAt(world, c.id, p, date);
    return role === 'Inti' || role === 'Rotasi';
  });
  if (!pool.length) return;
  const buyer = rng.weighted(pool.map((c) => [c, 1 + Math.max(0, c.reputation - curRep) / 8] as const));
  const offer: Offer = makeOffer(world, career, p, buyer, p.contract ? 'transfer' : 'bebas', roleAt(world, buyer.id, p, date), rng);
  offer.id = `${offer.id}-late`;
  offer.expires = until;
  offer.late = true;
  offer.fee = Math.round(offer.fee * 1.25);
  offer.wage = Math.round((offer.wage * 1.1) / 10) * 10;
  offer.signOn = Math.round(offer.signOn * 1.5);
  career.offers.push(offer);
  career.deadline.offers++;
  career.inbox.unshift({
    id: `w${career.week}-late-${buyer.id}`,
    date,
    from: buyer.name,
    title: `⏰ Tawaran menit terakhir dari ${buyer.name}`,
    body: `Bursa transfer tutup ${until.slice(8)}/${until.slice(5, 7)}. ${buyer.name} baru saja kehilangan pemain dan panik mencari pengganti. Mereka siap ${offer.fee ? `membayar ${feeText(offer.fee)} ke klubmu dan ` : ''}memberimu gaji €${offer.wage.toLocaleString('id-ID')} per minggu sebagai ${offer.role.toLowerCase()}. Tidak ada waktu untuk tawar-menawar panjang: putuskan sebelum bursa tutup. Lihat di Kontrak & transfer.`,
  });
  addNews(career, {
    kind: 'transfer',
    source: paper(rng),
    me: true,
    title: `Hari terakhir bursa: ${buyer.name} kejar ${nickOf(p)}`,
    body: `Wartawan berkemah di depan markas ${buyer.name}. Klub itu dikabarkan mengajukan tawaran mendadak untuk ${nickOf(p)}${club ? ` dari ${club.name}` : ''}.`,
    fans: comments(rng, 2, [['signing', 1, buyer]], {}, hypeOf(career, p) / 2),
  });
  notes.push(`⏰ ${buyer.name} mengajukan tawaran menit terakhir untukmu.`);
}

/**
 * Tes medis sebelum pindah klub. Cedera berat dalam setahun terakhir, sedang cedera, atau tubuh yang
 * rawan cedera bisa membuat klub menurunkan gaji, atau membatalkan transfer.
 */
export function medicalCheck(career: Career, p: Player, rng: Rng): 'ok' | 'renego' | 'fail' {
  const yearAgo = addDays(career.currentDate, -365);
  const serious = (career.injuries ?? []).some((r) => r.severity === 'berat' && r.date >= yearAgo);
  const prone = p.hidden['Injury Proneness'] >= 16;
  const risk = (career.injury ? (career.injury.weeksLeft >= 3 ? 0.5 : 0.2) : 0) + (serious ? 0.15 : 0) + (prone ? 0.05 : 0);
  if (!risk) return 'ok';
  const r = rng.float(0, 1);
  if (r < risk * 0.4) return 'fail';
  if (r < risk * 1.6) return 'renego';
  return 'ok';
}

/** Presentasi pemain baru di stadion: jumlah fans tergantung reputasi dan harga transfer */
export function unveil(world: World, career: Career, p: Player, club: Club, fee: number) {
  const star = clamp(0.03 + p.reputation.world / 300 + p.reputation.home / 600 + Math.min(0.25, fee / 60_000_000), 0.02, 0.65);
  const crowd = Math.max(150, Math.round((club.stadiumCapacity * star) / 50) * 50);
  const venue = stadiumName(world, club);
  const foreign = p.nationalityId !== club.countryId;
  career.inbox.unshift({
    id: `unveil-${club.id}-${career.currentDate}`,
    date: career.currentDate,
    from: club.name,
    title: `Presentasi di ${venue}`,
    body: `${club.name} memperkenalkanmu di ${venue}. ${crowd.toLocaleString('id-ID')} fans datang${fee >= 5_000_000 ? ', spanduk namamu sudah terpasang di tribun' : ''}. Pembawa acara menyerahkan mikrofon dan sebuah bola kepadamu.`,
    eventId: 'unveil',
    data: { clubId: club.id, crowd, foreign: foreign ? 1 : 0 },
    choices: [
      { label: 'Cium logo klub di dadamu', hint: 'Fans langsung jatuh cinta, tapi mereka akan ingat kalau kamu cepat pergi' },
      { label: 'Pamer juggling di depan tribun', hint: 'Butuh teknik yang bagus' },
      { label: foreign ? 'Sapa fans dengan bahasa lokal' : 'Pidato singkat: janji kerja keras', hint: 'Aman dan disukai' },
    ],
  });
  addMoment(career, { key: `unveil:${club.id}:${career.currentDate}`, date: career.currentDate, kind: 'club', title: `Diperkenalkan di depan ${crowd.toLocaleString('id-ID')} fans ${club.name}`, team: club.name });
}

export const DEADLINE_EVENTS: EventDef[] = [
  {
    id: 'unveil',
    cooldown: 0,
    weight: () => 0,
    create: () => ({ from: 'Klub', title: 'Presentasi', body: '' }),
    resolve: (c, choice, msg) => {
      const k = c.career;
      const clubId = String(msg.data?.clubId ?? '');
      const club = c.world.clubs.find((x) => x.id === clubId);
      const crowd = Number(msg.data?.crowd ?? 0);
      if (choice === 0) {
        addFans(k, clubId, 8);
        k.badgeKiss = { clubId, date: k.currentDate };
        addNews(k, {
          kind: 'transfer',
          source: club ? `Suara ${club.city}` : paper(c.rng),
          me: true,
          tone: 1,
          title: `${nickOf(c.player)} langsung cium logo ${club?.name ?? 'klub'}`,
          body: `Di depan ${crowd.toLocaleString('id-ID')} fans, ${nickOf(c.player)} mencium logo di dadanya. Tribun bergemuruh.`,
          fans: comments(c.rng, 3, [['signing', 1, club]], {}, hypeOf(k, c.player)),
        });
        return 'Tribun bergemuruh saat kamu mencium logo klub. Fans langsung menyanyikan namamu.';
      }
      if (choice === 1) {
        const tech = c.player.technical.Technique + c.player.mental.Flair / 2;
        if (tech >= 19 || c.rng.chance(clamp((tech - 10) / 12, 0.1, 0.9))) {
          addFans(k, clubId, 5);
          if (k.social) k.social.followers = Math.round(k.social.followers * 1.05 + 100);
          addConfidence(k, 2);
          return 'Bola menempel di kakimu: lutut, kepala, tumit, lalu kamu tendang ke tribun. Videonya ditonton jutaan kali.';
        }
        addFans(k, clubId, 1);
        addMedia(k, -1);
        addConfidence(k, -2);
        return 'Bola memantul dari lututmu dan menggelinding ke kaki fotografer. Tawa satu stadion terdengar ramah, tapi videonya jadi bahan meme.';
      }
      if (msg.data?.foreign) {
        addFans(k, clubId, 5);
        addMedia(k, 2);
        return 'Kalimat sederhana dalam bahasa lokal dengan aksen lucu disambut tepuk tangan meriah. Media memuji usahamu.';
      }
      addFans(k, clubId, 3);
      addManager(k, 1);
      return 'Kamu berjanji bekerja keras untuk lambang di dadamu. Sederhana, tapi fans menyukainya.';
    },
  },
];

/** Kamu mencium logo lalu pergi dalam setahun: fans lama merasa dikhianati */
export function badgeKissBetrayal(career: Career, oldClubId: string | undefined) {
  const kiss = career.badgeKiss;
  if (!kiss || !oldClubId || kiss.clubId !== oldClubId) return false;
  career.badgeKiss = undefined;
  if (kiss.date < addDays(career.currentDate, -365)) return false;
  addFans(career, oldClubId, -10);
  return true;
}
