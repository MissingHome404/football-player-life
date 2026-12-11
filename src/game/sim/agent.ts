// Agent dengan kepribadian (v0.60): tiap agent punya gaya kerja (negosiator ulung, mata duitan,
// setia, keras kepala), kemampuan negosiasi, dan hubungan denganmu. Gaya itu terasa di meja
// negosiasi (seberapa jauh klub mau naik, seberapa cepat klub kesal) dan di luar lapangan: agent
// mata duitan mendesakmu pindah dan membocorkan rumor, agent setia melindungimu dari media, dan
// agent lain kadang datang menawarkan diri.

import type { Agent, AgentStyle, AgentTier, Career, Message, Player, World } from '../types';
import type { EventCtx, EventDef } from './events';
import { Rng, clamp } from '../rng';
import { ageOn } from '../gen/player';
import { generateName, fullName } from '../gen/names';
import { clubStrengths } from './season';
import { addFans, addManager, addMedia } from './relations';
import { addNews, comments, hypeOf, nickOf, paper } from './news';
import { AGENT_INFO, agentAvailable, transferWindow } from './transfer';

export const AGENT_STYLES: AgentStyle[] = ['negosiator', 'rakus', 'setia', 'agresif'];

export const AGENT_STYLE: Record<
  AgentStyle,
  {
    label: string;
    desc: string;
    /** tambahan komisi */
    fee: number;
    /** klub mau naik lebih jauh (persen gaji) */
    ceil: number;
    /** kesabaran klub habis lebih cepat (>1) atau lebih lambat (<1) */
    burn: number;
    /** tambahan kemampuan negosiasi */
    skill: number;
  }
> = {
  negosiator: {
    label: 'Negosiator ulung',
    desc: 'Pintar membaca batas klub, jadi perkiraannya paling akurat. Negosiasi rapi tanpa drama.',
    fee: 0.01,
    ceil: 0.04,
    burn: 0.85,
    skill: 3,
  },
  rakus: {
    label: 'Mata duitan',
    desc: 'Mengejar kontrak besar demi komisi. Suka mendesakmu pindah dan membocorkan rumor ke media.',
    fee: 0.03,
    ceil: 0.06,
    burn: 1.05,
    skill: 0,
  },
  setia: {
    label: 'Setia & kalem',
    desc: 'Komisi lebih kecil, memikirkan kariermu jangka panjang, dan pasang badan saat media menyerangmu.',
    fee: -0.01,
    ceil: 0,
    burn: 0.7,
    skill: 0,
  },
  agresif: {
    label: 'Keras kepala',
    desc: 'Menekan klub habis-habisan. Gaji bisa lebih tinggi, tapi klub lebih cepat kesal dan bisa mundur.',
    fee: 0,
    ceil: 0.1,
    burn: 1.35,
    skill: 1,
  },
};

const TIER_SKILL: Record<AgentTier, [number, number]> = { lokal: [5, 11], regional: [9, 15], super: [13, 18] };

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Gaya agent (save lama tidak punya: diturunkan dari namanya) */
export const styleOf = (a: Agent): AgentStyle => a.style ?? AGENT_STYLES[hash(a.name) % AGENT_STYLES.length];
export const skillOf = (a: Agent): number => a.skill ?? 7 + ['lokal', 'regional', 'super'].indexOf(a.tier) * 4;
export const trustOf = (a: Agent): number => a.trust ?? 55;

export const TRUST_LABEL = (v: number) => (v >= 75 ? 'Sangat dekat' : v >= 55 ? 'Baik' : v >= 35 ? 'Biasa' : v >= 20 ? 'Renggang' : 'Hampir pecah');

export function addTrust(career: Career, d: number) {
  if (!career.agent) return;
  career.agent = { ...career.agent, trust: clamp(Math.round(trustOf(career.agent) + d), 0, 100) };
}

function makeAgent(rng: Rng, p: Player, tier: AgentTier, style: AgentStyle, date: string): Agent {
  const country = tier === 'lokal' ? p.nationalityId : rng.pick(['ENG', 'ESP', 'ITA', 'POR', 'NED', 'FRA', 'GER', p.nationalityId]);
  const [lo, hi] = TIER_SKILL[tier];
  return {
    tier,
    name: fullName(generateName(rng, country)),
    fee: Math.max(0.02, Math.round((AGENT_INFO[tier].fee + AGENT_STYLE[style].fee) * 100) / 100),
    since: date,
    style,
    skill: clamp(rng.int(lo, hi) + AGENT_STYLE[style].skill, 1, 20),
    trust: 55,
  };
}

