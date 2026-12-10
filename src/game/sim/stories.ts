// Event inbox yang membuat dunia di sekitarmu terasa hidup: konferensi pers soal rumor transfer,
// fans kecil di depan tempat latihan, serbuan netizen setelah laga buruk, rekan setim yang butuh
// bantuan, dan undangan acara amal. Pilihanmu mengubah relasi, stres, citra, dan sering jadi berita.

import type { EventDef, EventCtx } from './events';
import { clamp } from '../rng';
import { addDays } from '../date';
import { addFans, addManager, addMate, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';

function addStress(c: EventCtx, d: number) {
  c.career.stress = clamp(Math.round(c.career.stress + d), 0, 100);
}
function addImage(c: EventCtx, d: number) {
  if (c.career.social) c.career.social.image = clamp(c.career.social.image + d, 0, 100);
}
const recent = (c: EventCtx) => {
  const m = c.career.matches[0];
  return m && m.minutes > 0 && m.date > addDays(c.career.currentDate, -7) ? m : undefined;
};

/** Wartawan bertanya soal rumor transfer (ada tawaran klub lain yang masih berlaku) */
const PRESS_RUMOUR: EventDef = {
  id: 'press_rumour',
  cooldown: 6,
  weight: (c) => (c.club && c.career.offers.some((o) => o.type !== 'perpanjangan') ? 3 : 0),
  create: (c) => {
    const o = c.career.offers.find((x) => x.type !== 'perpanjangan')!;
    const k = c.world.clubs.find((x) => x.id === o.clubId);
    return {
      from: 'Konferensi pers',
      title: `Ditanya soal rumor ${k?.name ?? 'transfer'}`,
      body: `Di sesi media sebelum latihan, seorang wartawan langsung bertanya: "Benarkah kamu tertarik pindah ke ${k?.name ?? 'klub lain'}?" Semua kamera mengarah padamu, dan staf klub ${c.club!.name} ikut mendengarkan.`,
      eventId: 'press_rumour',
      data: { clubId: o.clubId },
      choices: [
        { label: 'Setia', hint: '"Aku bahagia di sini." Fans & manajer senang' },
        { label: 'Terbuka', hint: '"Semua kemungkinan terbuka." Fans kecewa, media heboh' },
        { label: 'Tanpa komentar', hint: 'Aman, tapi spekulasi jalan terus' },
      ],
    };
  },
  resolve: (c, choice, msg) => {
    const k = c.world.clubs.find((x) => x.id === msg.data!.clubId);
    const nick = nickOf(c.player);
    const club = c.club;
    const hype = hypeOf(c.career, c.player);
    if (choice === 0) {
      addFans(c.career, club?.id, 6);
      addManager(c.career, 4);
      addMedia(c.career, 1);
      addNews(c.career, { kind: 'transfer', source: paper(c.rng), title: `${nick}: "Aku bahagia di ${club?.name}"`, body: `${nick} menepis rumor kepindahan ke ${k?.name ?? 'klub lain'} dan menegaskan komitmennya.`, me: true, tone: 1, fans: comments(c.rng, 3, [['welcome', 1, club], ['milestone', 1, club], ['ok', 0, undefined]], { nick }, hype) });
      return 'Fans membanjiri media sosialmu dengan pujian. Manajer menepuk bahumu setelah latihan.';
    }
    if (choice === 1) {
      addFans(c.career, club?.id, -8);
      addManager(c.career, -4);
      addMedia(c.career, 5);
      addNews(c.career, { kind: 'transfer', source: paper(c.rng), title: `${nick} buka pintu untuk ${k?.name ?? 'klub lain'}`, body: `"Semua kemungkinan terbuka," kata ${nick} saat ditanya soal minat ${k?.name ?? 'klub lain'}. Fans ${club?.name} gelisah.`, me: true, tone: -1, fans: comments(c.rng, 4, [['farewell', -1, club], ['farewell', -1, club], ['welcome', 1, k]], { nick }, hype) });
      return 'Kutipanmu jadi judul utama. Fans klub kecewa, tapi peminatmu makin yakin.';
    }
    addStress(c, -1);
    return 'Kamu tersenyum dan berkata "tanpa komentar". Wartawan kecewa, tapi kamu tidak menambah masalah.';
  },
};

/** Fans kecil menunggu di depan tempat latihan */
const YOUNG_FAN: EventDef = {
  id: 'young_fan',
  cooldown: 10,
  weight: (c) => (c.club && c.player.reputation.home >= 20 ? 1 + c.player.reputation.home / 40 : 0),
  create: (c) => ({
    from: 'Di depan tempat latihan',
    title: 'Seorang fans kecil menunggumu',
    body: `Seorang anak kecil berbaju ${c.club!.name} dengan nomormu sudah menunggu dua jam di depan gerbang tempat latihan. Dia memegang spidol dan bola kusam. Kamu sedang buru-buru pulang.`,
    eventId: 'young_fan',
    choices: [
      { label: 'Luangkan waktu', hint: 'Foto, tanda tangan, ngobrol sebentar' },
      { label: 'Tanda tangan cepat', hint: 'Sopan tapi singkat' },
      { label: 'Lewat saja', hint: 'Kamu capek hari ini' },
    ],
  }),
  resolve: (c, choice) => {
    const nick = nickOf(c.player);
    if (choice === 0) {
      addFans(c.career, c.club?.id, 4);
      addImage(c, 3);
      addStress(c, -3);
      const viral = c.rng.chance(0.35);
      if (viral) {
        if (c.career.social) c.career.social.followers = Math.round(c.career.social.followers * 1.04 + 200);
        addNews(c.career, { kind: 'gossip', source: paper(c.rng), title: `Video ${nick} dan fans cilik bikin netizen terharu`, body: `Video ${nick} menemani seorang fans kecil di depan tempat latihan ${c.club?.name} ditonton jutaan kali.`, me: true, tone: 1, fans: comments(c.rng, 3, [['milestone', 1, c.club], ['good', 1, undefined]], { nick, rating: '' }, hypeOf(c.career, c.player)) });
        return 'Orang tuanya merekam momen itu, dan videonya viral! Pengikutmu bertambah.';
      }
      return 'Senyum anak itu membuat harimu lebih ringan.';
    }
    if (choice === 1) {
      addFans(c.career, c.club?.id, 1);
      return 'Anak itu tetap senang mendapat tanda tanganmu.';
    }
    addFans(c.career, c.club?.id, -2);
    addImage(c, -2);
    if (c.rng.chance(0.25)) {
      addNews(c.career, { kind: 'gossip', source: paper(c.rng), title: `${nick} cuek pada fans cilik?`, body: `Seorang ibu mengunggah cerita anaknya yang dilewati begitu saja oleh ${nick}. Unggahan itu ramai dibagikan.`, me: true, tone: -1 });
      return 'Ibunya mengunggah ceritanya ke media sosial. Sebagian netizen menyebutmu sombong.';
    }
    return 'Kamu bergegas pulang. Anak itu terlihat kecewa.';
  },
};

/** Akun media sosialmu diserbu hujatan setelah laga buruk */
const NETIZEN_STORM: EventDef = {
  id: 'netizen_storm',
  cooldown: 8,
  weight: (c) => {
    const m = recent(c);
    if (!m || (c.career.social?.followers ?? 0) < 1500) return 0;
    const bad = (m.rating ?? 7) <= 5.9 || m.card === 'R' || m.card === 'YR';
    return bad ? 2 + (20 - c.player.personality.Temperament) / 8 : 0;
  },
  create: (c) => {
    const m = recent(c)!;
    return {
      from: 'Media sosial',
      title: 'Kolom komentarmu diserbu netizen',
      body: `Setelah laga melawan ${m.opponent}${m.card && m.card !== 'Y' ? ' dan kartu merahmu' : ''}, ribuan komentar pedas memenuhi unggahan terakhirmu. Beberapa sudah keterlaluan.`,
      eventId: 'netizen_storm',
      choices: [
        { label: 'Minta maaf & janji bangkit', hint: 'Fans menghargai, media netral' },
        { label: 'Balas netizen', hint: 'Lega sesaat, tapi bisa jadi berita' },
        { label: 'Matikan HP seminggu', hint: 'Stres turun, pengikut stagnan' },
      ],
    };
  },
  resolve: (c, choice) => {
    const nick = nickOf(c.player);
    if (choice === 0) {
      addFans(c.career, c.club?.id, 5);
      addMedia(c.career, 2);
      addImage(c, 2);
      return 'Pesanmu disambut baik. "Kami tunggu kebangkitanmu," tulis akun fans resmi.';
    }
    if (choice === 1) {
      addStress(c, -3);
      addMedia(c.career, -5);
      addImage(c, -5);
      if (c.rng.chance(0.4)) c.player.personality.Controversy = clamp(c.player.personality.Controversy + 1, 1, 20);
      addNews(c.career, { kind: 'gossip', source: paper(c.rng), title: `${nick} terlibat perang komentar dengan netizen`, body: `${nick} membalas sejumlah komentar pedas di akunnya. Tangkapan layarnya beredar ke mana-mana.`, me: true, tone: -1, fans: comments(c.rng, 4, [['gossip', -1, c.club], ['bad', -1, c.club], ['gossip', 0, undefined]], { nick, rating: '' }, hypeOf(c.career, c.player)) });
      return 'Rasanya puas, tapi tangkapan layarmu jadi berita.';
    }
    addStress(c, -6);
    if (c.career.social) c.career.social.followers = Math.round(c.career.social.followers * 0.99);
    return 'Seminggu tanpa media sosial. Kepalamu jauh lebih jernih.';
  },
};

/** Sahabat di klub sedang kesulitan */
const MATE_TROUBLE: EventDef = {
  id: 'mate_trouble',
  cooldown: 14,
  weight: (c) => (c.career.rel.mates.some((m) => m.tag === 'sahabat' && m.clubId === c.career.rel.clubId) ? 1.2 : 0),
  create: (c) => {
    const m = c.career.rel.mates.find((x) => x.tag === 'sahabat' && x.clubId === c.career.rel.clubId)!;
    const amount = Math.max(50, Math.round(1500 * c.econ));
    const why = c.rng.pick(['orang tuanya sakit dan butuh biaya rumah sakit', 'dia terlilit utang setelah salah investasi', 'dia baru dicoret dari skuad dan kehilangan bonus']);
    return {
      from: m.name,
      title: `${m.name.split(' ')[0]} butuh bantuan`,
      body: `Sahabatmu ${m.name} bercerita di ruang ganti: ${why}. Dia ragu, lalu bertanya apakah kamu bisa meminjamkan €${amount.toLocaleString('id-ID')}.`,
      eventId: 'mate_trouble',
      data: { amount, name: m.name },
      choices: [
        { label: 'Pinjamkan uang', hint: `-€${amount.toLocaleString('id-ID')}, persahabatan makin kuat` },
        { label: 'Bantu dengan cara lain', hint: 'Temani dan kenalkan ke penasihat keuangan' },
        { label: 'Tolak', hint: 'Uangmu aman, hubungan merenggang' },
      ],
    };
  },
  resolve: (c, choice, msg) => {
    const amount = Number(msg.data!.amount);
    const name = String(msg.data!.name);
    if (choice === 0) {
      if (c.career.money < amount) {
        addMate(c.career, 'sahabat', 3);
        return `Uangmu tidak cukup. ${name} mengerti, dan menghargai niatmu.`;
      }
      c.career.money -= amount;
      addMate(c.career, 'sahabat', 15);
      // kadang uangnya kembali beberapa bulan kemudian (tidak dilacak, langsung kembali sebagian)
      if (c.rng.chance(0.6)) {
        c.career.money += Math.round(amount * 0.5);
        return `${name} sangat berterima kasih dan langsung mengembalikan separuhnya setelah gajian. Sisanya dia janji menyusul.`;
      }
      return `${name} memelukmu. "Aku tidak akan lupa ini."`;
    }
    if (choice === 1) {
      addMate(c.career, 'sahabat', 7);
      addStress(c, 1);
      return `Kamu menemani ${name} mencari jalan keluar. Butuh waktu, tapi dia merasa tidak sendirian.`;
    }
    addMate(c.career, 'sahabat', -12);
    return `${name} bilang tidak apa-apa, tapi sejak itu dia lebih banyak diam di ruang ganti.`;
  },
};

/** Undangan acara amal klub */
const CHARITY: EventDef = {
  id: 'charity_visit',
  cooldown: 16,
  weight: (c) => (c.club ? 0.8 + c.player.reputation.home / 60 : 0),
  create: (c) => ({
    from: `Yayasan ${c.club!.name}`,
    title: 'Undangan kunjungan ke rumah sakit anak',
    body: `Yayasan ${c.club!.name} mengajakmu mengunjungi bangsal anak di rumah sakit ${c.club!.city} pada hari liburmu. Tidak ada bayaran, dan kamu sebenarnya ingin istirahat.`,
    eventId: 'charity_visit',
    choices: [
      { label: 'Datang', hint: 'Citra & fans naik, hati lebih tenang' },
      { label: 'Kirim hadiah saja', hint: 'Bayar jersey bertanda tangan untuk anak-anak' },
      { label: 'Istirahat', hint: 'Kebugaran sedikit naik' },
    ],
  }),
  resolve: (c, choice) => {
    const nick = nickOf(c.player);
    if (choice === 0) {
      addFans(c.career, c.club?.id, 4);
      addMedia(c.career, 4);
      addImage(c, 5);
      addStress(c, -4);
      addNews(c.career, { kind: 'gossip', source: `Suara ${c.club?.city ?? 'Kota'}`, title: `${nick} hibur pasien cilik di rumah sakit`, body: `${nick} menghabiskan hari liburnya bermain dan membagikan hadiah untuk anak-anak di bangsal rumah sakit ${c.club?.city}.`, me: true, tone: 1, fans: comments(c.rng, 3, [['milestone', 1, c.club], ['good', 1, undefined]], { nick, rating: '' }, hypeOf(c.career, c.player)) });
      return 'Senyum anak-anak itu membekas. Fotomu bersama mereka ramai dibagikan.';
    }
    if (choice === 1) {
      const cost = Math.max(20, Math.round(300 * c.econ));
      c.career.money -= cost;
      addImage(c, 2);
      addFans(c.career, c.club?.id, 1);
      return `Kamu mengirim jersey bertanda tangan (€${cost.toLocaleString('id-ID')}). Yayasan berterima kasih.`;
    }
    c.career.fitness = clamp(c.career.fitness + 3, 0, 100);
    return 'Kamu beristirahat di rumah. Badanmu terasa lebih segar.';
  },
};

/** Konferensi pers jelang laga besar (pesan dibuat oleh news.ts, tidak muncul acak) */
const PREMATCH_PRESS: EventDef = {
  id: 'prematch_press', // = PREMATCH_EVENT di news.ts
  cooldown: 0,
  weight: () => 0,
  create: () => ({ from: 'Konferensi pers', title: 'Konferensi pers', body: '' }),
  resolve: (c, choice, msg) => {
    const d = msg.data!;
    const stance = (['tenang', 'janji', 'panas'] as const)[choice] ?? 'tenang';
    c.career.promise = { date: String(d.date), oppId: String(d.oppId), stance, label: String(d.label) };
    const nick = nickOf(c.player);
    const opp = c.world.clubs.find((k) => k.id === d.oppId);
    if (stance === 'tenang') {
      addStress(c, -2);
      addMedia(c.career, 2);
      return `"${opp?.name ?? 'Lawan'} tim yang bagus, kami harus bermain sempurna." Wartawan mencatat sikapmu yang dewasa.`;
    }
    const pressure = c.player.personality.Pressure;
    if (stance === 'janji') {
      addFans(c.career, c.club?.id, 3);
      addStress(c, pressure < 10 ? 4 : 2);
      addNews(c.career, { kind: 'match', source: paper(c.rng), title: `${nick}: "Kami akan menang di ${String(d.label)}"`, body: `${nick} berjanji timnya akan mengalahkan ${opp?.name ?? 'lawan'}.`, me: true, fans: comments(c.rng, 3, [['hype', 1, c.club], ['rivalHype', -1, opp, true]], { nick }, hypeOf(c.career, c.player)) });
      return '"Kami akan menang. Titik." Fans bersorak, tapi sekarang semua mata menagih janjimu.';
    }
    addFans(c.career, c.club?.id, 4);
    addMedia(c.career, -3);
    addStress(c, pressure < 10 ? 5 : 2);
    if (c.rng.chance(0.3)) c.player.personality.Controversy = clamp(c.player.personality.Controversy + 1, 1, 20);
    addNews(c.career, { kind: 'gossip', source: paper(c.rng), title: `${nick} panaskan suasana jelang ${String(d.label)}`, body: `"Mereka beruntung kalau cuma kalah dua gol," kata ${nick} tentang ${opp?.name ?? 'lawan'}. Kubu lawan langsung bereaksi.`, me: true, tone: -1, fans: comments(c.rng, 4, [['hype', 1, c.club], ['rivalHype', -1, opp, true], ['rivalHype', -1, opp, true]], { nick }, hypeOf(c.career, c.player)) });
    return 'Kutipanmu jadi judul utama dan dipajang di ruang ganti lawan. Laga ini sekarang soal harga diri.';
  },
};

export const STORY_EVENTS: EventDef[] = [PRESS_RUMOUR, YOUNG_FAN, NETIZEN_STORM, MATE_TROUBLE, CHARITY, PREMATCH_PRESS];