/** Tiga calon agent untuk satu tingkat (berganti tiap 8 minggu) */
export function agentCandidates(career: Career, p: Player, tier: AgentTier): Agent[] {
  const rng = new Rng(`agents:${career.characterSeed}:${tier}:${Math.floor(career.week / 8)}`);
  const styles = rng.shuffle([...AGENT_STYLES]).slice(0, 3);
  return styles.map((s) => makeAgent(rng, p, tier, s, career.currentDate));
}

/** Sewa agent pilihan */
export function hireAgent(career: Career, agent: Agent): Career {
  return { ...career, agent: { ...agent, since: career.currentDate, trust: agent.trust ?? 55 } };
}

const weeksAt = (career: Career) => Math.floor((Date.parse(career.currentDate) - Date.parse(career.joined)) / (7 * 86_400_000));

function ready(career: Career, id: string, cd: number) {
  const last = career.cooldowns[id];
  return last === undefined || career.week - last >= cd;
}

type Data = Record<string, string | number>;

function push(career: Career, ctx: EventCtx, id: keyof typeof AGENT_EVENTS, data?: Data) {
  const def = AGENT_EVENTS[id];
  career.cooldowns[id] = career.week;
  const body = id === 'agent_poach' && data ? poachMessage(career, data) : def.create(ctx);
  const msg: Message = { id: `w${career.week}-${id}`, date: career.currentDate, ...body, ...(data ? { data } : {}) };
  if (!msg.choices?.length && def.resolve) msg.result = def.resolve(ctx, 0, msg) || undefined;
  career.inbox.unshift(msg);
}

/** Urusan agent tiap minggu: hubungan, desakan pindah, bocoran rumor, perlindungan media, agent lain */
export function agentWeek(o: { world: World; career: Career; player: Player; notes: string[]; ctx: EventCtx }): void {
  const { world, career, player: p, notes, ctx } = o;
  if (career.retired) return;
  const rng = new Rng(`${career.characterSeed}:agent:${career.week}`);
  const age = ageOn(p.birthDate, career.currentDate);
  const a = career.agent;
  const club = p.contract ? world.clubs.find((c) => c.id === p.contract!.clubId) : undefined;

  if (!a) {
    // pemain muda berkontrak tanpa agent kadang didatangi agent
    if (p.contract && !p.isYouth && age >= 17 && ready(career, 'agent_poach', 30) && rng.chance(0.06)) {
      const tier: AgentTier = agentAvailable('regional', p) && rng.chance(0.5) ? 'regional' : 'lokal';
      const cand = rng.pick(agentCandidates({ ...career, week: career.week + 8 * rng.int(1, 9) }, p, tier));
      push(career, ctx, 'agent_poach', { name: cand.name, tier: cand.tier, style: styleOf(cand), skill: skillOf(cand), fee: cand.fee, none: 1 });
    }
    return;
  }

  const style = styleOf(a);
  const trust = trustOf(a);

  // hubungan yang hancur: agent mundur sendiri
  if (trust <= 10) {
    career.inbox.unshift({
      id: `w${career.week}-agent_quit`,
      date: career.currentDate,
      from: a.name,
      title: 'Agentmu mundur',
      body: `${a.name}: "Aku rasa kita sudah tidak sejalan. Mulai hari ini aku tidak mewakilimu lagi. Semoga sukses."`,
    });
    notes.push(`💼 ${a.name} berhenti menjadi agentmu.`);
    career.agent = null;
    return;
  }
  // pelan-pelan kembali ke biasa
  if (career.week % 6 === 0 && trust !== 55) addTrust(career, trust > 55 ? -1 : 1);

  const strength = club ? (clubStrengths(world).get(club.id)?.senior ?? p.ca) : p.ca;
  const win = transferWindow(career.currentDate);
  const md = career.currentDate.slice(5);
  const nearWindow = win.open || (md >= '05-01' && md < '06-15');
  const openOffers = career.offers.filter((x) => x.type !== 'perpanjangan').length;

  // 1. desakan pindah (mata duitan, kadang keras kepala)
  if (
    club &&
    !career.loan &&
    !career.listed &&
    (style === 'rakus' || (style === 'agresif' && rng.chance(0.5))) &&
    weeksAt(career) >= 40 &&
    p.ca >= strength + 4 &&
    nearWindow &&
    ready(career, 'agent_push', 26) &&
    rng.chance(0.3)
  ) {
    push(career, ctx, 'agent_push');
    return;
  }
  // 2. bocoran rumor ke media
  if (
    club &&
    (style === 'rakus' || style === 'agresif') &&
    (openOffers > 0 || career.listed) &&
    ready(career, 'agent_leak', 20) &&
    rng.chance(style === 'rakus' ? 0.25 : 0.12)
  ) {
    push(career, ctx, 'agent_leak');
    return;
  }
  // 3. agent setia pasang badan saat kamu tertekan
  if (style === 'setia' && career.stress >= 65 && ready(career, 'agent_shield', 12) && rng.chance(0.35)) {
    push(career, ctx, 'agent_shield');
    return;
  }
  // 4. agent lain menawarkan diri (hubungan renggang, atau kamu sudah terlalu besar untuk agent lokal)
  const outgrown = a.tier === 'lokal' && agentAvailable('regional', p);
  if ((trust < 40 || outgrown) && ready(career, 'agent_poach', 30) && rng.chance(outgrown ? 0.08 : 0.05)) {
    const tiers = (['super', 'regional', 'lokal'] as AgentTier[]).filter((t) => agentAvailable(t, p));
    const tier = tiers[0] === 'super' && rng.chance(0.5) ? 'super' : (tiers.find((t) => t !== 'super') ?? 'lokal');
    const cand = rng.pick(agentCandidates({ ...career, week: career.week + 8 * rng.int(1, 9) }, p, tier).filter((x) => x.style !== style));
    if (cand) push(career, ctx, 'agent_poach', { name: cand.name, tier: cand.tier, style: styleOf(cand), skill: skillOf(cand), fee: cand.fee });
  }
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

function poachMessage(career: Career, d: Data) {
  const style = AGENT_STYLE[(d.style as AgentStyle) ?? 'negosiator'];
  const info = AGENT_INFO[(d.tier as AgentTier) ?? 'lokal'];
  const mine = career.agent;
  const fee = pct(Number(d.fee ?? info.fee));
  return {
    from: String(d.name),
    title: mine ? 'Agent lain ingin mewakilimu' : 'Seorang agent menawarkan jasa',
    body: `${d.name}, ${info.label.toLowerCase()} bergaya "${style.label.toLowerCase()}", menghubungimu: "${mine ? `Aku dengar ${mine.name} kurang mengurusmu. ` : ''}Aku bisa membuka pintu yang lebih besar untukmu." Komisinya ${fee}, kemampuan negosiasi ${d.skill}/20. ${style.desc}`,
    eventId: 'agent_poach',
    choices: [
      { label: mine ? `Pindah ke ${d.name}` : `Sewa ${d.name}`, hint: `Komisi ${fee}` },
      { label: mine ? 'Tetap dengan agentku' : 'Tidak, terima kasih', hint: mine ? 'Agentmu senang kamu setia' : undefined },
    ],
  };
}

export const AGENT_EVENTS: Record<string, EventDef> = {
  agent_push: {
    id: 'agent_push',
    cooldown: 26,
    weight: () => 0,
    create: (c) => {
      const a = c.career.agent!;
      const name = c.club?.name ?? 'klubmu';
      return {
        from: a.name,
        title: 'Agentmu ingin kamu pindah',
        body: `${a.name}: "Dengar, kamu sudah terlalu bagus untuk ${name}. Ada klub yang lebih besar yang bisa bayar dua kali lipat. Biar aku yang urus, kamu tinggal tanda tangan."`,
        eventId: 'agent_push',
        choices: [
          { label: 'Oke, carikan klub baru', hint: 'Kamu masuk daftar jual, agent senang, manajer kecewa' },
          { label: 'Aku masih betah di sini', hint: 'Agent kecewa' },
          { label: 'Kamu kerja untukku, bukan sebaliknya', hint: 'Agent bisa tersinggung berat' },
        ],
      };
    },
    resolve: (c, choice) => {
      if (choice === 0) {
        c.career.listed = true;
        addTrust(c.career, 12);
        addManager(c.career, -5);
        return 'Agentmu langsung menelepon beberapa klub. Kamu masuk daftar jual, dan manajer tidak senang mendengarnya.';
      }
      if (choice === 1) {
        addTrust(c.career, styleOf(c.career.agent!) === 'rakus' ? -12 : -7);
        return 'Agentmu menghela napas: "Terserah kamu. Tapi kesempatan tidak datang dua kali."';
      }
      if (c.rng.chance(0.5)) {
        addTrust(c.career, -6);
        return 'Agentmu diam sebentar lalu minta maaf. Dia tidak akan mendesak lagi untuk sementara.';
      }
      addTrust(c.career, -22);
      return 'Agentmu tersinggung. Hubungan kalian jadi dingin.';
    },
  },

  agent_leak: {
    id: 'agent_leak',
    cooldown: 20,
    weight: () => 0,
    create: (c) => {
      const a = c.career.agent!;
      const nick = nickOf(c.player);
      const src = paper(c.rng);
      const hype = hypeOf(c.career, c.player);
      addNews(c.career, {
        kind: 'transfer',
        me: true,
        tone: -1,
        source: src,
        title: `Agen ${nick}: "Klien saya terbuka untuk tantangan baru"`,
        body: `${a.name}, agen ${fullName(c.player)}, mengaku sudah dihubungi beberapa klub. "Pemain sekelas dia pantas berada di level lebih tinggi," katanya. Fans ${c.club?.name ?? 'klubnya'} bereaksi keras.`,
        fans: comments(c.rng, 4, [['leak', -1, c.club]], { nick }, hype),
      });
      addManager(c.career, -5);
      addFans(c.career, c.club?.id, -5);
      addMedia(c.career, 2);
      c.career.cooldowns.leak_boost = c.career.week;
      return {
        from: 'Media',
        title: 'Agentmu bicara ke media',
        body: `${a.name} membocorkan ke ${src} bahwa kamu terbuka untuk pindah. Manajer dan fans ${c.club?.name ?? 'klubmu'} kesal, tapi klub lain jadi lebih memperhatikanmu.`,
        eventId: 'agent_leak',
        choices: [
          { label: 'Tegur agentmu', hint: 'Agent kesal, manajer sedikit lega' },
          { label: 'Biarkan saja', hint: 'Tawaran klub lain lebih sering datang' },
        ],
      };
    },
    resolve: (c, choice) => {
      if (choice === 0) {
        addTrust(c.career, -8);
        addManager(c.career, 3);
        return 'Kamu menegur agentmu. Dia menggerutu tapi berjanji lebih hati-hati.';
      }
      addTrust(c.career, 4);
      return 'Kamu membiarkannya. Beberapa minggu ke depan klub lain lebih sering melirikmu.';
    },
  },

  agent_shield: {
    id: 'agent_shield',
    cooldown: 12,
    weight: () => 0,
    create: (c) => {
      const a = c.career.agent!;
      return {
        from: a.name,
        title: 'Agentmu pasang badan',
        body: `${a.name}: "Aku lihat kamu lagi capek. Urusan media, sponsor, dan telepon-telepon itu biar aku yang tangani dulu. Fokus saja ke sepak bola."`,
        eventId: 'agent_shield',
      };
    },
    resolve: (c) => {
      c.career.stress = clamp(c.career.stress - 7, 0, 100);
      addMedia(c.career, 2);
      addTrust(c.career, 5);
      return 'Stres turun karena agentmu mengurus semua gangguan di luar lapangan.';
    },
  },

  agent_poach: {
    id: 'agent_poach',
    cooldown: 30,
    weight: () => 0,
    create: (c) => poachMessage(c.career, { name: 'Seorang agent', tier: 'lokal', style: 'negosiator', skill: 8, fee: 0.06 }),
    resolve: (c, choice, msg) => {
      const d = msg.data ?? {};
      if (choice === 0) {
        const old = c.career.agent?.name;
        c.career.agent = {
          tier: (d.tier as AgentTier) ?? 'lokal',
          name: String(d.name),
          fee: Number(d.fee),
          since: c.career.currentDate,
          style: d.style as AgentStyle,
          skill: Number(d.skill),
          trust: 60,
        };
        return old ? `Kamu meninggalkan ${old}. ${d.name} sekarang agentmu.` : `${d.name} sekarang agentmu.`;
      }
      if (c.career.agent) {
        addTrust(c.career, 8);
        return 'Kamu menolak. Agentmu mendengar kabar itu dan menghargai kesetiaanmu.';
      }
      return 'Kamu menolak tawarannya.';
    },
  },
};

/** Agent yang mengurus kontrak baru/perpanjangan senang (komisi!) */
export function agentDealDone(career: Career, isNew: boolean, wage: number, oldWage: number) {
  const a = career.agent;
  if (!a) return;
  const up = oldWage > 0 ? wage / oldWage - 1 : 0.3;
  const style = styleOf(a);
  let d = isNew ? 6 : 3;
  if (style === 'rakus') d += up >= 0.3 ? 8 : up < 0.05 ? -6 : 0;
  if (style === 'setia' && !isNew) d += 3;
  addTrust(career, d);
}

/** Bocoran rumor oleh agent: klub lain lebih sering melirik selama ~6 minggu */
export const leakBoost = (career: Career) => {
  const w = career.cooldowns.leak_boost;
  return w !== undefined && career.week - w <= 6 ? 0.12 : 0;
};
