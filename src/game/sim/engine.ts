// Mesin pertandingan 2D (versi 2). 22 pemain bergerak dengan kecepatan normal, sementara
// jam pertandingan berjalan 18 kali lebih cepat: satu babak = 150 detik permainan
// (sekitar 3,3 menit waktu nyata di layar). Tidak ada kendali dari pemain: setiap keputusan (umpan, dribel,
// tembak, tekel, posisi, kapan sprint) dihitung dari atribut, seperti FM.
//
// Versi 2: bola punya tinggi (lambung, pantul, gelinding), kiper menepis atau menangkap di
// posisinya, gol harus melewati garis di antara tiang, offside, garis pertahanan, bola mati
// (lemparan ke dalam, tendangan gawang, bebas, pojok, penalti) dengan aturan jarak, dan gerak
// pemain yang berbeda menurut atribut (kecepatan, akselerasi, reaksi, positioning).
//
// Versi 4: gaya main tim (penguasaan bola, gegenpress, serangan balik, langsung, sayap,
// bertahan), keunggulan kandang, performa harian, kartu kuning/merah, bola mati dari sayap
// diumpan ke kotak, dan bola yang dibuang bek ke luar garis gawang (sepak pojok).
//
// Deterministik: input + seed yang sama selalu menghasilkan pertandingan yang sama,
// jadi hasil yang dihitung di simulasi mingguan bisa ditonton ulang persis sama.

import type { Player, PlayingStyle } from '../types';
import type { Position } from '../data/attributes';
import { Rng, clamp } from '../rng';
import {
  FORMATIONS,
  FORMATION_IDS,
  SHAPES,
  assignXI,
  bestSpot,
  isBox,
  isCB,
  isCentralMid,
  isDef,
  isFB,
  isHold,
  isST,
  isWideMid,
  isWing,
  slotGroup,
  spotFamiliarity,
  type FormationId,
  type Slot,
  type SlotGroup,
  type Spot,
} from './formation';
import { shortName } from '../gen/names';
import { defaultOop, pickRole, playStyle, slotKind, type Duty, type OopRole, type RoleK } from './roleplay';
import { playTraits, traitK } from './traits';
import { ROLE_DUTIES, aiFamiliarity, mentalityLabel, type Tactic, type TacticK } from './tactics';

/** Naik setiap kali hasil mesin berubah untuk input yang sama (tayangan ulang lama tidak cocok lagi) */
export const ENGINE_VERSION = 38;

export const PITCH_W = 105;
export const PITCH_H = 68;
export const HALF = 150; // detik permainan per babak
export const FULL = HALF * 2;
/** v20 satu babak perpanjangan waktu (15 menit) */
export const ET_HALF = HALF / 3;
export const DT = 0.1;
export const GOAL_HALF = 3.66;
export const BAR = 2.44;
export const NET_DEPTH = 1.8;
const G = 9.8;
const ROLL = 2.6; // perlambatan bola menggelinding di rumput (m/s²)
/** v31b gesekan rumput lebih besar (bola tidak terlalu licin) */
const rollDec = () => (TUNE.drag > 0 ? 3.2 : ROLL);
/**
 * v34 rumput menahan bola yang bergulir cepat lebih kuat (perlambatan = rollDec + grass x kecepatan): bola liar,
 * pantulan, dan sentuhan yang terlalu jauh cepat mati, umpan tetap sampai di kaki penerima dengan kecepatan yang
 * direncanakan (kecepatan awal dihitung dari rumus di bawah). grass 0 = perlambatan tetap (v32).
 */
const grassK = () => TUNE.grass;
/** jarak tempuh bola menggelinding dari kecepatan v0 sampai v */
const rollDist = (v0: number, v: number): number => {
  const a = rollDec();
  const c = grassK();
  if (c <= 0) return (v0 * v0 - v * v) / (2 * a);
  return (v0 - v) / c - (a / (c * c)) * Math.log((a + c * v0) / (a + c * v));
};
/** kecepatan awal supaya bola sampai sejauh len dengan kecepatan vEnd (maks 24 m/s) */
export const rollV0 = (vEnd: number, len: number): number => {
  const a = rollDec();
  const c = grassK();
  let v0 = Math.sqrt(vEnd * vEnd + 2 * a * len);
  if (c > 0)
    for (let i = 0; i < 4 && v0 < 40; i++) v0 = Math.max(vEnd, v0 - (rollDist(v0, vEnd) - len) / (v0 / (a + c * v0)));
  return Math.min(24, v0);
};
/** waktu bola menggelinding dari v0 sampai kecepatannya tinggal v */
const rollTimeTo = (v0: number, v: number): number => {
  const a = rollDec();
  const c = grassK();
  if (c <= 0) return (v0 - v) / a;
  return Math.log((v0 + a / c) / (Math.max(0, v) + a / c)) / c;
};
/** waktu bola menempuh jarak s dari kecepatan v0 (kalau tidak sampai: waktu sampai berhenti) */
const rollTime = (v0: number, s: number): number => {
  const a = rollDec();
  const c = grassK();
  if (c <= 0) return (v0 - Math.sqrt(Math.max(0, v0 * v0 - 2 * a * s))) / a;
  const stop = rollTimeTo(v0, 0);
  const k = v0 + a / c;
  // jarak tempuh x(t) = k(1 - e^-ct)/c - (a/c)t (cekung): Newton dari kiri selalu mendekat tanpa melewati akar
  let t = Math.min(stop, s / Math.max(v0, 0.1));
  for (let i = 0; i < 4; i++) {
    const e = Math.exp(-c * t);
    const v = k * e - a / c;
    if (v <= 0.05) return stop;
    const x = (k * (1 - e)) / c - (a / c) * t;
    t += (s - x) / v;
    if (t >= stop) return stop;
  }
  return t;
};
/** v31b hambatan udara bola di udara (per meter): umpan jauh melambat di udara, tidak melesat terus */
const DRAG = 0.006;
export const airDrag = () => DRAG * TUNE.drag;
/**
 * v31b lama bola lambung di udara untuk jarak len: umpan jauh (lebih dari 20 m) lebih lama di udara = lebih melengkung,
 * tidak terlalu deras. Umpan silang ke kotak (`flat`) tetap dikirim cepat dan rendah seperti sebelumnya
 */
const flyTime = (len: number, lob = 0, flat = false) =>
  TUNE.drag > 0 && !flat ? clamp(0.8 + len * 0.032 + Math.max(0, len - 20) * 0.012 + lob, 0.7, 3.0) : clamp(0.8 + len * 0.032 + lob, 0.7, 2.6);
/** kecepatan datar awal supaya bola lambung sampai di jarak len dalam waktu T (dengan hambatan udara) */
const airSpeed = (len: number, T: number) => {
  const c = airDrag();
  return c > 0 ? (Math.exp(c * len) - 1) / (c * T) : len / T;
};
const BOX_X = 16.5;
const BOX_Y = 20.16;
/** v17 arah mencari kantong ruang (meter, bingkai tim) */
const POCKETS: [number, number][] = [[0, -5], [0, 5], [-4, 0], [-4, -4], [-4, 4], [4, 0]];
/** v17 kontrol ruang: lapangan dibagi petak 5 x 4,9 m */
const PC_NX = 21;
const PC_NY = 14;
const PC_N = PC_NX * PC_NY;
const PC_CW = PITCH_W / PC_NX;
const PC_CH = PITCH_H / PC_NY;
/** jangkauan pemain di peta kontrol ruang (m) */
const PC_R = 30;

/**
 * v33 kebijakan keputusan hasil reinforcement learning (Evolution Strategies, scripts/rl.ts): bobot tambahan di atas
 * nilai-nilai pilihan pemain yang memegang bola (tembak / oper / terobosan / umpan silang / bawa bola / take-on / buang).
 * Dilatih lewat ribuan laga AI vs AI (skuad identik, kebijakan +/- gangguan acak saling berhadapan, hadiah = selisih gol
 * & peluang gol nyata). Semua 0 = perilaku v32. Pemain memakainya sebesar kecerdasannya (Decisions, Vision,
 * Anticipation, kecerdasan tim), jadi atribut tetap menentukan: pemain bodoh tetap memakai naluri lama.
 */
export const POLICY_KEYS = [
  'sh', 'shV', 'shFar', 'pa', 'paProg', 'paOpen', 'paRisk', 'paXg', 'paAir', 'paBack', 'paKeep', 'paRun', 'paFin',
  'cr', 'th', 'thRisk', 'ca', 'caSpace', 'caPress', 'caFin', 'to', 'cl', 'hold',
  // v34 bertahan: berani menjegal (dasar, ada rekan yang menutup di belakang, dari belakang lawan), jarak penekan,
  // tinggi mulai menekan, penekan kedua, jangkauan rekan yang membantu menekan
  'dTk', 'dTkCov', 'dTkBeh', 'dGap', 'dHigh', 'd2', 'dHelp',
  // v34 tanpa bola saat menyerang: seberapa sering lari ke belakang garis, seberapa sering striker turun menjemput bola
  'oRun', 'oChk',
  // v35 situasi: tembak / oper saat ditekan, membawa bola di sepertiga sendiri, menjegal di kotak sendiri,
  // oper aman menurut skor (unggul = simpan bola, tertinggal = lebih langsung)
  'shPress', 'paPress', 'caOwn', 'dTkBox', 'paGs',
  // v36 menawarkan diri saat tim menguasai bola: jarak dukungan di depan / di belakang pembawa bola, lebar ke samping,
  // seberapa kuat pemain menuju titik dukungan itu
  'sFwd', 'sBack', 'sWide', 'sW',
  // v37 posisi bertahan tanpa bola: jarak gelandang ke lini belakang (rapat), geser ke sisi bola, menutup jalur umpan
  // (cover shadow), bek mengikuti lawan ke samping
  'dComp', 'dShift', 'dScreen', 'dMarkY',
] as const;
export type PolicyKey = (typeof POLICY_KEYS)[number];
export type Policy = Record<PolicyKey, number>;
/** skala wajar tiap bobot (dipakai pelatih RL sebagai besar gangguan) */
export const POLICY_SCALE: Policy = {
  sh: 0.05, shV: 0.1, shFar: 0.05, pa: 0.05, paProg: 0.1, paOpen: 0.006, paRisk: 0.1, paXg: 0.1, paAir: 0.05, paBack: 0.05,
  paKeep: 0.05, paRun: 0.05, paFin: 0.05, cr: 0.05, th: 0.05, thRisk: 0.1, ca: 0.05, caSpace: 0.005, caPress: 0.05,
  caFin: 0.05, to: 0.05, cl: 0.05, hold: 0.1, dTk: 0.1, dTkCov: 0.1, dTkBeh: 0.1, dGap: 0.4, dHigh: 3, d2: 0.3, dHelp: 0.15,
  oRun: 0.15, oChk: 0.2, shPress: 0.05, paPress: 0.05, caOwn: 0.05, dTkBox: 0.1, paGs: 0.05, sFwd: 1.5, sBack: 1.5,
  sWide: 1.5, sW: 0.15, dComp: 1.5, dShift: 0.1, dScreen: 0.2, dMarkY: 0.2,
};
export const zeroPolicy = (): Policy => Object.fromEntries(POLICY_KEYS.map((k) => [k, 0])) as Policy;
/** v34 kebijakan per kelompok posisi: belakang (kiper & bek), tengah, depan (winger & striker) */
export const POLICY_GROUPS = ['back', 'mid', 'front'] as const;
export type PolicyGroup = (typeof POLICY_GROUPS)[number];
export type PolicySet = Record<PolicyGroup, Policy>;
export const policyGroup = (slot: Slot): PolicyGroup => (slot === 'GK' || isDef(slot) ? 'back' : isWing(slot) || isST(slot) ? 'front' : 'mid');
/** satu kebijakan yang sama untuk semua kelompok posisi */
export const policySet = (p: Policy): PolicySet => ({ back: p, mid: p, front: p });
/** v33 bobot hasil latihan RL (scripts/rl.ts): salin isi file hasil latihan ke sini */
/**
 * v33 hasil latihan (satu kebijakan untuk semua posisi): putaran 1 180 iterasi x 80 laga cermin, diperkecil separuh,
 * lalu 80 iterasi lagi dengan penalti gaya main (STYLE=2: jumlah umpan dijaga dekat gaya asli). Vs AI v32: +0,14 gol/laga.
 */
export const RL_V33: Policy = {
  sh: -0.09675, shV: -0.1505, shFar: -0.03876, pa: -0.12332, paProg: -0.16268, paOpen: -0.00733, paRisk: 0.13012,
  paXg: 0.06853, paAir: -0.17487, paBack: -0.01767, paKeep: 0.0441, paRun: -0.07288, paFin: -0.01204, cr: -0.00336,
  th: -0.00185, thRisk: -0.05944, ca: 0.13605, caSpace: 0.00301, caPress: 0.04135, caFin: 0.10747, to: 0.12126,
  cl: 0.01998, hold: -0.00437,
  dTk: 0, dTkCov: 0, dTkBeh: 0, dGap: 0, dHigh: 0, d2: 0, dHelp: 0, oRun: 0, oChk: 0,
  shPress: 0, paPress: 0, caOwn: 0, dTkBox: 0, paGs: 0, sFwd: 0, sBack: 0, sWide: 0, sW: 0,
  dComp: 0, dShift: 0, dScreen: 0, dMarkY: 0,
};
/**
 * v34 latihan bersama serangan + pertahanan + gerak tanpa bola (32 bobot), aturan baru (rumput, tendangan bebas
 * offside), dari RL_V33: 48 + 150 iterasi x 80 laga cermin dengan penalti gaya main (STYLE=2). Vs RL_V33: +0,12 gol/laga.
 */
export const RL_V34: Policy = {
  sh: -0.18491, shV: -0.22589, shFar: -0.03358, pa: -0.19834, paProg: -0.8, paOpen: -0.00755, paRisk: 0.11062,
  paXg: 0.195, paAir: -0.28877, paBack: 0.07602, paKeep: 0.21205, paRun: -0.22969, paFin: 0.08302, cr: -0.10111,
  th: -0.03997, thRisk: -0.23351, ca: 0.1442, caSpace: -0.01157, caPress: -0.0121, caFin: 0.11747, to: 0.23738,
  cl: -0.04656, hold: 0.09729, dTk: 0.04595, dTkCov: 0.26185, dTkBeh: -0.21074, dGap: 1.47923, dHigh: -0.20567,
  d2: 0.25234, dHelp: 0.00153, oRun: -0.22158, oChk: -0.31284,
  shPress: 0, paPress: 0, caOwn: 0, dTkBox: 0, paGs: 0, sFwd: 0, sBack: 0, sWide: 0, sW: 0,
  dComp: 0, dShift: 0, dScreen: 0, dMarkY: 0,
};
/**
 * v35 + 5 bobot per situasi (ditekan, sepertiga sendiri, kotak sendiri, skor), 140 iterasi x 80 laga cermin dari
 * RL_V34 (STYLE=2). Vs RL_V34: +0,077 gol/laga (SE 0,031, 2000 laga).
 */
export const RL_V35: Policy = {
  sh: -0.23474, shV: -0.18448, shFar: -0.02529, pa: -0.16131, paProg: -0.8, paOpen: -0.01193, paRisk: 0.11127,
  paXg: 0.17941, paAir: -0.31497, paBack: 0.10507, paKeep: 0.21728, paRun: -0.24403, paFin: 0.09543, cr: -0.12214,
  th: -0.00687, thRisk: -0.30006, ca: 0.1292, caSpace: -0.00988, caPress: -0.02731, caFin: 0.16102, to: 0.20953,
  cl: 0.01913, hold: 0.13188, dTk: 0.09405, dTkCov: 0.15155, dTkBeh: -0.16942, dGap: 1.70862, dHigh: 2.99917,
  d2: 0.53571, dHelp: 0.07128, oRun: -0.40802, oChk: -0.22503, shPress: -0.03904, paPress: 0.03532, caOwn: -0.02809,
  dTkBox: 0.01984, paGs: -0.02138, sFwd: 0, sBack: 0, sWide: 0, sW: 0, dComp: 0, dShift: 0, dScreen: 0, dMarkY: 0,
};
/**
 * v36 bobot bertahan & lari tanpa bola dipisah per kelompok posisi (SPLIT=1, bobot dengan bola tetap RL_V35):
 * 120 iterasi x 80 laga cermin. Vs RL_V35: +0,066 gol/laga (SE 0,030, 2000 laga). Bek lebih berani menjegal dan
 * menunggu lebih dalam sebelum menekan, gelandang lebih sering jadi penekan kedua dan lebih jarang lari ke depan.
 */
export const RL_V36: PolicySet = {
  back: { ...RL_V35, dTk: 0.19, dTkCov: 0.15336, dTkBeh: -0.13104, dGap: 1.36947, dHigh: 5.65032, d2: 0.43772,
    dHelp: 0.20034, oRun: -0.20973, oChk: -0.13294, dTkBox: -0.02127 },
  mid: { ...RL_V35, dTk: 0.04768, dTkCov: 0.18444, dTkBeh: -0.22142, dGap: 1.62518, dHigh: 0.40579, d2: 0.7924,
    dHelp: 0.27861, oRun: -0.48616, oChk: -0.49046, dTkBox: -0.02244 },
  front: { ...RL_V35, dTk: 0.05237, dTkCov: 0.14354, dTkBeh: -0.13314, dGap: 1.72888, dHigh: 2.95994, d2: 0.80918,
    dHelp: 0.05809, oRun: -0.32576, oChk: -0.39148, dTkBox: 0.1135 },
};
/**
 * v37 latihan melawan kumpulan lawan tetap (POOL: tanpa RL, v34, v35, v36) supaya tidak berputar-putar dalam self-play:
 * bobot dengan bola bersama untuk semua posisi, bobot bertahan per posisi, + 4 bobot posisi bertahan tanpa bola.
 * 80 iterasi x 24 pasangan. Vs RL_V36: +0,082 gol/laga (SE 0,025, 3000 laga); vs tanpa RL: +0,21 gol/laga.
 */
const RL_V37_BALL: Policy = {
  ...zeroPolicy(), sh: -0.21503, shV: -0.20204, shFar: -0.00974, pa: -0.16058,
  paProg: -0.8, paOpen: -0.02291, paRisk: 0.16266, paXg: 0.17647, paAir: -0.32101, paBack: 0.06151, paKeep: 0.21943,
  paRun: -0.29383, paFin: 0.0997, cr: -0.14795, th: -0.00283, thRisk: -0.33004, ca: 0.13117, caSpace: -0.01384,
  caPress: -0.00047, caFin: 0.21034, to: 0.22219, cl: -0.00182, hold: 0.11174, shPress: -0.06168, paPress: -0.01481,
  caOwn: 0.03294, paGs: -0.04028,
};
export const RL_V37: PolicySet = {
  back: { ...RL_V37_BALL, dTk: 0.09962, dTkCov: 0.11116, dTkBeh: -0.0632, dGap: 1.00409, dHigh: 7.36259, d2: 0.75175,
    dHelp: 0.12046, oRun: -0.11314, oChk: -0.13873, dTkBox: -0.07042, dComp: -1.63523, dShift: 0.03382,
    dScreen: 0.24636, dMarkY: -0.13604 },
  mid: { ...RL_V37_BALL, dTk: 0.03148, dTkCov: 0.32823, dTkBeh: -0.04515, dGap: 1.89815, dHigh: 0.20525, d2: 0.75774,
    dHelp: 0.36684, oRun: -0.48361, oChk: -0.75616, dTkBox: 0.04174, dComp: -0.61737, dShift: 0.05662,
    dScreen: -0.0978, dMarkY: 0.07578 },
  front: { ...RL_V37_BALL, dTk: 0.03921, dTkCov: 0.12523, dTkBeh: -0.13024, dGap: 1.96318, dHigh: 3.43383,
    d2: 0.69565, dHelp: -0.09963, oRun: -0.26191, oChk: -0.34932, dTkBox: 0.07797, dComp: -0.96085, dShift: -0.12323,
    dScreen: 0.24002, dMarkY: 0.03038 },
};
export const RL_POLICY: PolicySet = RL_V37;

/** Angka penyetel hasil laga (dikalibrasi lewat scripts/engine.ts) */
export const TUNE = {
  shotK: 6.2, progW: 45, xgPassW: 4, foul: 0.1, lineGap: 15, runRate: 0.0025, runPass: 0.18,
  hold: 0.5, risk: 1.0, openShot: 0.35, cross: 0.3, tackle: 0.05, speed: 1.15, onT: 0.38,
  /** tembakan dari luar kotak lebih sulit masuk */
  longK: 1.05,
  /** sundulan lebih sulit masuk */
  headK: 0.36,
  /** tambahan peluang gol per meter kiper keluar dari posisi idealnya */
  gkOff: 0.12,
  /** seberapa jauh wing back naik saat menyerang, dan posisi dasar gelandang sayap saat menyerang */
  wbUp: 30,
  wideUp: 58,
  channel: 1,
  /** v21: penyerang menahan garis pertahanan lawan saat menguasai bola (0 = perilaku lama) */
  pin: 1,
  /** v21 peluang per langkah penyerang turun menjemput bola, dikali nilai turun peran + kebiasaan */
  checkRate: 0.0012,
  /** v21: bentuk tim saat tendangan gawang (0 = perilaku lama) */
  gkShape: 1,
  /** v22: pemain berdiri mantap di posisinya, baru bergerak lagi kalau posisinya bergeser cukup jauh (0 = perilaku lama) */
  steady: 1,
  walk: 1,
  /** v22 dribel dengan sentuhan: bola didorong sedikit ke depan lalu dikejar (0 = bola menempel di kaki) */
  touch: 1,
  /** v23 jangkauan pandang (Vision): hanya rekan yang terlihat bisa dioper (0 = melihat semua) */
  fov: 1,
  /** v23 scanning per detik = (0,15 + Teamwork x 0,045) x scan; ingatan hasil scanning (detik) */
  scan: 1, scanMem: 1.5,
  /** v23 Teamwork: tambahan nilai mengoper, dan nilai egois (dribel / tembak) untuk Teamwork rendah, per poin dari 10 */
  teamPass: 0.008, selfish: 0.008, teamEye: 0.03, selfAsym: 1, teamRun: 0.02,
  /**
   * v26 Teamwork yang masuk akal: Teamwork tinggi memberi bola ke rekan yang posisinya lebih baik (bukan asal mengoper),
   * Teamwork rendah memaksakan aksi sendiri yang jelek (tembakan dari posisi buruk, menerobos tekanan) (0 = aturan v23)
   */
  teamSmart: 1,
  /**
   * v27 lini belakang sebagai satu unit (cover & balance): hanya satu bek tengah boleh keluar dari garis, rekannya menutup
   * celah, ikut turun kalau ia mengejar pelari, jarak antar bek rapat (bek sisi jauh merapat ke tengah) (0 = mati).
   * unitGap = jarak maksimal antar bek tengah (m) untuk lini yang terorganisasi; unitTol = toleransi keluar garis (m)
   */
  unit: 1,
  unitGap: 13,
  unitTol: 2,
  /** v27 bek tengah hanya keluar menekan dekat garisnya, gelandang didahulukan (0 = aturan lama) */
  unitPress: 1,
  /** v27 menahan (delay) saat diserang balik dengan jumlah pemain kalah: penekan pertama tidak menerjang, menunggu rekan kembali */
  delay: 1,
  /** v27 pembela di antara penembak dan gawang menutup sudut tembakan (Positioning, Bravery) (0 = mati) */
  cone: 1,
  /**
   * v28 arah badan yang halus: memutar badan dengan kecepatan terbatas (Agility) dan melambat saat mendekati arah tujuan,
   * pembawa bola fokus ke bola, mata mengikuti arah tendangan, menerima bola tanpa badan melompat (0 = aturan lama)
   */
  look: 1,
  /** v28 berbalik dulu sebelum mengoper / menembak ke belakang badan kalau tidak ditempel lawan (0 = mati) */
  turnFirst: 1,
  /** v28 hitbox badan (tinggi & Strength): pemain tidak saling tembus (0 = mati) */
  hitbox: 1,
  /** v28 jarak pribadi antar rekan setim saat bola hidup (m): tidak berdiri menempel */
  mateSpace: 1.4,
  /** v29 bek tidak ikut mundur bersama penyerang yang berdiri offside: garis tetap, penyerang tertinggal offside (0 = mati) */
  holdLine: 1,
  /** v29 pembawa bola yang sedang menggiring tidak scanning; penerima umpan melihat bola saat bola sudah dekat (0 = mati) */
  focus: 1,
  /** v29 peluang kartu merah langsung per pelanggaran (rata-rata; agresi, Dirtiness, temperamen menggeser) */
  red: 0.014,
  /** v30 bola lepas dari kontrol (sentuhan pertama / giringan terlalu jauh) jadi bola liar, tidak kembali ajaib (0 = mati) */
  loose: 1,
  /** v30 tugas per posisi: winger turun bertahan, gelandang jadi bek tambahan, striker menekan, full back overlap (0 = mati) */
  roles: 1,
  /** v30 winger lebih sering menggiring di sisi lapangan */
  flankDrib: 0.12,
  /** v31 kontrol rapat: Dribbling/Technique/First Touch membuat sentuhan pendek (apalagi saat ditempel lawan),
   *  pembawa bola terus mengejar bolanya, dan bola yang lepas dari kaki direbut lewat duel, bukan otomatis (0 = mati) */
  close: 1,
  /** v31 rekan yang bebas (tidak menjaga siapa-siapa) ikut mengepung pembawa bola yang sudah ditekan (0 = mati) */
  help: 1,
  /** v31 umpan: lebih banyak umpan datar (bola lambung hanya untuk umpan jauh / jalur tertutup), gelandang lebih
   *  sering dicari, bola cepat lebih sulit dipotong (waktu reaksi), bola yang lewat tidak selalu memantul (0 = mati) */
  ground: 1,
  midPass: 0.08,
  /** v31b fisik bola: hambatan udara, gesekan rumput lebih besar, umpan lambung lebih melengkung (0 = mati) */
  drag: 1,
  /**
   * v31b bola menempel saat dribel: sentuhan pertama mengontrol bola ke kaki, bola dihentikan dulu sebelum berbalik,
   * pembawa bola tidak melambat saat bolanya masih bergulir, dan tidak scanning saat menggiring / mengejar bola (0 = mati)
   */
  stick: 1,
  /** v23 kekuatan Creativity (peran bebas): killer ball dan tembakan tidak biasa */
  creK: 1,
  /** pergantian taktis pelatih AI per tim, dan batas tenaga pemain yang dianggap kelelahan */
  aiSubs: 3,
  subTired: 0.72,
  /** kelelahan jangka panjang per detik permainan (pemain stamina 10) */
  tire: 0.0011,
  /** pengali peluang bola keluar garis gawang lewat sentuhan bek/kiper (sepak pojok) */
  cornerK: 2.2,
  /** pengali peluang umpan silang terblok bek yang menempel (sumber sepak pojok terbesar) */
  crossBlock: 1,
  /** peluang gol dalam fase bola mati (setelah sepak pojok / umpan bola mati): pertahanan sudah tersusun */
  spK: 0.45,
  /** striker kiri dari duet penyerang turun menjemput bola */
  drop: 0,
  /** peluang cedera per benturan (tekel, dilanggar) untuk pemain dengan risiko rata-rata */
  injury: 0.006,
  /** nilai dasar mencoba melewati lawan dengan dribel */
  takeOn: -0.1,
  /** nilai umpan aman yang menjaga penguasaan bola */
  keep: 0.4,
  /** tembakan bebas tanpa penjaga hanya diutamakan dari posisi bagus (xG minimal) */
  openXg: 0.06,
  /** bobot peluang (xG) di ujung bawaan bola; risiko direbut mengurangi nilainya */
  carryXg: 0.4, carryRisk: 0.6, carryBase: 0.32, carrySpace: 0.02,
  /** umpan balik langsung ke pengumpan (tanpa lari) kurang disukai: bukan tiki-taka terus */
  giveGo: 0.12,
  /** seberapa banyak kiper yang menutup sudut mengurangi peluang gol */
  gkCover: 0.35,
  /** peluang gol jenuh: tembakan dari dekat tidak pernah pasti masuk (batas atas pMax) */
  pMax: 0.73,
  /** seberapa besar atribut penyelesaian (Finishing / Long Shots / Heading / Free Kick) mengubah peluang gol, per poin dari 10 */
  finK: 0.05,
  /** bobot peluang gol saat memilih menembak / membawa bola mendekat */
  shootV: 4.5,
  /** bobot hukuman umpan ke belakang (di luar sepertiga akhir) */
  back: 0.25,
  /** jarak garis bek di belakang bola saat timnya menguasai bola */
  backLine: 27,
  /** v24 jarak terjauh lini belakang ke lini tengah saat bertahan (0 = mati) */
  squeeze: 13,
  /** v24 garis tidak ikut mundur mengikuti penyerang yang diam di belakangnya saat bola jauh (0 = mati) */
  stepUp: 1,
  /** v24 empat bek lebih rapat (0 = lebar lama) */
  back4: 1,
  /** v24 struktur serangan melawan blok yang sudah siap: lebar, half-space, sirkulasi (0 = mati) */
  shape: 1,
  /** v24 dua rekan terdekat menawarkan sudut umpan (segitiga) di sekitar pembawa bola (0 = mati) */
  support: 1,
  /** v24 bobot jalur umpan terbuka saat mencari kantong ruang (0 = mati) */
  laneW: 0.12,
  /** v24 lari ke belakang garis berkurang saat menjaga struktur melawan blok (0 = mati) */
  runHold: 0.7,
  /** v24 gelandang & penyerang menutup jalur umpan saat bertahan (0 = mati) */
  screenK: 0.5,
  /** v25 berbelok dengan bola: bola ditarik ke arah baru, kecepatan berkurang (0 = lama) */
  turnBall: 1,
  /** v25 rentang rata-rata atribut kecerdasan bermain (tim liga lemah ~8, liga top ~15) */
  iqLo: 8,
  iqHi: 15,
  /** v25 tim kurang cerdas lebih sering mendribel / take-on, tim cerdas lebih sering mengoper (0 = mati) */
  indiv: 0.3,
  /**
   * v26 duel dari selisih kemampuan (kurva logistik): sama kuat = peluang dasar, makin jauh selisihnya makin berat
   * sebelah, tapi tidak pernah pasti (keberuntungan). Lebar kurva dalam poin atribut (0 = rumus lama).
   */
  duel: 4,
  /** v26 keputusan memburuk saat ditekan (Composure rendah) & lelah (0 = mati) */
  panic: 1,
  /** v26 hilang konsentrasi sesaat saat bertahan (ball-watching), per poin Concentration di bawah 15 (0 = mati) */
  lapse: 1,
  /** v26 kesalahan posisi condong ke arah bola (ball-watching) untuk Positioning / Off the Ball rendah (0 = mati) */
  drift: 1,
  /** v26 arah badan & kelelahan memengaruhi akurasi umpan dan tembakan (0 = mati) */
  body: 1,
  /** v26 pantulan bola mengikuti arah benturan, bukan arah acak (0 = mati) */
  bounce: 1,
  /**
   * v26 kebijakan hasil latihan (ribuan laga uji AI vs AI dengan skuad identik): bobot kemajuan bola, oper aman, dan
   * membawa bola yang paling sering menang. Pemain memakainya sebesar kecerdasannya (Decisions, Vision, Anticipation,
   * kecerdasan tim); pemain yang kurang cerdas tetap memakai bobot lama. train 0 = mati.
   */
  train: 1,
  progWS: 27,
  keepS: 0.2,
  carryS: 0.4,
  /** v34 perlambatan tambahan bola menggelinding per m/s kecepatannya (rumput menahan bola cepat) (0 = mati) */
  grass: 0.2,
  /** v34 tendangan bebas offside diambil bek, tim naik sekian meter di depan titik tendangan (unggul: sejajar) (0 = mati) */
  offFk: 10,
  /** v33 kekuatan kebijakan hasil reinforcement learning (RL_POLICY) (0 = mati, perilaku v32) */
  rl: 1,
  /**
   * v38 permainan mengalir (0 = perilaku v37):
   * flow      = tim bergerak selagi bola masih berjalan ke penerima (Anticipation: seberapa jauh ia membaca umpannya)
   * quick     = penerima sudah tahu langkah berikutnya sebelum bola sampai: umpan satu / dua sentuhan
   * openTouch = sentuhan pertama mengarahkan bola ke ruang kosong, tidak berhenti di tempat
   * passMove  = setelah mengoper, pengumpan bergerak ke ruang di depannya (umpan satu-dua)
   * urge      = lari kembali ke posisi sesuai kebutuhan (lari kecil / lari cepat), tidak selalu sprint penuh
   * closing   = penekan menutup penerima selagi bola berjalan
   * tri       = rekan ketiga yang ikut membentuk segitiga / belah ketupat di sekitar pembawa bola
   * combo     = tim cerdas memilih kombinasi pendek ke kaki rekan terdekat daripada umpan jauh yang sama nilainya
   */
  flow: 1,
  /** v38 waktu (detik) blok tim menyusul bola: menyerang naik / turun, bertahan mundur / naik, geser ke samping */
  gUp: 0.7, gDown: 2.4, gDrop: 0.5, gStep: 1.5, gSide: 0.7,
  quick: 1,
  openTouch: 1,
  passMove: 1,
  urge: 1,
  closing: 1,
  tri: 1,
  combo: 2,
  /**
   * v38 bobot atribut (0 = v37). Hasil uji satu atribut 15 vs 8 di v37: Agility, Acceleration, dan Technique terlalu
   * menentukan, sedangkan Decisions, First Touch, Composure, Positioning, Off the Ball, dan Long Shots hampir tidak
   * berpengaruh (bahkan merugikan). Rumusnya diseimbangkan lagi.
   */
  wt: 1,
  /** v26 AI: pemicu pressing (lawan membelakangi, kontrol buruk, terjepit di garis samping) & menggiring ke sayap (0 = mati) */
  trig: 1,
  /** keunggulan kandang (poin atribut mental & teknik) */
  home: 1.1,
  /** performa harian: simpangan tim & pemain (poin atribut; simpangan pemain dikali faktor Consistency) */
  formTeam: 0.3, formPlayer: 0.5,
  /** peluang kartu kuning per pelanggaran (v29: rata-rata 0,073; dulu 0,36 sebelum pengali situasi) */
  card: 0.073,
  /** mentalitas: selisih kualitas tim (poin atribut) -> -1..1, dan kekuatan efeknya */
  rel: 0.4,
  mental: 1,
  /** pengaruh mentalitas pada tiap kecenderungan (per satuan -1..1) */
  mRisk: 0.45, mHold: 0.4, mProg: 0.12, mLong: 0.06, mLine: 2.5, mPress: 0.15, mKeep: 0.5,
  /** sifat bawaan: peluang memakai kaki lemah, dan poin duel udara per cm tinggi di atas 180 */
  weakUse: 0.35,
  height: 0.12,
  /** kekuatan efek skor (unggul bertahan, tertinggal menyerang) di akhir laga */
  gameState: 1,
  /**
   * v14 tekanan laga: poin atribut per (tingkat tekanan × selisih Pressure/Important Matches dari rata-rata),
   * untuk pemain gugup (di bawah rata-rata) dan pemain bermental baja (di atas rata-rata)
   */
  nerve: 0.45, calm: 0.2,
  /** frustrasi: pengali kenaikan, dan tambahan Aggression saat frustrasi penuh */
  frus: 1.5, frusAgg: 10,
  /** peluang diving per keputusan saat dijaga ketat di sekitar kotak penalti, per poin Sportsmanship di bawah 9 */
  dive: 0.03,
  /** peluang pelanggaran taktis (menjatuhkan lawan yang lolos) per poin Dirtiness di atas 10 */
  tactical: 0.04,
  /** v16 jebakan offside: garis maju sekian meter selama sekian detik */
  trapStep: 3.5, trapTime: 1.6,
  /** man marking: bek mengikuti lawan sampai sekian meter di depan garis; jarak tempel dasar */
  manDef: 10, manGap: 1.2,
  /**
   * v17 kontrol ruang: lebar adu cepat (detik), risiko jalur umpan berbasis waktu (detik), seberapa jauh garis
   * mundur menutup ruang dari penyerang cepat (pengali & batas meter), bek menutup ruang berbahaya, hukuman umpan
   * ke ruang yang kalah adu cepat
   */
  pcSigma: 0.4, laneT: 0.45, depthK: 1, depthMax: 8, coverK: 0.5, spaceLose: 0.5,
  /**
   * v18 kiper & bola mati: kehati-hatian bek di kotak sendiri (pengali pelanggaran), peluang tepisan keluar
   * lapangan (sepak pojok), seberapa jauh kiper mau keluar menyambut bola atas (Command of Area)
   */
  boxFoul: 0.5, parryOut: 0.45, claimK: 0.012,
  /** v19 pelatih mengubah taktik di tengah laga (0 = mati, untuk eksperimen) */
  coach: 1,
  /** v18 pergantian pemain menunggu bola mati paling lama sekian detik permainan */
  subWait: 12,
  /** v17 selisih kecepatan puncak (Pace) dan percepatan (Acceleration) antar-pemain (1 = v16); 0.6: Pace 5 = 8,3 m/s, Pace 20 = 10,2 m/s */
  paceK: 0.6, accK: 0.6,
};
/** atribut yang berubah selama laga menurut keadaan mental (tekanan, frustrasi, tekad, kelelahan) */
const MIND_KEYS = ['cmp', 'dec', 'fin', 'pas', 'tec', 'ft', 'lon', 'pen', 'fk', 'agg', 'wor', 'con'] as const;
type MindKey = (typeof MIND_KEYS)[number];
const mindOf = (a: EAttrs) => Object.fromEntries(MIND_KEYS.map((k) => [k, a[k]])) as Record<MindKey, number>;

/** Pengali keputusan menurut gaya main tim */
interface StyleK {
  /** bobot umpan maju */
  prog: number;
  /** hukuman umpan berisiko (lebih tinggi = lebih hati-hati) */
  risk: number;
  /** bonus umpan jauh */
  long: number;
  /** bonus umpan silang */
  cross: number;
  /** bonus dribel */
  drib: number;
  /** lama menahan bola sebelum memutuskan */
  hold: number;
  /** garis pertahanan: + = lebih dalam */
  line: number;
  /** intensitas menekan */
  press: number;
  /** keinginan menembak */
  shoot: number;
  /** nilai umpan aman untuk menjaga penguasaan bola */
  keep: number;
}
const NEUTRAL_K: StyleK = { prog: 1, risk: 1, long: 0, cross: 0, drib: 0, hold: 1, line: 0, press: 1, shoot: 1, keep: 1 };
export const STYLE_K: Record<PlayingStyle, StyleK> = {
  Possession: { prog: 0.8, risk: 1.4, long: -0.1, cross: -0.04, drib: -0.03, hold: 1.4, line: -2, press: 1.05, shoot: 0.85, keep: 1.15 },
  Gegenpress: { prog: 1.05, risk: 1, long: -0.02, cross: 0, drib: 0, hold: 1, line: 0, press: 1.4, shoot: 1, keep: 1 },
  Counter: { prog: 1.4, risk: 0.9, long: 0.08, cross: 0, drib: 0.05, hold: 0.8, line: 2, press: 0.9, shoot: 1.1, keep: 0.9 },
  Direct: { prog: 1.3, risk: 0.8, long: 0.16, cross: 0.06, drib: -0.02, hold: 0.75, line: 0, press: 1, shoot: 1.1, keep: 0.85 },
  'Wing Play': { prog: 1.05, risk: 1, long: 0, cross: 0.16, drib: 0.04, hold: 1, line: 0, press: 1, shoot: 0.95, keep: 1 },
  Defensive: { prog: 1, risk: 1.2, long: 0.05, cross: 0, drib: -0.02, hold: 1, line: 2, press: 0.9, shoot: 1.05, keep: 1 },
};
const ALL_STYLES = Object.keys(STYLE_K) as PlayingStyle[];
/** atribut yang naik turun menurut performa harian & keunggulan kandang (fisik tidak) */
const FORM_KEYS = ['pas', 'vis', 'tec', 'dri', 'ft', 'fin', 'lon', 'cro', 'hea', 'tck', 'mar', 'cmp', 'dec', 'pos', 'ant', 'otb', 'tea', 'con', 'fla'] as const;
const GK_KEYS = ['gk', 'ref', 'han', 'ono', 'aer', 'cmd'] as const;

/** Gaya main tetap untuk tim nasional (dari kode negara) */
export function nationStyle(countryId: string): PlayingStyle {
  return new Rng(`style:${countryId}`).pick(ALL_STYLES);
}

export type { Slot, FormationId } from './formation';
// posisi dasar bawaan tiap tempat (dipakai kalau formasi tim tidak diketahui)
const BASE = {} as Record<Slot, [number, number]>;
for (const f of FORMATION_IDS) for (const spot of FORMATIONS[f].spots) BASE[spot.slot] ??= spot.base;
/** bek murni (bek tengah dan bek sayap biasa); wing back dihitung penyerang saat timnya menyerang */
/** Pengali peluang dari atribut penyelesaian (10 = rata-rata = 1.0; 20 = 1.5; 5 = 0.75) */
const skillK = (s: number) => Math.max(0.5, 1 + (s - 10) * TUNE.finK);
/** v38 tembakan jauh: Long Shots lebih menentukan (20 = 1,8; 15 = 1,4; 5 = 0,6) */
const longSkillK = (s: number) => Math.max(0.4, 1 + (s - 10) * wmix(TUNE.finK, 0.08));
const isBack = (x: Slot) => isCB(x) || x === 'RB' || x === 'LB';
const isWB = (x: Slot) => x === 'RWB' || x === 'LWB';
/** pergantian pemain per tim per laga */
export const MAX_SUBS = 5;
const GROUP_OF: Record<Position, SlotGroup> = {
  GK: 'GK', DR: 'DEF', DC: 'DEF', DL: 'DEF', WBR: 'DEF', WBL: 'DEF',
  DM: 'MID', MC: 'MID', MR: 'ATT', ML: 'ATT', AMR: 'ATT', AMC: 'ATT', AML: 'ATT', ST: 'ATT',
};

/** Atribut yang dipakai mesin (1-20) */
export interface EAttrs {
  pace: number; acc: number; sta: number; agi: number; str: number; jmp: number;
  pas: number; vis: number; tec: number; dri: number; ft: number; fin: number; lon: number; cro: number; hea: number;
  tck: number; mar: number; fk: number; pen: number;
  cmp: number; dec: number; pos: number; ant: number; otb: number; wor: number; tea: number; con: number; agg: number;
  /** flair (gaya bermain berani & kreatif) dan bravery (berani duel, blok, sundul) */
  fla: number; bra: number;
  /** pengali risiko cedera (1 = rata-rata; dari Injury Proneness, untuk pemain kita juga gaya hidup) */
  inj: number;
  /** tinggi badan (cm): pemain jangkung unggul di duel udara */
  hgt: number;
  /** kaki lemah (1-20): tembakan & umpan dengan kaki lemah kurang akurat */
  wf: number;
  /** rata-rata atribut kiper (3 untuk pemain lapangan) */
  gk: number;
  ref: number; han: number; ono: number; aer: number; cmd: number; kic: number; rus: number;
  /**
   * v18 kiper: communication (mengatur lini belakang & bola mati), eccentricity (keluar sarang tak terduga),
   * punching (kecenderungan meninju bola atas), throwing (lemparan cepat & akurat)
   */
  com: number; ecc: number; pun: number; thr: number;
  /** natural fitness: pulih lebih cepat, tidak cepat lelah */
  nf: number;
  /**
   * Kepribadian & atribut tersembunyi (v14): pressure & important matches (tampil di laga besar),
   * consistency (naik turunnya performa harian), temperament (mudah frustrasi), determination (pantang menyerah),
   * leadership (kapten menenangkan rekan), dirtiness (pelanggaran sengaja), sportsmanship (tidak diving)
   */
  pre: number; imp: number; cons: number; tem: number; det: number; lea: number; dirt: number; spo: number;
  /** v23 Creativity (hidden): killer ball dan cara mencetak gol yang berisiko, hanya aktif dengan peran bebas */
  cre: number;
}

export interface EP {
  id: string;
  name: string;
  num: number;
  slot: Slot;
  user?: boolean;
  a: EAttrs;
  /** peran (id dari data/roles.ts) yang diminta pelatih: menentukan gaya main di lapangan */
  role?: string;
  /** tugas peran dari pelatih: bertahan / dukungan / menyerang */
  duty?: Duty;
  /** kebiasaan bermain pribadi (lihat traits.ts) */
  traits?: string[];
  /** pemahaman taktik pelatih 0..1 */
  fam?: number;
  /** peran tanpa bola dari pelatih (kosong = bawaan dari peran & tugas) */
  oop?: OopRole;
}

export interface ETeam {
  id: string;
  name: string;
  color: string;
  color2: string;
  xi: EP[];
  /** pemain kita masuk dari bangku di detik permainan ini, menggantikan slot ini */
  sub?: { at: number; player: EP; slot: Slot };
  /** pemain cadangan yang bisa masuk menggantikan pemain cedera */
  bench?: EP[];
  /** gaya main pelatih */
  style?: PlayingStyle;
  /** formasi pelatih (bawaan 4-3-3) */
  formation?: FormationId;
  /** instruksi taktik pelatih (kalau tidak ada: dari gaya main) */
  tactic?: TacticK;
  /** v0.57 urutan ban kapten (kapten, wakil); kalau tidak ada: Leadership tertinggi di lapangan */
  captain?: string[];
}

/** v20 adu penalti: urutan penendang, skor, dan tahap tendangan yang sedang berjalan */
export interface Shootout {
  order: [Body[], Body[]];
  next: [number, number];
  goals: [number, number];
  taken: [number, number];
  /** tim yang sedang menendang */
  turn: 0 | 1;
  phase: 'gather' | 'walk' | 'run' | 'fly';
  timer: number;
  taker: Body | null;
  out: 'goal' | 'save' | 'miss';
  saved: boolean;
}

/** v19 keadaan pelatih dalam laga */
interface Coach {
  /** watak -1 (sabar) .. 1 (cepat bereaksi & berani) */
  bold: number;
  /** mentalitas awal dari taktiknya */
  ment0: number;
  /** jumlah instruksi pembuka kebuntuan yang sudah dipakai, dan xG saat instruksi terakhir */
  unlock: number;
  xgAt: number;
  used: string[];
  pressed: boolean;
  parked: boolean;
  chase: boolean;
  protect: boolean;
}
const newCoach = (bold: number, ment0: number): Coach => ({ bold, ment0, unlock: 0, xgAt: 0, used: [], pressed: false, parked: false, chase: false, protect: false });

/** v19 peran yang cocok untuk tiap jenis tempat (pemain dipindah ke tempat lain memakai peran bawaan kalau perannya tidak cocok) */
const KIND_ROLES: Record<string, string[]> = {
  gk: ['gk', 'sk'],
  cb: ['cd', 'bpd', 'ncb', 'lib', 'wcb'],
  fb: ['fb', 'wb', 'ifb', 'nfb', 'cwb', 'iwb'],
  dm: ['dm', 'a', 'dlp', 'bwm', 'reg', 'hb', 'sv'],
  cm: ['cm', 'b2b', 'dlp', 'ap', 'bwm', 'mez', 'car', 'rpm'],
  wide: ['wm', 'w', 'wp', 'dw', 'if', 'iw', 'rmd', 'wtf'],
  am: ['am', 'ap', 'ss', 'eng', 't'],
  st: ['af', 'p', 'cf', 'f9', 'dlf', 'tf', 'pf'],
};
function defaultRole(slot: Slot): [string, Duty] {
  const k = slotKind(slot);
  if (k === 'gk') return ['gk', 'De'];
  if (k === 'cb') return ['cd', 'De'];
  if (k === 'fb') return [slot === 'RWB' || slot === 'LWB' ? 'wb' : 'fb', 'Su'];
  if (k === 'dm') return ['dm', 'De'];
  if (k === 'cm') return slot === 'CM' ? ['dm', 'De'] : ['cm', 'Su'];
  if (k === 'wide') return [isWideMid(slot) ? 'wm' : 'w', 'Su'];
  if (k === 'am') return ['am', 'Su'];
  return ['af', 'At'];
}
const roleFits = (role: string, slot: Slot) =>
  KIND_ROLES[slotKind(slot)].includes(role) || (slot === 'CM' && KIND_ROLES.dm.includes(role)) || (isHold(slot) && KIND_ROLES.cm.includes(role));

export interface EngineInput {
  seed: string;
  home: ETeam;
  away: ETeam;
  /** lapangan netral (turnamen): tanpa keunggulan kandang */
  neutral?: boolean;
  /**
   * Tingkat tekanan laga 0..1 (v14): laga liga biasa 0.35, final 1. Pemain dengan Pressure & Important
   * Matches tinggi tampil lebih tenang di laga besar, yang rendah gugup.
   */
  stakes?: number;
  /**
   * v20 laga gugur (piala): kalau imbang setelah 90 menit, perpanjangan waktu 2 x 15 menit, lalu adu
   * penalti. Untuk leg kedua, `agg` = gol leg sebelumnya [tim tuan rumah laga ini, tim tamu laga ini].
   */
  knockout?: boolean;
  agg?: [number, number];
}

/** Risiko cedera dari Injury Proneness (sama dengan rumus cedera mingguan) */
export const injuryRisk = (p: Player) => Math.max(0.15, 1 + (p.hidden['Injury Proneness'] - 10) / 10);

export function engineAttrs(p: Player): EAttrs {
  const t = p.technical;
  const m = p.mental;
  const ph = p.physical;
  const g = p.goalkeeping;
  const keeper = p.mainPosition === 'GK';
  return {
    pace: ph.Pace, acc: ph.Acceleration, sta: ph.Stamina, agi: ph.Agility, str: ph.Strength, jmp: ph['Jumping Reach'],
    pas: t.Passing, vis: m.Vision, tec: t.Technique, dri: t.Dribbling, ft: t['First Touch'], fin: t.Finishing,
    lon: t['Long Shots'], cro: t.Crossing, hea: t.Heading, tck: t.Tackling, mar: t.Marking,
    fk: t['Free Kick Taking'], pen: t['Penalty Taking'],
    cmp: m.Composure, dec: m.Decisions, pos: m.Positioning, ant: m.Anticipation, otb: m['Off the Ball'],
    wor: m['Work Rate'], tea: m.Teamwork, con: m.Concentration, agg: m.Aggression, fla: m.Flair, bra: m.Bravery,
    inj: injuryRisk(p),
    hgt: p.heightCm,
    wf: Math.min(p.leftFoot, p.rightFoot),
    gk: keeper ? (g.Handling + g.Reflexes + g['One on Ones'] + g['Command of Area']) / 4 : 3,
    ref: keeper ? g.Reflexes : 3, han: keeper ? g.Handling : 3, ono: keeper ? g['One on Ones'] : 3,
    aer: keeper ? g['Aerial Reach'] : 3, cmd: keeper ? g['Command of Area'] : 3, kic: keeper ? g.Kicking : 3,
    rus: keeper ? g['Rushing Out (Tendency)'] : 3,
    com: keeper ? g.Communication : 3, ecc: keeper ? g.Eccentricity : 3, pun: keeper ? g['Punching (Tendency)'] : 3,
    thr: keeper ? g.Throwing : 3,
    nf: ph['Natural Fitness'],
    pre: p.personality.Pressure, imp: p.hidden['Important Matches'], cons: p.hidden.Consistency,
    tem: p.personality.Temperament, det: m.Determination, lea: m.Leadership, dirt: p.hidden.Dirtiness,
    spo: p.personality.Sportsmanship, cre: p.hidden.Creativity ?? 10,
  };
}

/** Lengkapi atribut dari input versi lama (tayangan ulang save lama) */
function fullAttrs(a: Partial<EAttrs>): EAttrs {
  const gk = a.gk ?? 3;
  const d = (v: number | undefined, def = 10) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  return {
    pace: d(a.pace), acc: d(a.acc), sta: d(a.sta), agi: d(a.agi), str: d(a.str), jmp: d(a.jmp),
    pas: d(a.pas), vis: d(a.vis), tec: d(a.tec), dri: d(a.dri), ft: d(a.ft), fin: d(a.fin), lon: d(a.lon),
    cro: d(a.cro), hea: d(a.hea), tck: d(a.tck), mar: d(a.mar), fk: d(a.fk, d(a.lon)), pen: d(a.pen, d(a.fin)),
    cmp: d(a.cmp), dec: d(a.dec), pos: d(a.pos), ant: d(a.ant), otb: d(a.otb), wor: d(a.wor), tea: d(a.tea),
    con: d(a.con), agg: d(a.agg), fla: d(a.fla), bra: d(a.bra), inj: d(a.inj, 1), hgt: d(a.hgt, 180), wf: d(a.wf, 12), gk,
    ref: d(a.ref, gk), han: d(a.han, gk), ono: d(a.ono, gk), aer: d(a.aer, gk), cmd: d(a.cmd, gk), kic: d(a.kic, 10),
    rus: d(a.rus, 10), nf: d(a.nf, 10), com: d(a.com, gk), ecc: d(a.ecc, gk > 3 ? 8 : 3), pun: d(a.pun, gk > 3 ? 10 : 3),
    thr: d(a.thr, gk > 3 ? 10 : 3),
    pre: d(a.pre, 11), imp: d(a.imp), cons: d(a.cons), tem: d(a.tem, 11), det: d(a.det), lea: d(a.lea), dirt: d(a.dirt, 8),
    spo: d(a.spo, 11), cre: d(a.cre),
  };
}

/** Pemain bermain di luar posisinya: membaca permainan sedikit lebih lambat */
function outOfPosition(a: EAttrs, fam: number): EAttrs {
  if (fam >= 15) return a;
  const d = (15 - fam) * 0.2;
  for (const k of ['pos', 'dec', 'ant', 'otb'] as const) a[k] = Math.max(1, a[k] - d);
  return a;
}

/** Susun 11 pemain sesuai formasi pelatih. Pemain kita masuk kalau `userStarts`. */
export function pickXI(
  squad: Player[],
  user: Player | undefined,
  userStarts: boolean,
  formation: FormationId = '4-3-3',
  tactic?: Tactic,
  /** pemahaman taktik tiap pemain (bawaan: perkiraan untuk pemain AI) */
  famOf?: (p: Player) => number | undefined,
): { xi: EP[]; userSlot?: Slot; bench: EP[] } {
  if (tactic) formation = tactic.formation;
  const spots = FORMATIONS[formation].spots;
  const fam = (p: Player) => (tactic ? (famOf?.(p) ?? aiFamiliarity(p, tactic)) : undefined);
  // pemain wajib memainkan peran yang dipilih pelatih untuk tempat itu
  const roleAt = (p: Player, i: number) => (tactic ? tactic.slots[i] : { role: pickRole(p, spots[i].pos), duty: undefined });
  const others = squad.filter((p) => !p.isUser);
  const fixed = user && userStarts ? user : undefined;
  const chosen = assignXI(fixed ? [fixed, ...others] : others, formation, (p) => p.ca, fixed);
  const xi: EP[] = [];
  let userSlot: Slot | undefined;
  spots.forEach((spot, i) => {
    const p = chosen.get(i);
    if (!p) return;
    const isUser = p === fixed;
    if (isUser) userSlot = spot.slot;
    const rd = roleAt(p, i);
    xi.push({
      id: p.id, name: shortName(p), num: spot.num, slot: spot.slot, user: isUser || undefined,
      a: outOfPosition(engineAttrs(p), spotFamiliarity(p, spot)), role: rd.role, duty: rd.duty, traits: playTraits(p), fam: fam(p),
      ...('oop' in rd && rd.oop ? { oop: rd.oop } : {}),
    });
  });
  // bangku cadangan: 1 kiper, 2 bek, 2 gelandang, 2 penyerang (yang terbaik dari sisa skuad)
  const bench: EP[] = [];
  const rest = others.filter((q) => !xi.some((e) => e.id === q.id)).sort((a, b) => b.ca - a.ca);
  for (const [group, n] of [['GK', 1], ['DEF', 2], ['MID', 2], ['ATT', 2]] as const) {
    for (const p of rest.filter((q) => GROUP_OF[q.mainPosition] === group).slice(0, n)) {
      const si = bestSpot(p, formation);
      const rd = roleAt(p, si);
      bench.push({
        id: p.id, name: shortName(p), num: 12 + bench.length, slot: spots[si].slot, a: engineAttrs(p), role: rd.role, duty: rd.duty,
        traits: playTraits(p), fam: fam(p), ...('oop' in rd && rd.oop ? { oop: rd.oop } : {}),
      });
    }
  }
  return { xi, userSlot, bench };
}

/** Tempat untuk pemain kita saat masuk dari bangku (posisi terbaiknya di formasi) */
export function slotFor(p: Player, formation: FormationId = '4-3-3'): Slot {
  return FORMATIONS[formation].spots[bestSpot(p, formation)].slot;
}

/** Peran pemain di tempat terbaiknya pada formasi ini (peran dari taktik pelatih kalau ada) */
export function roleFor(p: Player, formation: FormationId = '4-3-3', tactic?: Tactic): { role: string; duty?: Duty; oop?: OopRole } {
  const f = tactic?.formation ?? formation;
  const i = bestSpot(p, f);
  return tactic ? tactic.slots[i] : { role: pickRole(p, FORMATIONS[f].spots[i].pos) };
}

/** Angka gaya main tim dari instruksi taktik pelatih */
function styleOfTactic(t: TacticK): StyleK {
  const d = t.directness;
  return {
    prog: 1 + 0.1 * d + (t.passIntoSpace ? 0.05 : 0) + 0.04 * t.mentality,
    risk: 1.1 - 0.12 * d - 0.04 * t.mentality - 0.04 * t.creative,
    long: 0.06 * d,
    cross: (t.focus === 'sayap' ? 0.08 : 0) + Math.max(0, t.width) * 0.03 + (t.crosses === 'tinggi' ? 0.03 : 0),
    drib: 0.04 * t.dribble + 0.02 * t.creative,
    hold: 1 - 0.15 * t.tempo + (d < 0 ? 0.1 : 0),
    line: -1.2 * t.line,
    press: 1 + 0.15 * t.press + 0.03 * t.engage,
    shoot: 1 + (t.shootOnSight ? 0.12 : 0) - (t.workIntoBox ? 0.1 : 0) + 0.03 * t.mentality,
    keep: 1 + (d < 0 ? -0.08 * d : 0) + (t.playOut ? 0.04 : 0) - 0.03 * t.tempo,
  };
}

export interface PStats {
  passes: number;
  passesOk: number;
  keyPasses: number;
  shots: number;
  onTarget: number;
  goals: number;
  assists: number;
  tackles: number;
  interceptions: number;
  dribbles: number;
  lost: number;
  saves: number;
  conceded: number;
  offsides: number;
  /** jenis gol: dari luar kotak (> 18 m), bola mati (penalti / tendangan bebas langsung), sundulan */
  longGoals: number;
  setGoals: number;
  headGoals: number;
  fouls: number;
  yellow: number;
  red: number;
  /** percobaan melewati lawan dengan dribel */
  takeOns: number;
  /** umpan terobosan ke ruang di belakang garis pertahanan */
  throughBalls: number;
  /** 1 kalau cedera di laga ini */
  injured: number;
  on: number; // detik permainan mulai main
  off?: number;
  /** menit jam pertandingan saat masuk / keluar (tanpa menit tambahan) */
  onMin?: number;
  offMin?: number;
  /** duel udara yang dimenangkan (saat lawan ikut melompat) */
  aerialWon?: number;
}

export type EventKind =
  | 'goal' | 'shot' | 'save' | 'miss' | 'block' | 'half' | 'full' | 'sub' | 'kickoff' | 'penalty' | 'corner' | 'added'
  | 'freekick' | 'offside' | 'yellow' | 'red' | 'injury' | 'tactic' | 'extra' | 'pens' | 'shootout';
export interface MatchEvent {
  t: number;
  min: number;
  kind: EventKind;
  side: 0 | 1;
  name?: string;
  assist?: string;
  /** gol bunuh diri (nama = pemain lawan yang terakhir menyentuh bola) */
  og?: boolean;
  /** kartu merah karena kartu kuning kedua */
  second?: boolean;
  /** kartu karena diving (pura-pura dilanggar) */
  dive?: boolean;
  /** kartu karena protes keras kepada wasit */
  dissent?: boolean;
  /** menit tambahan (injury time): 45+2 = min 45, plus 2. Untuk event 'added': jumlah menit tambahan */
  plus?: number;
  /** v19 keputusan pelatih (event 'tactic'): mentalitas, instruksi, atau formasi baru */
  note?: string;
  /** v20 tendangan adu penalti (event 'shootout'): masuk atau tidak, dan skor adu penalti setelahnya */
  scored?: boolean;
  pens?: [number, number];
}

export interface Body {
  p: EP;
  /** gaya main perannya */
  rk: RoleK;
  /** geser posisi mencari ruang (pemain dengan kebebasan bergerak), bingkai tim */
  rx: number;
  ry: number;
  side: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  on: boolean;
  st: PStats;
  cool: number; // jeda keputusan / tekel
  run: number; // sisa waktu lari menembus pertahanan
  think: number; // sisa waktu sampai pemain membaca ulang situasi (reaksi)
  ox: number; // kesalahan posisi pribadi (berubah pelan)
  oy: number;
  lean: number; // kecenderungan berdiri di garis offside
  sprint: boolean;
  energy: number;
  /** kelelahan jangka panjang (menit-menit di lapangan); tenaga tidak bisa pulih melebihi 1 - tire */
  tire: number;
  /** kualitas teknik & mental bawaan (tanpa performa harian), untuk mentalitas tim */
  qual: number;
  dive: number; // kiper: sisa waktu terjun
  hurt: number; // detik permainan saat cedera (-1 = sehat); pemain cedera terkapar sampai diganti
  /** pemain yang diganti sedang berjalan keluar lapangan (masih digambar, tidak ikut bermain) */
  leaving?: boolean;
  /** pemain pengganti berdiri di pinggir lapangan, menunggu pemain yang diganti keluar dulu */
  waiting?: boolean;
  /** pemain pengganti sedang berlari dari pinggir lapangan ke posisinya (bola mati menunggu) */
  entering?: boolean;
  /** frustrasi 0..1 (dilanggar, direbut, kebobolan, peluang gagal); Temperament rendah = cepat naik */
  frus: number;
  /** atribut mental & teknik setelah performa harian, sebelum efek tekanan, frustrasi, dan kelelahan */
  base: Record<MindKey, number>;
  /** tugas Otomatis: tugas yang sedang dimainkan (mengikuti mentalitas tim) */
  autoDuty?: Duty;
  /** v17 lari menembus pertahanan: celah yang dituju (y bingkai tim, -1 = belum dipilih) */
  runY: number;
  /** v21 turun menjemput bola (checking): >0 detik tersisa, <0 jeda sebelum boleh lagi */
  check: number;
  /** v21 tambahan turun dari kebiasaan bermain (Turun menjemput bola) */
  tdrop: number;
  /** v19 tempat asli pemain (posisi alaminya), dipakai pelatih saat menyusun ulang bentuk tim */
  home: Slot;
  /** v22 sudah sampai di posisinya dan berdiri mantap (tidak mengejar setiap geseran kecil) */
  settled: boolean;
  /** v22 geseran ke kantong ruang yang sedang dituju (dihaluskan) */
  pkx: number;
  pky: number;
  /** v23 arah hadap badan (radian, bingkai dunia): jangkauan pandang dihitung dari sini */
  face: number;
  /** v23 detik permainan saat terakhir scanning (menoleh melihat sekeliling) */
  scan: number;
  /** v26 lengah (ball-watching) sampai detik permainan ini */
  lapse: number;
  /** v28 arah yang sedang dituju badan (memutar badan sebelum menendang / mengikuti arah tendangan) dan sejak kapan */
  aim: number;
  aimAt: number;
  /** v38 bergerak setelah mengoper: sampai detik ini menuju titik (gox, goy), bingkai tim */
  go: number;
  /** v38 lawan yang sedang coba dilewati, sejak kapan, dan percobaan terakhir */
  duel: { o: Body; from: number; last: number } | null;
  gox: number;
  goy: number;
  /** v38 lari kembali ke posisi: bagian dari kecepatan puncak (0 = lari kecil biasa) */
  fast: number;
}

/** v38 titik acuan gerak tim: pembawa bola, atau penerima umpan (di titik ia akan menerima) selagi bola berjalan */
interface Focus {
  b: Body;
  x: number;
  y: number;
}

export interface Ball {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

interface Shot {
  by: Body;
  outcome: 'goal' | 'save' | 'miss';
  assist?: Body;
  blocker: Body | null;
  /** x kiper saat tembakan dilepas (bidang penyelamatan) */
  gkX: number;
  passed: boolean;
  /** pemain lawan yang sudah dilewati bola (dibelokkan sekali saja) */
  near?: Body[];
  kind?: 'long' | 'set' | 'head';
  /** berasal dari bola mati (penalti, tendangan bebas, sepak pojok) */
  sp?: boolean;
  /** penalti: ke mana kiper menjatuhkan diri (sudah memilih arah saat bola ditendang) */
  diveY?: number;
}

interface Pass {
  from: Body;
  to: Body;
  air: boolean;
  cross: boolean;
  tx: number;
  ty: number;
  setPiece: boolean;
}

type RestartKind = 'kickoff' | 'throw' | 'goalkick' | 'corner' | 'free' | 'penalty';
interface Restart {
  side: 0 | 1;
  x: number;
  y: number;
  wait: number;
  kind: RestartKind;
  /** tendangan bebas langsung ke gawang */
  direct?: boolean;
  /** v22 tendangan bebas tidak langsung (offside, diving): tidak boleh langsung ditembak ke gawang */
  indirect?: boolean;
  /** v34 tendangan bebas karena lawan offside: diambil bek, tim naik */
  offside?: boolean;
  /** tendangan bebas dari sayap: diumpan ke kotak seperti sepak pojok */
  cross?: boolean;
  /** lama menunggu pemain menuju posisinya (detik permainan) */
  setup?: number;
  /** penalti: penendang sudah mengambil ancang-ancang dan mulai berlari ke bola */
  runup?: number;
  /**
   * v18 variasi sepak pojok: pendek ke bek sayap, bola atas ke tiang dekat / tiang jauh, bola mendatar ke tepi
   * kotak, atau bola atas ke pemain terkuat di udara
   */
  routine?: CornerRoutine;
}

type CornerRoutine = 'short' | 'near' | 'far' | 'edge' | 'mix';
const CORNER_ROUTINES: [CornerRoutine, number][] = [['short', 0.12], ['near', 0.25], ['far', 0.2], ['edge', 0.08], ['mix', 0.35]];

/** v22 perlambatan bola yang didorong saat dribel (m/s²): menentukan seberapa jauh bola menggelinding di depan kaki */
const TOUCH_DEC = 3;
/** v30 jangkauan kaki untuk menyentuh bola (sama dengan jangkauan menerima bola) */
/** v38 titik yang dipertimbangkan pengumpan setelah mengoper (bingkai tim, relatif ke posisinya) */
const GO_SPOTS: readonly [number, number][] = [[9, 0], [9, 7], [9, -7], [13, 4], [13, -4], [4, 9], [4, -9]];
const footReach = (b: { p: { a: { agi: number } } }) => wmix(1.0 + b.p.a.agi * 0.01, 1.06 + b.p.a.agi * 0.004);
/** selisih sudut a - b dalam rentang -π..π */
/** v24 struktur serangan: titik tujuan per pemain (bingkai tim), bobot, jenis (w = lebar, h = half-space, c = sirkulasi) */
type Shape = { w: number; spots: Map<Body, [number, number, number, 'w' | 'h' | 'c']> };
/** v23 setengah sudut pandang (radian) dari Vision: 1 sekitar 120° total, 10 sekitar 200°, 20 sekitar 290° */
export const fovHalf = (vis: number) => ((55 + vis * 4.5) * Math.PI) / 180;
const angDiff = (a: number, b: number) => {
  const d = (a - b) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};

/**
 * v26 peluang menang duel dari selisih kemampuan (poin atribut, + = unggul): kurva logistik yang memberi `base`
 * saat sama kuat, mendekati `hi` kalau jauh lebih unggul dan mendekati 0 kalau jauh kalah. Lebar kurva = TUNE.duel.
 */
export const duelP = (diff: number, base: number, hi: number) =>
  hi / (1 + (hi / base - 1) * Math.exp(-diff / Math.max(0.5, TUNE.duel)));

/** v38 rumus lama -> rumus berbobot baru sebesar TUNE.wt */
const wmix = (old: number, now: number) => old + (now - old) * TUNE.wt;

/** Lama selebrasi gol (detik permainan, jam berhenti); 2,5 detik terakhir pemain mulai kembali ke posisi */
const CELEBRATE = 9;

/** Bola mati yang menghentikan jam: pelanggaran, sepak pojok, penalti, sepak mula, tendangan gawang */
const FROZEN: ReadonlySet<RestartKind> = new Set(['free', 'corner', 'penalty', 'kickoff', 'goalkick']);
/** Batas waktu menunggu semua pemain siap di posisinya saat jam berhenti (detik permainan) */
const SETUP_MAX: Partial<Record<RestartKind, number>> = { free: 6, corner: 8, penalty: 6, kickoff: 10, goalkick: 5 };
/** Jarak toleransi pemain dari posisinya sebelum bola mati diambil */
const SETUP_TOL: Partial<Record<RestartKind, number>> = { kickoff: 1, goalkick: 3 };

/** Wasit dan dua asisten wasit (hanya untuk tampilan; tidak memengaruhi jalannya laga) */
export interface Official {
  role: 'ref' | 'ar1' | 'ar2';
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** Bola mati: bola masih bergulir keluar / wasit meniup, lalu bola ditaruh di titik restart */
interface Dead {
  kind: RestartKind;
  side: 0 | 1;
  x: number;
  y: number;
  t: number;
  /** v22 tendangan bebas tidak langsung */
  indirect?: boolean;
  /** v34 karena offside */
  offside?: boolean;
}

export const minuteOf = (t: number) => Math.min(90, Math.floor((t / FULL) * 90) + (t >= FULL ? 0 : 1));

/** Kecepatan puncak (m/s): ditentukan pace, turun saat lelah (v17: selisih antar-pemain dipersempit lewat TUNE.paceK) */
export const topSpeed = (pace: number) => (7.96 + (pace - 12) * 0.18 * wmix(TUNE.paceK, TUNE.paceK * 1.1)) * TUNE.speed;
const vmaxOf = (b: Body) => topSpeed(b.p.a.pace) * (0.8 + 0.2 * b.energy);
/**
 * Percepatan awal (m/s²): ditentukan acceleration (dan sedikit agility). Percepatan mengecil
 * saat mendekati kecepatan puncak, jadi pemain ber-acceleration tinggi unggul di beberapa meter
 * pertama, sedangkan pemain ber-pace tinggi menyusul di lari yang panjang.
 */
export const startAccel = (acc: number, agi: number) => (7 + (acc - 12) * 0.4 * wmix(TUNE.accK, TUNE.accK * 0.8)) * wmix(1 + agi * 0.01, 1.06 + agi * 0.005);
const accOf = (b: Body) => startAccel(b.p.a.acc, b.p.a.agi);
/** Satu langkah lari lurus dari kecepatan v (untuk uji balap lari) */
export function sprintStep(v: number, acc: number, vmax: number): number {
  return Math.min(vmax, v + acc * (1 - 0.6 * Math.min(1, v / vmax)) * DT);
}

export class Match {
  readonly input: EngineInput;
  readonly rng: Rng;
  t = 0;
  /** babak: 1-2 waktu normal, 3-4 perpanjangan waktu, 5 adu penalti */
  half: 1 | 2 | 3 | 4 | 5 = 1;
  score: [number, number] = [0, 0];
  events: MatchEvent[] = [];
  bodies: Body[] = [];
  bench: Body[] = [];
  /** pemain cadangan untuk menggantikan pemain cedera */
  reserves: Body[] = [];
  /** jumlah pergantian tiap tim (maksimal MAX_SUBS) */
  subs: [number, number] = [0, 0];
  ball: Ball = { x: 52.5, y: 34, z: 0, vx: 0, vy: 0, vz: 0 };
  owner: Body | null = null;
  lastTouch: Body | null = null;
  lastPasser: Body | null = null;
  poss: 0 | 1 = 0;
  possTime: [number, number] = [0, 0];
  shots: [number, number] = [0, 0];
  onTarget: [number, number] = [0, 0];
  pass: Pass | null = null;
  shot: Shot | null = null;
  restart: Restart | null = null;
  dead: Dead | null = null;
  /** bola sudah di jaring (gol) */
  inNet = false;
  pause = 0; // jeda setelah gol
  /** selebrasi gol: tim yang mencetak dan pencetaknya (null = gol bunuh diri) */
  private celeb: { side: 0 | 1; scorer: Body | null } | null = null;
  /** pergantian yang menunggu bola mati: keluar, masuk */
  private pendingSubs: { out: Body; sub: Body; at: number }[] = [];
  /** pergantian yang sedang berlangsung: yang keluar berjalan ke garis, pengganti menunggu lalu masuk */
  subbing: { out: Body; sub: Body }[] = [];
  /** jumlah pemain pengganti yang masih berjalan ke posisinya */
  private entering = 0;
  /** instruksi taktik tiap tim (null: tanpa taktik, pakai gaya main) */
  private tk: [TacticK | null, TacticK | null] = [null, null];
  /** detik permainan saat tim terakhir merebut bola (untuk serangan balik & counter-press) */
  private wonAt: [number, number] = [-99, -99];
  /** v24 bobot struktur serangan yang sedang dipakai tiap tim (0 = transisi / tanpa struktur) */
  private shapeW: [number, number] = [0, 0];
  /**
   * v25 kecerdasan bermain tim 0..1 dari atribut pemain di lapangan (Decisions, Positioning, Off the Ball, Teamwork,
   * Anticipation, Vision, Passing, First Touch): liga lemah ~0, liga top ~1. Tim cerdas bermain dengan struktur &
   * umpan, tim kurang cerdas lebih mengandalkan skill individu (dribel).
   */
  private iq: [number, number] = [0.5, 0.5];
  done = false;
  /**
   * Wasit (mengikuti bola menyusuri diagonal) dan asisten wasit di garis samping: AR1 di sisi atas menjaga
   * separuh kanan, AR2 di sisi bawah separuh kiri, masing-masing sejajar bek kedua terakhir.
   */
  officials: Official[] = [
    { role: 'ref', x: 52.5, y: 26, vx: 0, vy: 0 },
    { role: 'ar1', x: 52.5, y: -1.4, vx: 0, vy: 0 },
    { role: 'ar2', x: 52.5, y: PITCH_H + 1.4, vx: 0, vy: 0 },
  ];
  fouls: [number, number] = [0, 0];
  corners: [number, number] = [0, 0];
  /** gol dari bola mati (penalti, tendangan bebas, dan sepak pojok / umpan bola mati) */
  setPieceGoals = 0;
  /** pengali gaya main tiap tim (gaya pelatih + mentalitas saat ini) */
  readonly k: [StyleK, StyleK];
  /** gaya main dasar pelatih */
  private readonly baseK: [StyleK, StyleK];
  private nextMental = 0;
  private kickoffAfter: 0 | 1 | null = null;
  private traj: { x: number; y: number; z: number }[] = [];
  /** serangan dari bola mati masih berlangsung sampai detik ini */
  private spUntil = -1;
  private spSide: 0 | 1 = 0;
  /** bola baru saja dibuang tim ini ke luar: rekan setim (termasuk kiper) tidak menjemputnya */
  private noTouch: { side: 0 | 1; until: number } | null = null;
  /**
   * v22 offside (IFAB Law 11): rekan yang berada di posisi offside saat bola terakhir dimainkan / disentuh
   * rekan setimnya. Tetap berlaku setelah bola memantul dari lawan atau ditepis kiper; hilang saat lawan
   * sengaja memainkan bola, bola mati, atau rekan lain menyentuh bola. `leave`: yang sadar dirinya offside
   * dan membiarkan bola.
   */
  private offPos: { side: 0 | 1; list: Body[]; leave: Body[] } | null = null;
  /** v22 bola mati yang sedang diambil pada langkah ini (tendangan gawang, lemparan, sepak pojok bebas offside) */
  private taking: RestartKind | null = null;
  /** v22 pengambil bola mati tidak boleh menyentuh bola lagi sebelum pemain lain menyentuhnya (Law 13) */
  private noRe: Body | null = null;
  /** v22 garis pertahanan yang sedang mundur menutup ruang di belakang (m) */
  private lineDrop: [number, number] = [0, 0];
  /** v22 dribel dengan sentuhan: kecepatan bola relatif terhadap tanah (m/s) dan arahnya */
  private touchV = 0;
  private touchDx = 1;
  private touchDy = 0;

  /** v17 kontrol ruang: waktu tercepat tiap tim sampai di tiap petak, dan penguasaan ruang tim tuan rumah (0..1) */
  private pcT: [Float64Array, Float64Array] = [new Float64Array(PC_N), new Float64Array(PC_N)];
  private pc = new Float64Array(PC_N).fill(0.5);
  private pcNext = 0;
  /** v17 garis pertahanan mundur sekian meter untuk menutup ruang di belakangnya dari penyerang yang lebih cepat */
  private depth: [number, number] = [0, 0];

  /** posisi dasar tiap tempat, per tim (dari formasi pelatih) */
  private bases: [Record<string, [number, number]>, Record<string, [number, number]>] = [{}, {}];
  /** v19 bentuk tim saat ini: formasi awal, atau bentuk baru dari pelatih di tengah laga */
  shape: [string, string] = ['4-3-3', '4-3-3'];
  /** v19 jumlah xG peluang tiap tim (pelatih membaca jalannya laga) */
  xgFor: [number, number] = [0, 0];
  /** v34 tendangan bebas offside: tim yang mengambilnya naik (pushRef) */
  private fkPush: { side: 0 | 1; fx: number; until: number } | null = null;
  /** v33 jumlah peluang gol nyata (setelah blok, kiper, tekanan) tiap tim: hadiah pelatihan RL */
  pGoal: [number, number] = [0, 0];
  /** v33 kebijakan keputusan tiap tim (pelatih RL mengganti salah satunya) */
  pol: [PolicySet, PolicySet] = [RL_POLICY, RL_POLICY];
  /** v19 keadaan pelatih tiap tim */
  private coach: [Coach, Coach];
  private coachNext: [number, number] = [0, 0];
  /** v19 angka acak keputusan pelatih (terpisah supaya tidak menggeser jalannya laga) */
  private crng: Rng;

  constructor(input: EngineInput) {
    this.input = input;
    [input.home, input.away].forEach((t, i) => {
      for (const spot of FORMATIONS[t.formation ?? '4-3-3'].spots) this.bases[i][spot.slot] = spot.base;
      this.shape[i] = t.formation ?? '4-3-3';
    });
    // v19 watak pelatih: ada yang cepat bereaksi & berani, ada yang sabar (generator terpisah dari jalannya laga)
    const cr = new Rng(`coach:${input.seed}`);
    this.crng = cr;
    this.coach = [input.home, input.away].map((t) => newCoach(cr.float(-1, 1), t.tactic?.mentality ?? 0)) as [Coach, Coach];
    this.rng = new Rng(`engine2:${input.seed}`);
    const teams = [input.home, input.away];
    this.tk = [input.home.tactic ?? null, input.away.tactic ?? null];
    this.baseK = teams.map((t) => (t.tactic ? styleOfTactic(t.tactic) : (STYLE_K[t.style!] ?? NEUTRAL_K))) as [StyleK, StyleK];
    this.k = [{ ...this.baseK[0] }, { ...this.baseK[1] }];
    // performa harian: generator terpisah supaya jalannya laga tetap sama untuk input yang sama
    const form = new Rng(`form:${input.seed}`);
    teams.forEach((team, i) => {
      const side = i as 0 | 1;
      const list = team.xi.map((p) => this.makeBody(p, side, true));
      this.bodies.push(...list);
      if (team.sub) {
        const sub = this.makeBody(team.sub.player, side, false);
        this.bench.push(sub);
        list.push(sub);
      }
      for (const p of team.bench ?? []) {
        if (team.sub && p.id === team.sub.player.id) continue;
        const r = this.makeBody(p, side, false);
        this.reserves.push(r);
        list.push(r);
      }
      const tf = form.normal(0, TUNE.formTeam) + (side === 0 && !input.neutral ? TUNE.home : 0);
      for (const b of list) {
        const a = b.p.a;
        // Consistency: pemain konsisten hampir selalu tampil sesuai kemampuannya, yang tidak konsisten naik turun
        const d = tf + form.normal(0, TUNE.formPlayer * clamp(2.6 - a.cons * 0.12, 0.2, 2.5));
        for (const key of FORM_KEYS) a[key] = clamp(a[key] + d, 1, 21);
        if (b.p.slot === 'GK') for (const key of GK_KEYS) a[key] = clamp(a[key] + d, 1, 21);
        b.base = mindOf(a);
      }
    });
    this.refresh();
    this.mentality();
    this.mind();
    this.kickoff(0);
  }

  /**
   * Kualitas teknik & mental rata-rata pemain di lapangan menurut pelatih (atribut bawaan, tanpa performa
   * harian dan keunggulan kandang). Tim dengan 10 orang lebih lemah.
   */
  private quality(side: 0 | 1): number {
    const list = this.onPitch[side].filter((b) => b.p.slot !== 'GK');
    if (!list.length) return 10;
    let s = 0;
    for (const b of list) s += b.qual;
    return (s / list.length) * Math.min(1, list.length / 10);
  }

  /**
   * Mentalitas: tim yang lebih kuat menguasai bola dengan sabar dan menekan tinggi, tim yang lebih lemah
   * bertahan lebih dalam dan langsung mencari umpan maju. Di akhir laga tim yang unggul bertahan,
   * tim yang tertinggal menyerang habis-habisan.
   */
  private mentality() {
    const q = [this.quality(0), this.quality(1)];
    const min = this.clock().min;
    const late = clamp((min - 55) / 25, 0, 1);
    for (const side of [0, 1] as const) {
      const base = this.baseK[side];
      const rel = clamp((q[side] - q[1 - side]) * TUNE.rel, -1, 1) * TUNE.mental;
      // + = unggul (bertahan), - = tertinggal (menyerang)
      const gs = clamp(this.score[side] - this.score[1 - side], -2, 2) * 0.5 * late * TUNE.gameState;
      const k = this.k[side];
      k.risk = base.risk * (1 + TUNE.mRisk * rel + 0.15 * gs);
      k.hold = base.hold * (1 + TUNE.mHold * rel);
      k.prog = base.prog * (1 - TUNE.mProg * rel - 0.1 * gs);
      k.long = base.long - TUNE.mLong * rel;
      k.line = base.line - TUNE.mLine * rel + 2 * gs;
      k.press = base.press * (1 + TUNE.mPress * rel - 0.1 * gs);
      k.keep = base.keep * (1 + TUNE.mKeep * rel);
      // tugas Otomatis mengikuti mentalitas tim: menyerang saat tim lebih kuat / tertinggal, bertahan saat unggul
      const lean = (this.tk[side]?.mentality ?? 0) * 0.4 + rel * 0.8 - gs * 1.5;
      const auto: Duty = lean > 0.6 ? 'At' : lean < -0.6 ? 'De' : 'Su';
      for (const b of this.bodies) {
        if (b.side !== side || b.p.duty !== 'Au' || b.autoDuty === auto) continue;
        b.autoDuty = auto;
        b.rk = this.styleOf(b.p, auto);
      }
    }
  }

  /** v26 detik permainan saat pembawa bola sekarang menerima bola */
  private gotAt = 0;
  /** v26 jumlah momen lengah (ball-watching) per tim */
  lapses: [number, number] = [0, 0];
  /** seberapa kuat kapten menenangkan rekan (0..0.5, dari Leadership) */
  private capK: [number, number] = [0, 0];
  /** jumlah aksi diving dalam laga */
  dives = 0;

  /** Gaya main pemain: peran + tugas (tugas Otomatis memakai `duty`) + kebiasaan + peran tanpa bola */
  private styleOf(p: EP, duty?: Duty): RoleK {
    const def = defaultOop(p.role, p.duty, p.slot);
    const oop = p.oop ?? def;
    return playStyle(p.role, duty ?? (p.duty === 'Au' ? 'Su' : p.duty), traitK(p.traits), p.fam ?? 1, oop, !!p.oop && p.oop !== def);
  }

  /** Kapten di lapangan: pemegang ban kapten klub (atau wakilnya), kalau tidak: Leadership tertinggi */
  captain(side: 0 | 1): Body | undefined {
    const order = (side === 0 ? this.input.home : this.input.away).captain;
    if (order) {
      for (const id of order) {
        const b = this.onPitch[side].find((x) => x.p.id === id);
        if (b) return b;
      }
    }
    let best: Body | undefined;
    for (const b of this.onPitch[side]) if (!best || b.p.a.lea > best.p.a.lea) best = b;
    return best;
  }

  /**
   * Keadaan mental tiap pemain, dihitung ulang tiap menit:
   * - tekanan laga (laga besar, skor ketat di menit akhir): Pressure & Important Matches rendah = gugup
   *   (Composure, Decisions, Finishing, Penalty Taking turun), tinggi = makin tenang. Kapten menenangkan rekan.
   * - frustrasi (Temperament): Aggression naik, Composure & Decisions turun
   * - Determination: tertinggal di babak kedua, pemain pantang menyerah bekerja lebih keras
   * - Concentration turun saat lelah (pemain dengan konsentrasi tinggi tetap fokus)
   */
  private mind() {
    const min = this.clock().min;
    const close = Math.abs(this.score[0] - this.score[1]) <= 1 ? clamp((min - 70) / 20, 0, 1) * 0.25 : 0;
    const P = (this.input.stakes ?? 0.35) + close;
    const late = clamp((min - 45) / 45, 0, 1);
    for (const side of [0, 1] as const) {
      const back = this.onPitch[side].filter((b) => isDef(b.p.slot));
      const org = back.length ? back.reduce((s, b) => s + (b.p.a.tea + b.p.a.pos + b.p.a.con) / 3, 0) / back.length : 10;
      // v18: kiper yang komunikatif mengatur lini belakangnya (aba-aba posisi)
      this.lineErr[side] = clamp(1.6 - org * 0.06 - this.gkCall(side) * 0.15, 0.4, 1.4);
      const cap = this.captain(side);
      this.capK[side] = cap ? clamp((cap.p.a.lea - 10) * 0.05, 0, 0.5) : 0;
      const trail = Math.max(0, this.score[1 - side] - this.score[side]);
      for (const b of this.onPitch[side]) {
        const a = b.p.a;
        const m = b.base;
        const cool = (a.pre + a.imp) / 2 - 10.5;
        let nerve = clamp(P * cool * (cool < 0 ? TUNE.nerve : TUNE.calm), -4, 2);
        if (nerve < 0 && b !== cap) nerve *= 1 - this.capK[side];
        // frustrasi mereda pelan (Temperament tinggi = cepat tenang); tertinggal jauh membuat panas
        b.frus = clamp(b.frus - (0.006 + a.tem * 0.0012) + (trail >= 2 ? 0.006 * trail * this.temK(b) : 0), 0, 1);
        const f = b.frus;
        a.cmp = clamp(m.cmp + nerve - f * 3, 1, 21);
        a.dec = clamp(m.dec + nerve * 0.8 - f * 2, 1, 21);
        a.fin = clamp(m.fin + nerve * 0.7, 1, 21);
        a.pen = clamp(m.pen + nerve, 1, 21);
        a.fk = clamp(m.fk + nerve * 0.5, 1, 21);
        for (const k of ['pas', 'tec', 'ft', 'lon'] as const) a[k] = clamp(m[k] + nerve * 0.4, 1, 21);
        a.agg = clamp(m.agg + f * TUNE.frusAgg, 1, 21);
        a.wor = clamp(m.wor + (trail > 0 ? (a.det - 10) * 0.3 * late : 0), 1, 21);
        a.con = clamp(m.con - (1 - b.energy) * (20 - m.con) * 0.5, 1, 21);
      }
    }
  }

  /** kepekaan frustrasi dari Temperament (1 = 1.44, 10 = 0.85, 20 = 0.2) */
  private temK(b: Body) {
    return clamp(1.5 - b.p.a.tem * 0.065, 0.2, 1.45);
  }

  /** frustrasi bertambah (dilanggar, direbut, kebobolan, peluang gagal); kapten meredamnya */
  private frustrate(b: Body, amount: number) {
    b.frus = clamp(b.frus + amount * TUNE.frus * this.temK(b) * (1 - this.capK[b.side] * 0.5), 0, 1);
  }

  private makeBody(p: EP, side: 0 | 1, on: boolean): Body {
    const st: PStats = {
      passes: 0, passesOk: 0, keyPasses: 0, shots: 0, onTarget: 0, goals: 0, assists: 0, tackles: 0,
      interceptions: 0, dribbles: 0, lost: 0, saves: 0, conceded: 0, offsides: 0, longGoals: 0, setGoals: 0, headGoals: 0,
      fouls: 0, yellow: 0, red: 0, takeOns: 0, throughBalls: 0, injured: 0, on: on ? 0 : -1,
    };
    // salinan atribut: input tidak pernah diubah (aman untuk ditonton ulang)
    const ep: EP = { ...p, a: fullAttrs(p.a) };
    const a = ep.a;
    const qual = (a.pas + a.tec + a.ft + a.cmp + a.dec + a.vis + a.ant + a.pos + a.otb + a.tck) / 10;
    return {
      p: ep, rk: this.styleOf(ep), rx: 0, ry: 0, side, x: 52.5, y: 34, vx: 0, vy: 0, tx: 52.5, ty: 34, on, st, cool: 0, run: 0,
      think: 0, ox: 0, oy: 0, lean: 0, sprint: false, energy: 1, tire: 0, qual, dive: 0, hurt: -1, frus: 0, base: mindOf(a),
      // semua properti diisi sejak awal: bentuk objek sama untuk semua pemain (lebih cepat di V8)
      autoDuty: ep.duty === 'Au' ? 'Su' : undefined, leaving: false, waiting: false, entering: false, runY: -1, check: 0, tdrop: traitK(ep.traits).reduce((d, k) => d + (k.drop ?? 0), 0), home: ep.slot,
      settled: false, pkx: 0, pky: 0, face: 0, scan: -9, lapse: -1, aim: 0, aimAt: -99, go: -99, duel: null, gox: 0, goy: 0, fast: 0,
    };
  }

  /** Arah serangan tim: +1 ke kanan, -1 ke kiri (tukar saat babak kedua) */
  dir(side: 0 | 1): 1 | -1 {
    return (side === 0) === (this.half % 2 === 1) ? 1 : -1;
  }
  /** Koordinat lapangan -> bingkai tim (gawang sendiri di x = 0) */
  fx(side: 0 | 1, x: number) {
    return this.dir(side) > 0 ? x : PITCH_W - x;
  }
  fy(side: 0 | 1, y: number) {
    return this.dir(side) > 0 ? y : PITCH_H - y;
  }
  /** Bingkai tim -> koordinat lapangan (fungsi yang sama, karena cermin) */
  private wx(side: 0 | 1, x: number) {
    return this.fx(side, x);
  }
  private wy(side: 0 | 1, y: number) {
    return this.fy(side, y);
  }

  private onPitch: [Body[], Body[], Body[]] = [[], [], []];
  private refresh() {
    // pemain cedera yang terkapar tidak ikut bermain sampai diganti
    const all = this.bodies.filter((b) => b.on && b.hurt < 0);
    this.onPitch = [all.filter((b) => b.side === 0), all.filter((b) => b.side === 1), all];
    for (const side of [0, 1] as const) {
      let sum = 0;
      let n = 0;
      for (const b of this.onPitch[side]) {
        if (b.p.slot === 'GK') continue;
        const a = b.p.a;
        sum += (a.dec + a.pos + a.otb + a.tea + a.ant + a.vis + a.pas + a.ft) / 8;
        n++;
      }
      this.iq[side] = n ? clamp((sum / n - TUNE.iqLo) / (TUNE.iqHi - TUNE.iqLo), 0, 1) : 0.5;
    }
  }
  private active() {
    return this.onPitch[2];
  }
  private opponents(side: 0 | 1) {
    return this.onPitch[1 - side];
  }
  private mates(side: 0 | 1) {
    return this.onPitch[side];
  }
  private keeper(side: 0 | 1) {
    return this.onPitch[side].find((b) => b.p.slot === 'GK');
  }

  /** Posisi dasar pemain di formasi timnya */
  private baseOf(b: Body): [number, number] {
    return this.bases[b.side][b.p.slot] ?? BASE[b.p.slot];
  }

  /** Posisi awal babak / setelah gol (pemain berdiri di separuh lapangan sendiri) */
  private kickoffSpot(b: Body): [number, number] {
    const [bx, by] = this.baseOf(b);
    // (v29: tim berdiri rapat dekat garis tengah seperti blok tengah, bukan bek tengah di kotak penalti sendiri
    // yang lalu harus berlari 25 m setelah sepak mula; kiper tetap di gawangnya)
    let x = b.p.slot === 'GK' ? bx : Math.min(52.5 - (52.5 - bx) * 0.55, 49);
    if (isST(b.p.slot) && this.restart?.kind === 'kickoff' && this.restart.side === b.side) x = b.p.slot === 'LS' ? 50 : 51.5;
    return [this.wx(b.side, x), this.wy(b.side, by)];
  }

  /** Sepak mula. Awal babak: pemain langsung di posisinya; setelah gol: pemain berjalan kembali (jam berhenti) */
  private kickoff(side: 0 | 1, teleport = true) {
    this.restart = { side, x: 52.5, y: 34, wait: 0.8, kind: 'kickoff' };
    this.offPos = null;
    this.noRe = null;
    for (const b of this.active()) {
      const [x, y] = this.kickoffSpot(b);
      b.tx = x;
      b.ty = y;
      if (teleport) {
        b.x = x;
        b.y = y;
        b.vx = b.vy = 0;
      }
      b.run = 0;
      b.dive = 0;
      b.face = this.dir(b.side) > 0 ? 0 : Math.PI;
    }
    this.ball = { x: 52.5, y: 34, z: 0, vx: 0, vy: 0, vz: 0 };
    this.owner = null;
    this.pass = null;
    this.shot = null;
    this.dead = null;
    this.inNet = false;
    this.poss = side;
  }

  private log(kind: EventKind, side: 0 | 1, name?: string, assist?: string, og?: boolean) {
    const c = this.clock();
    const e: MatchEvent = { t: this.t, min: c.min, kind, side, name, assist };
    if (c.plus) e.plus = c.plus;
    if (og) e.og = true;
    this.events.push(e);
  }

  /** Menit tambahan tiap babak, termasuk dua babak perpanjangan waktu (-1 = belum diumumkan) */
  added: number[] = [-1, -1, -1, -1];
  /** v20 detik permainan saat babak perpanjangan waktu dimulai */
  private etStart: [number, number] = [0, 0];
  /** v20 adu penalti (null = belum / tidak ada) */
  so: Shootout | null = null;

  /** Jam pertandingan: menit (1-90, perpanjangan waktu 91-120) dan menit tambahan kalau sedang injury time */
  clock(): { min: number; plus: number } {
    const per = HALF / 45;
    if (this.half >= 3) {
      if (this.half === 5) return { min: 120, plus: 0 };
      const base = this.half === 3 ? 90 : 105;
      const t3 = this.t - this.etStart[this.half - 3];
      if (t3 <= ET_HALF) return { min: Math.min(base + 15, base + Math.floor(Math.max(0, t3) / per) + 1), plus: 0 };
      return { min: base + 15, plus: Math.max(1, Math.ceil((t3 - ET_HALF) / per)) };
    }
    if (this.half === 1) {
      if (this.t <= HALF) return { min: Math.min(45, Math.floor(this.t / per) + 1), plus: 0 };
      return { min: 45, plus: Math.max(1, Math.ceil((this.t - HALF) / per)) };
    }
    const t2 = this.t - HALF - Math.max(0, this.added[0]) * per;
    if (t2 <= HALF) return { min: Math.min(90, 45 + Math.floor(Math.max(0, t2) / per) + 1), plus: 0 };
    return { min: 90, plus: Math.max(1, Math.ceil((t2 - HALF) / per)) };
  }

  /** Teks jam untuk layar: 67' atau 90+3' */
  clockLabel(): string {
    if (this.half === 5) return 'Adu penalti';
    const c = this.clock();
    return c.plus ? `${c.min}+${c.plus}'` : `${c.min}'`;
  }

  /** Nama babak untuk layar */
  periodLabel(): string {
    if (this.half === 5) return this.so ? `${this.done ? 'Adu penalti' : 'Skor'} ${this.so.goals[0]}-${this.so.goals[1]}` : 'Adu penalti';
    if (this.half >= 3) return `Perpanjangan waktu ${this.half - 2}`;
    return `Babak ${this.half}`;
  }

  /** Perkiraan lama laga dalam detik permainan (termasuk menit tambahan yang sudah diumumkan) */
  length(): number {
    const per = HALF / 45;
    let len = FULL + (Math.max(0, this.added[0]) + Math.max(0, this.added[1])) * per;
    if (this.half >= 3) len += 2 * ET_HALF + (Math.max(0, this.added[2]) + Math.max(0, this.added[3])) * per;
    return len;
  }

  /** Wasit menentukan menit tambahan dari gol, pergantian, cedera, dan kartu di babak ini */
  private addedTime(half: 1 | 2 | 3 | 4): number {
    const from = half === 1 ? 0 : half === 2 ? HALF + Math.max(0, this.added[0]) * (HALF / 45) : this.etStart[half - 3];
    let m = half === 1 ? 0.6 : half === 2 ? 1.8 : half === 3 ? 0.3 : 0.9;
    for (const e of this.events) {
      if (e.t < from) continue;
      if (e.kind === 'goal') m += 0.45;
      else if (e.kind === 'sub') m += 0.35;
      else if (e.kind === 'injury') m += 1.2;
      else if (e.kind === 'yellow' || e.kind === 'red') m += 0.15;
    }
    m += this.rng.float(0, 1.2);
    return clamp(Math.round(m), 1, half === 1 ? 5 : 8);
  }

  // --- bantuan geometri ---------------------------------------------------------

  private nearest(list: Body[], x: number, y: number, skip?: Body): [Body | null, number] {
    let best: Body | null = null;
    let bd = Infinity;
    for (const b of list) {
      if (b === skip) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return [best, bd];
  }

  /** Peluang gol dasar dari posisi (bingkai tim penyerang) */
  private xgAt(fx: number, fy: number): number {
    const gx = PITCH_W;
    const d = Math.hypot(gx - fx, 34 - fy);
    const a1 = Math.atan2(34 + GOAL_HALF - fy, gx - fx);
    const a2 = Math.atan2(34 - GOAL_HALF - fy, gx - fx);
    const angle = Math.abs(a1 - a2);
    return clamp(0.5 * Math.exp(-(d - 5) / 8.5) * clamp(angle / 0.55, 0.15, 1), 0.005, 0.6);
  }

  /** Peluang jenuh: dari posisi terbaik pun tidak pasti gol. Penyelesai jago punya batas atas lebih tinggi. */
  private sat(x: number, skill = 10): number {
    const cap = TUNE.pMax * clamp(0.85 + skill * 0.015, 0.85, 1.15);
    return cap * (1 - Math.exp(-x / cap));
  }

  /**
   * Bagian peluang yang hilang karena kiper menutup sudut (satu lawan satu): makin dekat dan makin lurus
   * di depan penembak, makin sedikit gawang yang terlihat. Penembak tenang & jago finishing masih
   * menemukan celah; kiper jago one on ones melebarkan badan lebih baik. (fx, fy: bingkai penyerang)
   */
  private gkCoverAt(side: 0 | 1, fx: number, fy: number, a: EAttrs): number {
    const gk = this.keeper((1 - side) as 0 | 1);
    if (!gk) return 0;
    const gfx = this.fx(side, gk.x);
    const gfy = this.fy(side, gk.y);
    const gd = Math.hypot(gfx - fx, gfy - fy);
    if (gd > 12) return 0;
    const gl = this.laneDist(fx, fy, PITCH_W, 34, gfx, gfy);
    if (gl >= 2.5) return 0;
    const a1 = Math.atan2(34 + GOAL_HALF - fy, PITCH_W - fx);
    const a2 = Math.atan2(34 - GOAL_HALF - fy, PITCH_W - fx);
    const goalAng = Math.abs(a1 - a2) || 0.1;
    const gkAng = 2 * Math.atan((1.0 + gk.p.a.ono * 0.02) / Math.max(0.8, gd));
    return clamp(gkAng / goalAng, 0, 1) * (1 - gl / 2.5) * clamp(TUNE.gkCover - (a.cmp + a.fin - 20) * 0.01, 0.25, 0.85);
  }

  /** Perkiraan peluang gol tembakan kaki dari titik ini (bingkai penyerang), untuk keputusan pemain */
  private shotProb(c: Body, fx: number, fy: number, pressure: number): number {
    const a = c.p.a;
    const dist = Math.hypot(PITCH_W - fx, 34 - fy);
    const gk = this.keeper((1 - c.side) as 0 | 1);
    const gkSkill = gk ? (gk.p.a.ref * 2 + gk.p.a.ono + gk.p.a.han + gk.p.a.pos) / 5 : 8;
    const skill = dist < 18 ? a.fin : a.lon;
    const x =
      this.xgAt(fx, fy) * (dist < 18 ? skillK(skill) : longSkillK(skill)) * wmix(0.9 + a.cmp * 0.008, 0.82 + a.cmp * 0.016) * (1 - pressure * wmix(0.25, 0.4 - a.cmp * 0.012)) * (1.3 - gkSkill * 0.03) *
      (dist > 18 ? TUNE.longK : 1) * TUNE.shotK;
    return this.sat(x, skill) * (1 - this.gkCoverAt(c.side, fx, fy, a)) * this.aiCone((1 - c.side) as 0 | 1, this.wx(c.side, fx), this.wy(c.side, fy));
  }

  /**
   * v27 sudut tembakan yang tertutup badan pembela (pengali peluang 0..1): tiap pembela di dalam segitiga penembak-tiang
   * menutup sebagian mulut gawang sebesar sudut badannya dilihat dari penembak (makin dekat makin besar). Positioning &
   * Bravery membuatnya berani menghadang. side = tim yang bertahan, (sx, sy) = titik tembak (dunia)
   */
  private aiCone(side: 0 | 1, sx: number, sy: number): number {
    if (TUNE.cone <= 0) return 1;
    const gx = this.wx(side, 0);
    const a1 = Math.atan2(34 - GOAL_HALF - sy, gx - sx);
    const a2 = Math.atan2(34 + GOAL_HALF - sy, gx - sx);
    // garis bagi sudut (aman saat sudut melewati ±180°, yaitu gawang di kiri penembak)
    const mid = a1 + angDiff(a2, a1) / 2;
    const half = Math.abs(angDiff(a2, a1)) / 2;
    const dGoal = Math.hypot(gx - sx, 34 - sy);
    let k = 1;
    for (const d of this.onPitch[side]) {
      if (d.p.slot === 'GK' || d.leaving || d.hurt >= 0) continue;
      const r = Math.hypot(d.x - sx, d.y - sy);
      if (r < 0.6 || r > dGoal - 1 || r > 14) continue;
      const cover = Math.atan2(0.45, r);
      const off = Math.abs(angDiff(Math.atan2(d.y - sy, d.x - sx), mid));
      // bagian badan yang berada di dalam sudut mulut gawang
      const inside = clamp(half + cover - off, 0, 2 * cover);
      if (inside <= 0) continue;
      const skill = 0.55 + (d.p.a.pos + d.p.a.bra) / 80;
      k *= 1 - clamp((inside / (2 * half)) * skill, 0, 0.8) * TUNE.cone;
    }
    return k;
  }

  /** Jarak titik (px,py) ke garis a-b (hanya kalau proyeksi di dalam segmen) */
  private laneDist(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const u = ((px - ax) * dx + (py - ay) * dy) / len2;
    if (u < 0.05 || u > 1) return Infinity;
    return Math.hypot(ax + u * dx - px, ay + u * dy - py);
  }

  /** Garis offside untuk tim yang menyerang: pemain lawan kedua terakhir (bingkai tim penyerang) */
  private offsideLine(side: 0 | 1): number {
    let a = -1;
    let b = -1;
    for (const o of this.opponents(side)) {
      const f = this.fx(side, o.x);
      if (f > a) {
        b = a;
        a = f;
      } else if (f > b) b = f;
    }
    return Math.max(b, PITCH_W / 2);
  }

  private isOffside(m: Body, line: number, ballFx: number) {
    const f = this.fx(m.side, m.x);
    return f > line + 0.15 && f > ballFx + 0.15 && f > PITCH_W / 2;
  }

  /**
   * v22 IFAB Law 11: posisi offside dinilai saat bola dimainkan atau disentuh rekan setim `c` (umpan, tembakan,
   * sapuan, sundulan, sentuhan yang lepas). Tidak ada offside langsung dari tendangan gawang, lemparan ke dalam,
   * dan sepak pojok. Pemain yang sadar dirinya offside (Decisions, Off the Ball, Anticipation) membiarkan bola.
   */
  private judgeOffside(c: Body) {
    const t = this.taking;
    if (t === 'goalkick' || t === 'throw' || t === 'corner' || t === 'kickoff') {
      this.offPos = null;
      return;
    }
    const side = c.side;
    const line = this.offsideLine(side);
    const bfx = this.fx(side, this.ball.x);
    const list: Body[] = [];
    const leave: Body[] = [];
    for (const m of this.mates(side)) {
      if (m === c || !this.isOffside(m, line, bfx)) continue;
      list.push(m);
      const a = m.p.a;
      if (this.rng.chance(clamp(0.3 + ((a.dec + a.otb + a.ant) / 3) * 0.025, 0.3, 0.85))) leave.push(m);
    }
    this.offPos = list.length ? { side, list, leave } : null;
  }

  private inBox(side: 0 | 1, x: number, y: number) {
    // kotak penalti milik tim `side`
    const f = this.fx(side, x);
    return f < BOX_X && Math.abs(this.fy(side, y) - 34) < BOX_Y;
  }

  // --- perkiraan lintasan bola (untuk mengejar bola dengan cerdas) ---------------------

  // --- v17 kontrol ruang (pitch control) -------------------------------------------

  /**
   * Perkiraan waktu (detik) pemain sampai di titik (x, y): reaksi dulu (badannya masih meluncur searah larinya),
   * berbalik kalau sedang lari menjauh, lalu berakselerasi (Acceleration) sampai kecepatan puncak (Pace).
   */
  private arrive(b: Body, x: number, y: number, react: number): number {
    const vmax = vmaxOf(b);
    const acc = accOf(b);
    const px = b.x + b.vx * react;
    const py = b.y + b.vy * react;
    const dx = x - px;
    const dy = y - py;
    const dist = Math.hypot(dx, dy);
    const d = dist - 0.9;
    if (d <= 0) return react;
    const u0 = (b.vx * dx + b.vy * dy) / dist;
    return react + (u0 < 0 ? -u0 / acc : 0) + runTime(d, clamp(u0, 0, vmax), vmax, acc * 0.7);
  }

  /** Reaksi membaca situasi (detik): Anticipation */
  private react(b: Body, base = 0.15): number {
    return base + (20 - b.p.a.ant) * 0.012;
  }

  /**
   * Siapa yang lebih dulu sampai di tiap petak lapangan; diperbarui tiap 0,5 detik permainan.
   * (Rumus sama dengan arrive(), ditulis langsung di sini supaya cepat.)
   */
  private updateControl() {
    const [t0, t1] = this.pcT;
    t0.fill(99);
    t1.fill(99);
    for (const b of this.active()) {
      if (b.hurt >= 0) continue;
      const T = b.side === 0 ? t0 : t1;
      const react = this.react(b);
      const vmax = vmaxOf(b);
      const acc = accOf(b);
      const a7 = acc * 0.7;
      const vx = b.vx;
      const vy = b.vy;
      const px = b.x + vx * react;
      const py = b.y + vy * react;
      // hanya petak dalam jangkauan 30 m (lebih jauh dari itu adu cepatnya tidak penting lagi);
      // kiper hanya menguasai daerah sekitar kotak penaltinya (sweeper keeper sedikit lebih jauh)
      let i0 = Math.max(0, Math.floor((px - PC_R) / PC_CW));
      let i1 = Math.min(PC_NX, Math.ceil((px + PC_R) / PC_CW));
      let j0 = Math.max(0, Math.floor((py - PC_R) / PC_CH));
      let j1 = Math.min(PC_NY, Math.ceil((py + PC_R) / PC_CH));
      if (b.p.slot === 'GK') {
        const reach = Math.ceil((b.p.role === 'sk' ? 28 : BOX_X + 2) / PC_CW);
        if (this.dir(b.side) > 0) i1 = Math.min(i1, reach);
        else i0 = Math.max(i0, PC_NX - reach);
        j0 = Math.max(j0, Math.floor((34 - BOX_Y - 2) / PC_CH));
        j1 = Math.min(j1, Math.ceil((34 + BOX_Y + 2) / PC_CH));
      }
      for (let j = j0; j < j1; j++) {
        const dy = (j + 0.5) * PC_CH - py;
        for (let i = i0; i < i1; i++) {
          const k = j * PC_NX + i;
          const dx = (i + 0.5) * PC_CW - px;
          const d2 = dx * dx + dy * dy;
          // terlalu jauh, atau tidak mungkin lebih cepat dari rekan yang sudah tercatat: lewati
          const lim = Math.min(PC_R, vmax * (T[k] - react) + 0.9);
          if (lim <= 0 || d2 > lim * lim) continue;
          const dist = Math.sqrt(d2);
          const d = dist - 0.9;
          let t = react;
          if (d > 0) {
            const u0 = (vx * dx + vy * dy) / dist;
            const u = u0 < 0 ? 0 : u0 > vmax ? vmax : u0;
            const dAcc = (vmax * vmax - u * u) / (2 * a7);
            t += (u0 < 0 ? -u0 / acc : 0) + (d <= dAcc ? (Math.sqrt(u * u + 2 * a7 * d) - u) / a7 : (vmax - u) / a7 + (d - dAcc) / vmax);
          }
          if (t < T[k]) T[k] = t;
        }
      }
    }
    const s = TUNE.pcSigma;
    for (let k = 0; k < PC_N; k++) this.pc[k] = 1 / (1 + Math.exp((t0[k] - t1[k]) / s));
    this.updateDepth();
  }

  /** Penguasaan ruang tim `side` di titik (x, y) dunia, 0..1 (interpolasi antar-petak) */
  ctrl(side: 0 | 1, x: number, y: number): number {
    const gx = clamp(x / PC_CW - 0.5, 0, PC_NX - 1.001);
    const gy = clamp(y / PC_CH - 0.5, 0, PC_NY - 1.001);
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const u = gx - i;
    const v = gy - j;
    const k = j * PC_NX + i;
    const pc = this.pc;
    const c = (pc[k] * (1 - u) + pc[k + 1] * u) * (1 - v) + (pc[k + PC_NX] * (1 - u) + pc[k + PC_NX + 1] * u) * v;
    return side === 0 ? c : 1 - c;
  }

  /** Untuk tayangan: penguasaan ruang tim tuan rumah per petak (baris demi baris dari y = 0) */
  pitchControl(): { nx: number; ny: number; home: Float64Array } {
    return { nx: PC_NX, ny: PC_NY, home: this.pc };
  }

  /**
   * Garis pertahanan vs penyerang cepat: untuk tiap penyerang lawan di sekitar garis, siapa yang lebih dulu sampai
   * di ruang 12 m di belakang garis? Kalau penyerang menang, garis mundur secukupnya. Lini belakang yang pandai
   * membaca permainan (Anticipation, Decisions, Positioning) melakukannya lebih tepat.
   */
  private updateDepth() {
    for (const side of [0, 1] as const) {
      let want = 0;
      if (this.poss !== side || !this.owner) {
        const back = this.mates(side).filter((b) => isDef(b.p.slot) && !isWB(b.p.slot) && b.hurt < 0);
        if (back.length) {
          const line = this.defLine(side, false, true);
          let read = 0;
          for (const d of back) read += (d.p.a.ant + d.p.a.dec + d.p.a.pos) / 3;
          read = clamp(0.3 + (read / back.length - 10) * 0.05, 0.1, 0.9);
          for (const o of this.opponents(side)) {
            if (o.p.slot === 'GK' || o.hurt >= 0) continue;
            const ofx = this.fx(side, o.x);
            if (ofx < line - 3 || ofx > line + 20) continue;
            const ofy = this.fy(side, o.y);
            const px = this.wx(side, Math.max(line - 12, 5));
            const py = this.wy(side, ofy + (34 - ofy) * 0.3);
            const ta = this.arrive(o, px, py, 0.1);
            let td = Infinity;
            for (const d of back) td = Math.min(td, this.arrive(d, px, py, this.react(d, 0.3)));
            // selisih wajar (penyerang yang memulai lari selalu sedikit lebih dulu) tidak perlu ditutup
            const lose = td - ta - 0.2;
            if (lose > 0) want = Math.max(want, lose * vmaxOf(back[0]) * read * TUNE.depthK);
          }
        }
      }
      this.depth[side] += (Math.min(want, TUNE.depthMax) - this.depth[side]) * 0.5;
    }
  }

  /**
   * Risiko jalur umpan berbasis waktu: lawan berbahaya kalau bisa sampai di lintasan bola sebelum bola lewat
   * (Anticipation = reaksi, Acceleration & Pace = lari). Bola atas hanya bisa direbut di dekat titik jatuhnya,
   * dan di sana lawan harus lebih dulu dari penerima.
   */
  private laneRisk(c: Body, tx: number, ty: number, air: boolean, vEnd: number, skipGk: boolean, to?: Body, flat = false): number {
    const dx = tx - c.x;
    const dy = ty - c.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const v0 = rollV0(vEnd, len);
    const fly = flyTime(len, 0, flat);
    const tr = air && to ? Math.max(fly, this.arrive(to, tx, ty, 0)) : fly;
    let risk = 0;
    for (const o of this.opponents(c.side)) {
      if (skipGk && o.p.slot === 'GK') continue;
      const along = (o.x - c.x) * ux + (o.y - c.y) * uy;
      if (along < -1) continue;
      const s = air ? len : clamp(along, 0, Math.max(0, len - 1.5));
      const d = Math.hypot(c.x + ux * s - o.x, c.y + uy * s - o.y) - (0.9 + o.p.a.agi * 0.01);
      if (d <= 0) {
        risk += 1;
        continue;
      }
      const tb = air ? tr : rollTime(v0, s);
      const vmax = vmaxOf(o);
      const to2 = this.react(o, 0.25) + runTime(d, 0, vmax, accOf(o) * 0.7);
      risk += clamp(0.5 + (tb - to2) / TUNE.laneT, 0, 1);
    }
    return risk;
  }

  /**
   * Umpan ke ruang: dari beberapa titik di belakang garis lawan, pilih yang paling jelas dimenangkan si pelari
   * dalam adu cepat melawan bek & kiper lawan. Ini perkiraan si pengumpan: Vision membuatnya lebih tepat.
   * Hasil: [fx, fy, peluang si pelari menang] (bingkai tim), atau null kalau tidak ada titik yang terjangkau.
   */
  private spaceSpot(c: Body, m: Body, oppLine: number, mfx: number, mfy: number): [number, number, number] | null {
    const side = c.side;
    const a = c.p.a;
    const opps = this.opponents(side);
    const sd = 0.04 + (20 - a.vis) * 0.025;
    const vEnd = 4 + a.pas * 0.15;
    let best: [number, number, number] | null = null;
    let bv = -Infinity;
    for (const ahead of [3, 7, 11]) {
      const fx = clamp(Math.max(oppLine + ahead + a.vis * 0.1, mfx + 2), 0, 99);
      for (const lat of [0.05, 0.3, 0.6]) {
        const fy = clamp(mfy + (34 - mfy) * lat, 5, 63);
        const x = this.wx(side, fx);
        const y = this.wy(side, fy);
        const len = Math.hypot(x - c.x, y - c.y);
        if (len > 45) continue;
        const tb = rollTimeTo(rollV0(vEnd, len), vEnd);
        const ta = this.arrive(m, x, y, 0);
        let td = Infinity;
        for (const o of opps) {
          if (o.p.slot === 'GK' && o.p.role !== 'sk' && !this.inBox(o.side, x, y)) continue;
          td = Math.min(td, this.arrive(o, x, y, this.react(o, 0.2)));
        }
        // bola yang terlalu jauh di depan pelari menggelinding ke kiper / keluar
        const edge = td - ta - Math.max(0, ta - tb - 0.8) * 0.5 + this.rng.normal(0, sd);
        const win = 1 / (1 + Math.exp(-edge / 0.35));
        const v = this.xgAt(fx, fy) * (0.3 + win) + win * 0.15;
        if (v > bv) {
          bv = v;
          best = [fx, fy, win];
        }
      }
    }
    return best;
  }

  /**
   * Lari ke ruang: pilih celah di belakang garis lawan yang paling dikuasai timnya (antara bek tengah dan bek
   * sayap, atau di belakang bek yang lambat). Off the Ball membuat pilihannya lebih tepat. Hasil: y bingkai tim.
   */
  private runLane(b: Body): number {
    const side = b.side;
    const fy = this.fy(side, b.y);
    const wing = isWing(b.p.slot) || isWideMid(b.p.slot) || isWB(b.p.slot);
    const y0 = clamp(fy + (34 - fy) * (wing ? 0.55 : 0.35), 6, 62);
    const fx = Math.min(100, this.offsideLine(side) + 5);
    const sd = 0.03 + (20 - b.p.a.otb) * 0.02;
    let best = y0;
    let bv = -Infinity;
    for (const dy of [-10, -5, 0, 5, 10]) {
      const y = clamp(y0 + dy, 5, 63);
      const v =
        this.ctrl(side, this.wx(side, fx), this.wy(side, y)) + this.xgAt(fx, y) * 2 - Math.abs(dy) * 0.008 + this.rng.normal(0, sd);
      if (v > bv) {
        bv = v;
        best = y;
      }
    }
    return best;
  }

  /**
   * Menutup ruang berbahaya: bek tengah bergeser ke ruang di dekatnya yang dikuasai lawan dan dekat gawang
   * (bek cover juga mundur ke sana). Positioning & Anticipation menentukan seberapa tepat ia membacanya.
   */
  private coverSpace(b: Body, side: 0 | 1, x: number, y: number): [number, number] {
    const opp = (1 - side) as 0 | 1;
    let best = 0;
    let bx = x;
    let by = y;
    for (const dx of [-8, -4, 0]) {
      for (const dy of [-8, -4, 0, 4, 8]) {
        const cx = clamp(x + dx, 3, 60);
        const cy = clamp(y + dy, 3, 65);
        const oc = this.ctrl(opp, this.wx(side, cx), this.wy(side, cy));
        const danger = oc * oc * this.xgAt(PITCH_W - cx, PITCH_H - cy) - (Math.abs(dx) + Math.abs(dy)) * 0.0015;
        if (danger > best) {
          best = danger;
          bx = cx;
          by = cy;
        }
      }
    }
    if (best < 0.02) return [x, y];
    const a = b.p.a;
    const w = clamp(((a.pos + a.ant) / 2 - 4) / 16, 0.1, 1) * TUNE.coverK;
    return [b.rk.step < 0 ? x + (bx - x) * w : x, y + clamp((by - y) * w, -4, 4)];
  }

  private predict() {
    const b = this.ball;
    let { x, y, z, vx, vy, vz } = b;
    const out = this.traj;
    out.length = 0;
    for (let i = 0; i < 26; i++) {
      out.push({ x, y, z });
      const r = stepBall(x, y, z, vx, vy, vz, this.ballDrag());
      [x, y, z, vx, vy, vz] = r;
    }
  }

  /** Titik paling awal di lintasan bola yang bisa dicapai pemain ini, plus waktunya */
  private reachPoint(b: Body, hands = false): [number, number, number] {
    const vmax = vmaxOf(b);
    const react = 0.1 + (20 - b.p.a.ant) * 0.012;
    const reach = hands ? 1.6 : 1.0;
    const zMax = hands ? 2.7 : 2.2;
    const tr = this.traj;
    for (let i = 0; i < tr.length; i++) {
      const p = tr[i];
      if (p.z > zMax) continue;
      if (p.x < -0.5 || p.x > PITCH_W + 0.5 || p.y < -0.5 || p.y > PITCH_H + 0.5) break;
      const tt = i * DT;
      const d = Math.hypot(p.x - b.x, p.y - b.y) - reach;
      if (d <= vmax * Math.max(0, tt - react)) return [p.x, p.y, tt];
    }
    const last = tr[tr.length - 1];
    return [clamp(last.x, 0.5, PITCH_W - 0.5), clamp(last.y, 0.5, PITCH_H - 0.5), 99];
  }

  // --- posisi target --------------------------------------------------------------

  /**
   * v34 tendangan bebas karena lawan offside: bek mengambilnya dan seluruh tim naik (garis pertahanan naik otomatis,
   * sampai ~10 m di depan titik tendangan); kalau tim sedang unggul, garis hanya sejajar dengan titik tendangan.
   * Berlaku selama persiapan dan 8 detik setelah bola ditendang. Mengembalikan posisi bola acuan (bingkai tim) atau -99.
   */
  private pushRef(side: 0 | 1): number {
    const f = this.fkPush;
    if (!f || f.side !== side || TUNE.offFk <= 0) return -99;
    const r = this.restart;
    if (!(r && r.offside && r.side === side)) {
      if (f.until === Infinity) f.until = this.t + 8;
      if (this.t > f.until) {
        this.fkPush = null;
        return -99;
      }
    }
    const lead = this.score[side] > this.score[1 - side];
    return Math.min(f.fx + TUNE.backLine - this.k[side].line * 0.5 + (lead ? 0 : TUNE.offFk), 80);
  }

  /** Garis pertahanan tim (bingkai tim sendiri) */
  private defLine(side: 0 | 1, inPoss: boolean, raw = false): number {
    const push = this.pushRef(side);
    const bfx = Math.max(this.fx(side, this.refBall(side).x), push);
    const k = this.k[side];
    if (inPoss) return clamp(bfx - TUNE.backLine + k.line * 0.5, 14, push > -99 ? 60 : 52 - k.line);
    // v17: mundur menutup ruang di belakang garis dari penyerang yang lebih cepat
    let line = clamp(bfx - TUNE.lineGap - k.line, 7, 42 - k.line);
    // batas tertinggi lini belakang: blok rendah (garis mulai menekan rendah) tetap dalam, pressing tinggi boleh naik
    const tk = this.tk[side];
    const eng = tk ? clamp(tk.engage + 0.3 * tk.press, -2, 2) : 0;
    const top = TUNE.squeeze > 0 ? 42 - k.line + clamp(8 + 4 * eng, 0, 12) : 42 - k.line;
    // v24 blok rapat: lini belakang naik menyusul lini tengah yang menekan ke depan, jarak antar lini paling jauh
    // ~TUNE.squeeze m (tetap di belakang bola, paling tinggi sekitar garis tengah)
    if (TUNE.squeeze > 0) {
      let mfx = 0;
      let n = 0;
      for (const b of this.mates(side)) {
        if (!isCentralMid(b.p.slot) && !isWideMid(b.p.slot)) continue;
        mfx += this.fx(side, b.x);
        n++;
      }
      // (v25 tim kurang cerdas lebih renggang antar lini)
      if (n) line = Math.max(line, Math.min(mfx / n - TUNE.squeeze - (1 - this.iq[side]) * 9, top, bfx - 10));
    }
    line -= raw ? 0 : this.depth[side];
    // pembawa bola lawan bebas menghadap gawang: mundur menutup ruang di belakang
    // (v22: garis mundur dan naik kembali secara bertahap, tidak melompat 5 m bolak-balik)
    if (TUNE.steady > 0) line -= this.lineDrop[side];
    else if (this.freeCarrier(side)) line -= 5;
    // (v25: batas atas mengikuti blok rapat; dulu tetap 42 m sehingga lini belakang tidak pernah menyusul)
    return clamp(Math.min(line, bfx - 3), 6, top);
  }

  /** pembawa bola lawan bebas (tidak ditekan) dan berlari ke arah gawang tim `side` */
  private freeCarrier(side: 0 | 1): boolean {
    const o = this.owner;
    if (!o || o.side === side) return false;
    const [, pd] = this.nearest(this.mates(side), o.x, o.y);
    return pd > 4 && this.dir(side) * o.vx < -1;
  }

  /** v24 pembawa bola menghadap ke depan dan tidak ditekan: saatnya rekan berlari ke belakang garis */
  private canPlayForward(o: Body): boolean {
    if (Math.cos(angDiff(o.face, this.goalDir(o))) < 0.4) return false;
    const [, pd] = this.nearest(this.opponents(o.side), o.x, o.y);
    return pd > 4;
  }

  /** v24 pembawa bola lawan tidak bebas mengirim bola ke belakang garis: ditekan (lawan dalam 7 m) atau masih jauh di belakang */
  private carrierPressed(side: 0 | 1): boolean {
    const o = this.owner;
    if (!o || o.side === side) return true;
    if (this.freeCarrier(side)) return false;
    const [, pd] = this.nearest(this.mates(side), o.x, o.y);
    return pd < 7 || this.fx(side, o.x) > 62;
  }

  /** v22 garis pertahanan mundur bertahap (± 4 m/s) saat pembawa bola lawan bebas berlari ke arah gawang */
  private stepLineDrop() {
    for (const side of [0, 1] as const) {
      const want = this.freeCarrier(side) ? 5 : 0;
      const d = this.lineDrop[side];
      this.lineDrop[side] = want > d ? Math.min(want, d + 4 * DT) : Math.max(want, d - 3 * DT);
    }
  }

  /**
   * v22 titik bola untuk posisi tim: saat bola didribel, posisi pembawa bola (bukan bola yang bergulir maju-mundur
   * di depan kakinya), supaya bentuk tim tidak ikut bergoyang mengikuti tiap sentuhan
   */
  private refBall(side: 0 | 1): { x: number; y: number } {
    const raw = this.rawRef();
    // (bola berpindah tanpa langkah simulasi, mis. bola mati ditaruh di titik baru: langsung ke bolanya)
    if (TUNE.flow <= 0 || Math.hypot(raw.x - this.glideTo.x, raw.y - this.glideTo.y) > 3) return raw;
    return this.glide[side];
  }

  private rawRef(): { x: number; y: number } {
    const o = this.owner;
    if (!o || TUNE.touch <= 0) {
      const f = o ? null : this.focus;
      // v38 umpan sedang berjalan: acuannya sudah menuju penerima
      return f ? { x: this.ball.x + (f.x - this.ball.x) * 0.6, y: this.ball.y + (f.y - this.ball.y) * 0.6 } : this.ball;
    }
    const sp = Math.hypot(o.vx, o.vy);
    return sp > 0.3 ? { x: o.x + (o.vx / sp) * 0.6, y: o.y + (o.vy / sp) * 0.6 } : { x: o.x + this.dir(o.side) * 0.6, y: o.y };
  }

  /** v38 titik acuan gerak tim (lihat Focus); null = bola liar, sapuan, umpan silang, bola mati */
  private get focus(): Focus | null {
    const o = this.owner;
    const p = this.pass;
    if (o) return { b: o, x: o.x, y: o.y };
    if (TUNE.flow > 0 && p && !p.cross && p.to.on && !this.restart && !this.dead) return { b: p.to, x: p.tx, y: p.ty };
    return null;
  }

  /**
   * v38 bola acuan tiap tim (dunia), bergeser halus: tim bergerak sebagai satu blok, tidak bolak-balik mengikuti tiap
   * umpan. Selagi umpan berjalan, acuannya sudah menuju penerima. Menyerang: cepat ikut naik, tidak langsung turun saat
   * bola dioper ke belakang. Bertahan: cepat mundur saat bola mendekati gawang sendiri, naik lagi pelan-pelan.
   */
  private glide: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 52.5, y: 34 }, { x: 52.5, y: 34 }];
  /** titik yang sedang disusul glide pada langkah ini */
  private glideTo = { x: 52.5, y: 34 };
  private stepGlide() {
    if (TUNE.flow <= 0) return;
    const { x: wx, y: wy } = this.rawRef();
    this.glideTo = { x: wx, y: wy };
    const still = !!this.restart || !!this.dead;
    for (const side of [0, 1] as const) {
      const g = this.glide[side];
      if (still) {
        g.x = wx;
        g.y = wy;
        continue;
      }
      const fwd = (wx - g.x) * this.dir(side) > 0;
      const tx = this.poss === side ? (fwd ? TUNE.gUp : TUNE.gDown) : fwd ? TUNE.gStep : TUNE.gDrop;
      g.x += (wx - g.x) * Math.min(1, DT / tx);
      g.y += (wy - g.y) * Math.min(1, DT / TUNE.gSide);
    }
  }

  /**
   * v24 struktur serangan saat lawan sudah membentuk blok (referensi Wilson: menyerang blok rendah, "Spaces &
   * Intentions"): satu pemain di tiap sayap memberi lebar di garis samping setinggi garis bek lawan, dua pemain di
   * half-space di antara lini tengah & lini belakang lawan, sisanya (bek tengah, bek sayap, gelandang bertahan)
   * mengalirkan bola dalam bentuk kotak / segi lima di belakang lini pertama lawan.
   */
  private attackShape(side: 0 | 1, team: Body[], opps: Body[], bfx: number, bfy: number, oppLine: number): Shape | null {
    if (TUNE.shape <= 0 || this.counterPhase(side)) return null;
    const ofx = opps.filter((o) => o.p.slot !== 'GK').map((o) => this.fx(side, o.x)).sort((p, q) => p - q);
    if (ofx.length < 7) return null;
    // penguasaan bola tenang (bukan transisi), bola sudah keluar dari sepertiga awal, lawan sudah di belakang bola
    // (tinggi titik-titiknya mengikuti lini lawan: membangun serangan melawan pressing tinggi, blok tengah, blok rendah)
    const settled = clamp((this.t - this.wonAt[side] - 1.5) / 2.5, 0, 1);
    const high = clamp((bfx - 28) / 12, 0, 1);
    // (lawan yang sejajar bola atau di belakangnya: blok sudah terbentuk)
    const block = clamp((ofx.filter((v) => v > bfx - 6).length - 3) / 3, 0, 1);
    const w = settled * high * block * TUNE.shape;
    if (w < 0.05) return null;
    const tk = this.tk[side];
    const k = this.k[side];
    // lini lawan: lini pertama (dua pemain terdepan) dan lini tengah (empat pemain di depan empat bek terakhir)
    const first = ofx[1];
    const mid4 = ofx.slice(-8, -4);
    const midL = mid4.reduce((t, v) => t + v, 0) / mid4.length;
    const between = clamp((midL + oppLine) / 2, oppLine - 12, oppLine - 4);
    const spots: Shape['spots'] = new Map();
    const used = new Set<Body>();
    const flankOf = (b: Body) => {
      const by = this.baseOf(b)[1];
      return by < 32 ? -1 : by > 36 ? 1 : 0;
    };
    // pemberi lebar per sayap: sayap murni dulu; sayap terbalik (inside forward, inverted winger) masuk ke half-space
    // dan bek sayap / wing back yang overlap memberi lebar
    const inverted = (b: Body) => b.rk.cutIn >= 0.4 || b.rk.wide < -0.2;
    const rankW = (b: Body) => {
      const sl = b.p.slot;
      if (isWing(sl)) return inverted(b) ? 6 : 0;
      if (isWideMid(sl)) return inverted(b) ? 7 : 1;
      if (isWB(sl)) return b.p.role === 'iwb' ? 99 : 2;
      if (isFB(sl)) return b.p.role === 'ifb' || b.p.role === 'iwb' || b.p.role === 'nfb' ? 99 : 3;
      return 99;
    };
    const tw = 1 + 0.05 * (tk?.width ?? 0);
    for (const f of [-1, 1]) {
      const c = team.filter((b) => b.p.slot !== 'GK' && flankOf(b) === f && rankW(b) < 99).sort((p, q) => rankW(p) - rankW(q))[0];
      if (!c) continue;
      used.add(c);
      const fwd = isWing(c.p.slot) || isWideMid(c.p.slot);
      const x = Math.min(oppLine - (fwd ? 1.5 + (20 - c.p.a.otb) * 0.08 : isWB(c.p.slot) ? 3 : 5), bfx + 30);
      // sisi jauh saat bola sudah dekat garis gawang di sayap lain: kembali menyerang tiang jauh
      const far = (bfy - 34) * f < -8 ? clamp((88 - bfx) / 8, 0, 1) : 1;
      spots.set(c, [x, 34 + f * Math.min(31, 29 * tw), far, 'w']);
    }
    // dua pemain di half-space di antara lini
    const hx = between - (team.filter((b) => isST(b.p.slot)).length > 1 ? 2 : 0);
    const half = new Set<number>();
    const toHalf = (b: Body, f: number) => {
      half.add(f);
      used.add(b);
      spots.set(b, [hx, 34 + f * 12.5, 1, 'h']);
    };
    for (const b of team) {
      if (used.has(b) || !(isWing(b.p.slot) || isWideMid(b.p.slot))) continue;
      const f = flankOf(b);
      if (f && !half.has(f)) toHalf(b, f);
    }
    const att = (b: Body) =>
      b.rk.up + (b.p.duty === 'At' ? 6 : b.p.duty === 'De' ? -5 : 1) + (b.p.slot === 'AM' ? 6 : isBox(b.p.slot) ? 2 : isHold(b.p.slot) ? -3 : 0) + b.rk.runs * 2;
    const mids = team.filter((b) => !used.has(b) && isCentralMid(b.p.slot) && b.p.role !== 'hb' && att(b) > 0).sort((p, q) => att(q) - att(p));
    for (const b of mids) {
      if (half.size >= 2) break;
      let f = flankOf(b);
      if (!f || half.has(f)) f = half.has(-1) ? 1 : half.has(1) ? -1 : this.fy(side, b.y) < 34 ? -1 : 1;
      if (!half.has(f)) toHalf(b, f);
    }
    // sirkulasi di belakang lini pertama lawan: bek tengah + gelandang bertahan (+ bek sayap) membentuk kotak / segi lima
    const lineS = clamp(Math.min(first - 8, bfx - 8), this.defLine(side, true), 54 - k.line);
    for (const b of team) {
      const sl = b.p.slot;
      if (used.has(b) || sl === 'GK' || isST(sl)) continue;
      const by = this.baseOf(b)[1];
      // libero tetap maju dari lini belakang ke lini tengah
      if (b.p.role === 'lib') spots.set(b, [lineS + 10 + (b.p.duty === 'At' ? 5 : 0), NaN, 1, 'c']);
      else if (isCB(sl) || b.p.role === 'hb') spots.set(b, [lineS + (b.p.role === 'hb' ? 1 : b.rk.up * 0.5), NaN, 1, 'c']);
      else if (isFB(sl)) {
        const inv = b.p.role === 'ifb' || b.p.role === 'iwb';
        spots.set(b, [lineS + (inv ? 9 : 6), 34 + Math.sign(by - 34) * (inv ? 12 : 21), 1, 'c']);
      } else if (isCentralMid(sl)) spots.set(b, [lineS + 11 + Math.max(-4, b.rk.up * 0.3), 34 + (by - 34) * 0.55, 1, 'c']);
      else if (isWing(sl) || isWideMid(sl)) spots.set(b, [hx - 4, 34 + Math.sign(by - 34) * 16, 0.7, 'c']);
    }
    return { w, spots };
  }

  /**
   * v24 positional play: dua rekan terdekat menawarkan sudut umpan di kedua sisi pembawa bola (segitiga), satu di
   * diagonal belakang (opsi aman) dan satu di diagonal depan
   */
  private supportSpots(side: 0 | 1, team: Body[], shape: Shape | null): Map<Body, [number, number]> | null {
    const f0 = this.focus;
    if (!f0 || f0.b.side !== side || f0.b.p.slot === 'GK' || this.t - this.wonAt[side] < 1) return null;
    const o = f0.b;
    const ofx = this.fx(side, f0.x);
    const ofy = this.fy(side, f0.y);
    if (ofx > 86) return null;
    const near = team
      .filter((b) => b !== o && b.p.slot !== 'GK' && b.run <= 0 && this.t >= b.go && shape?.spots.get(b)?.[3] !== 'w' && !(isST(b.p.slot) && b.rk.drop < 5))
      .map((b) => [b, Math.hypot(b.x - f0.x, b.y - f0.y)] as const)
      .filter(([, d]) => d < 26)
      .sort((p, q) => p[1] - q[1])
      .slice(0, TUNE.tri > 0 ? 3 : 2)
      .map(([b]) => b)
      .sort((p, q) => this.fx(side, p.x) - this.fx(side, q.x));
    if (!near.length) return null;
    const oppLine = this.offsideLine(side);
    const res = new Map<Body, [number, number]>();
    let prev = 0;
    if (near.length === 3) {
      // v38 belah ketupat di sekitar pembawa bola: satu di belakang (opsi aman), satu di tiap sisi agak ke depan; jarak
      // cukup dekat untuk kombinasi pendek, cukup jauh supaya satu lawan tidak menutup dua orang
      const [bk, m1, m2] = near;
      const fb = Math.sign(this.fy(side, bk.y) - ofy) || 1;
      const [up, dn] = this.fy(side, m1.y) > this.fy(side, m2.y) ? [m1, m2] : [m2, m1];
      const room = (f: number, wd: number) => (f > 0 ? Math.min(wd, 65 - ofy) : Math.min(wd, ofy - 3));
      const put = (b: Body, dx: number, dy: number) => res.set(b, [clamp(ofx + dx, 3, oppLine - 1), clamp(ofy + dy, 3, 65)]);
      const [sp, sl] = this.opol(bk);
      put(bk, -clamp(7 + sl * sp.sBack, 2, 14), fb * 4);
      for (const [b, f] of [[up, 1], [dn, -1]] as const) {
        const [p, l] = this.opol(b);
        const wd = room(f, clamp(11 + l * p.sWide, 4, 18));
        // dekat garis samping: rekan di sisi itu menawarkan opsi lurus di depan (menyusuri garis)
        put(b, wd < 6 ? 12 : clamp((f === (Math.sign(34 - ofy) || 1) ? 3 : 8) + l * p.sFwd, 1, 16), f * wd);
      }
      return res;
    }
    near.forEach((b, i) => {
      const back = near.length > 1 ? i === 0 : this.fx(side, b.x) < ofx;
      // v36 jarak & lebar dukungan hasil RL (0 = v35: 6 m di belakang / 8 m di depan, 10 m ke samping)
      const [sp, sl] = this.opol(b);
      const dx = back ? -clamp(6 + sl * sp.sBack, 2, 14) : clamp(8 + sl * sp.sFwd, 3, 16);
      const wd = clamp(10 + sl * sp.sWide, 4, 18);
      let f = Math.sign(this.fy(side, b.y) - ofy) || 1;
      if (i === 1 && f === prev) f = -f;
      if (ofy + f * wd < 3 || ofy + f * wd > 65) f = -f;
      prev = f;
      res.set(b, [clamp(ofx + dx, 3, oppLine - 1), clamp(ofy + f * wd, 3, 65)]);
    });
    return res;
  }

  /** v24 tarik titik tujuan ke struktur tim & titik dukungan (disiplin taktik: Teamwork, Decisions, pemahaman taktik) */
  private shapeBlend(b: Body, shape: Shape | null, support: Map<Body, [number, number]> | null, x: number, y: number, skip: boolean): [number, number] {
    if (skip || b.run > 0) return [x, y];
    const a = b.p.a;
    const disc = (0.6 + 0.4 * (b.p.fam ?? 1)) * (0.5 + (a.tea + a.dec) / 80);
    // v25 tim yang kurang cerdas bermain lebih bebas, kurang menjaga struktur & segitiga
    const tq = this.iq[b.side];
    const sp = shape?.spots.get(b);
    if (sp && shape) {
      const w = clamp(shape.w * sp[2] * (0.35 + 0.85 * disc) * (0.3 + 0.7 * tq), 0, 1);
      x += (sp[0] - x) * w;
      if (!Number.isNaN(sp[1])) y += (sp[1] - y) * w;
    }
    const su = support?.get(b);
    if (su) {
      const [sp, sl] = this.opol(b);
      const w = clamp(TUNE.support * disc * (0.35 + 0.65 * tq) * Math.max(0, 1 + sl * sp.sW), 0, 1);
      x += (su[0] - x) * w;
      y += (su[1] - y) * w;
    }
    return [x, y];
  }

  /** v24 nilai kantong ruang dari sisi jalur umpan: terbuka dari pembawa bola, tidak bersembunyi di belakang rekan lain */
  private laneValue(b: Body, c: Focus, x: number, y: number): number {
    const side = b.side;
    const wx = this.wx(side, x);
    const wy = this.wy(side, y);
    const d = Math.hypot(wx - c.x, wy - c.y);
    if (d < 4 || d > 38) return 0;
    const lw = TUNE.laneW * (0.3 + 0.7 * this.iq[side]);
    let v = this.laneOpen(c.x, c.y, wx, wy, this.opponents(side)) ? lw : 0;
    const ang = Math.atan2(wy - c.y, wx - c.x);
    for (const m of this.mates(side)) {
      if (m === b || m === c.b || m.p.slot === 'GK') continue;
      const dm = Math.hypot(m.x - c.x, m.y - c.y);
      if (dm > 30 || dm < 3) continue;
      if (Math.abs(angDiff(Math.atan2(m.y - c.y, m.x - c.x), ang)) < 0.2) {
        v -= lw * 0.5;
        break;
      }
    }
    return v;
  }

  /**
   * v24 menutup jalur umpan: pemain bertahan (bukan lini belakang) bergeser ke titik di jalur umpan dari pembawa bola
   * ke lawan terdekat di sekitar posisinya, supaya umpan itu tertutup bayangan badannya (cover shadow)
   */
  private laneBlock(b: Body, side: 0 | 1, x: number, y: number): [number, number] {
    const c = this.focus;
    if (!c || c.b.side === side || TUNE.screenK <= 0) return [x, y];
    const wx = this.wx(side, x);
    const wy = this.wy(side, y);
    let best: Body | null = null;
    let bd = 11;
    for (const o of this.opponents(side)) {
      if (o === c.b || o.p.slot === 'GK') continue;
      const dc = Math.hypot(o.x - c.x, o.y - c.y);
      if (dc < 7 || dc > 32) continue;
      const d = Math.hypot(o.x - wx, o.y - wy);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (!best) return [x, y];
    const dx = best.x - c.x;
    const dy = best.y - c.y;
    const l2 = dx * dx + dy * dy;
    const t = clamp(((wx - c.x) * dx + (wy - c.y) * dy) / l2, 0.35, 0.75);
    const a = b.p.a;
    const [dp, dl] = this.dpol(b);
    const k = clamp(TUNE.screenK * clamp((a.ant + a.pos + a.tea) / 60, 0.3, 1) * (0.4 + 0.6 * this.iq[side]) * Math.max(0, 1 + dl * dp.dScreen), 0, 1);
    const px = this.fx(side, c.x + dx * t);
    const py = this.fy(side, c.y + dy * t);
    return [x + (px - x) * k, y + (py - y) * k];
  }

  /** jalur lurus terbuka: tidak ada lawan dalam 1,8 m dari garis (setelah 1,5 m pertama) */
  /**
   * v26 kesalahan posisi yang condong ke bola (bingkai tim): q = kualitas atribut posisi 0..1, makin rendah makin
   * tertarik ke bola (maks 4 m). withX = false: hanya ke samping (bek tetap di garisnya)
   */
  private drift(x: number, y: number, bfx: number, bfy: number, q: number, withX: boolean, k = 0.12): [number, number] {
    const w = (1 - clamp(q, 0, 1)) * k * TUNE.drift;
    let dx = withX ? (bfx - x) * w : 0;
    let dy = (bfy - y) * w;
    const L = Math.hypot(dx, dy);
    if (L > 4) {
      dx *= 4 / L;
      dy *= 4 / L;
    }
    return [x + dx, y + dy];
  }

  private laneOpen(ax: number, ay: number, bx: number, by: number, opps: Body[]): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1) return true;
    const l = Math.sqrt(l2);
    for (const o of opps) {
      const t = ((o.x - ax) * dx + (o.y - ay) * dy) / l2;
      if (t <= 0 || t >= 1 || t * l < 1.5) continue;
      if (Math.hypot(o.x - (ax + dx * t), o.y - (ay + dy * t)) < 1.8) return false;
    }
    return true;
  }

  private targets(live: boolean) {
    for (const side of [0, 1] as const) {
      const ball = this.refBall(side);
      const inPoss = this.poss === side;
      // (v34 tendangan bebas offside: tim memosisikan diri seolah bola sudah lebih maju)
      const tfx0 = Math.max(this.fx(side, ball.x), inPoss ? this.pushRef(side) : -99);
      const tfy0 = this.fy(side, ball.y);
      const team = this.mates(side);
      const opps = this.opponents(side);
      const oppLine = this.offsideLine(side);
      const tk = this.tk[side];
      // v21 tinggi blok tanpa bola dari garis mulai menekan & intensitas pressing pelatih (-2..2)
      const eng = tk ? clamp(tk.engage + 0.3 * tk.press, -2, 2) : 0;
      // v21 tendangan gawang: tim sendiri menyebar (pendek / panjang), lawan memasang pressing setinggi garis mulai menekan
      const rs = this.restart;
      const gkOwn = TUNE.gkShape > 0 && rs?.kind === 'goalkick' && rs.side === side;
      const gkOpp = TUNE.gkShape > 0 && rs?.kind === 'goalkick' && rs.side !== side;
      const gkShort = gkOwn && this.shortGoalKick(side);
      const line = this.defLine(side, inPoss) + (gkOpp ? 3 * Math.max(0, eng) : 0);
      const adv = clamp((tfx0 - 55) / 35, 0, 1);
      // half-back turun di antara bek tengah: kedua bek tengah melebar
      const halfBack = inPoss && team.some((t) => t.p.role === 'hb');
      // tanpa bola: jebakan offside & man marking dari instruksi pelatih
      let trapOn = false;
      if (!inPoss && live) {
        if (tk?.trap) trapOn = this.offsideTrap(side, line, team, opps);
        if (tk?.marking === 'man' && this.t >= this.markNext[side]) this.assignMarks(side, team, opps);
      }
      // v24 struktur serangan (blok lawan sudah siap) & segitiga dukungan di sekitar pembawa bola
      const shape = inPoss && live && !gkOwn && !rs ? this.attackShape(side, team, opps, tfx0, tfy0, oppLine) : null;
      this.shapeW[side] = shape?.w ?? 0;
      const support = inPoss && live && !rs && TUNE.support > 0 ? this.supportSpots(side, team, shape) : null;
      const carrier = inPoss && this.focus?.b.side === side ? this.focus : null;
      const fc = TUNE.flow > 0 && !this.owner ? this.focus : null;
      for (const b of team) {
        if (b.think > 0 || b === this.owner) continue;
        // v26 lengah sesaat: tidak membaca ulang posisinya (tetap menuju titik lama)
        if (!inPoss && live && !rs && (isDef(b.p.slot) || isCentralMid(b.p.slot) || isWideMid(b.p.slot)) && this.lapsed(b, ball)) {
          b.think = 0.2;
          continue;
        }
        const a = b.p.a;
        // v38 umpan sedang berjalan: pemain dengan Anticipation tinggi langsung bergerak ke posisi untuk penerimanya,
        // yang lambat membaca masih mengikuti bola
        const bfx = tfx0;
        let bfy = tfy0;
        if (fc) bfy += (this.fy(side, fc.y) - bfy) * clamp((a.ant - 5) * 0.035, 0, 0.5) * TUNE.flow;
        // pemain yang belum paham taktik lebih lambat membaca posisinya dan lebih sering salah tempat
        const fam = b.p.fam ?? 1;
        const famErr = 1.45 - 0.5 * fam;
        // konsentrasi rendah (apalagi saat lelah di akhir laga): lebih lambat membaca ulang situasi
        b.think = 0.15 + (20 - a.ant) * 0.018 + this.rng.float(0, 0.12) + (1 - fam) * 0.12 + Math.max(0, 13 - a.con) * 0.008;
        // kesalahan posisi pribadi bergerak pelan (v22: lebih halus, besarnya sama: tidak lagi melompat-lompat tiap membaca ulang)
        const [nk, ns] = TUNE.steady > 0 ? [0.95, 0.5] : [0.85, 0.9];
        b.ox = clamp(b.ox * nk + this.rng.normal(0, ns), -3, 3);
        b.oy = clamp(b.oy * nk + this.rng.normal(0, ns), -3, 3);
        if (this.rng.chance(0.05)) b.lean = this.rng.normal(0, 1) * (22 - (a.otb + a.ant + a.dec) / 3) * 0.07;
        const slot = b.p.slot;
        const [bx, by] = this.baseOf(b);
        let x: number;
        let y: number;
        let sprint = false;
        if (slot === 'GK') {
          // kiper dengan positioning & antisipasi tinggi membaca arah bola lebih dulu
          [x, y] = this.gkSpot(b, line, (a.pos + a.ant) * 0.012);
          // kiper dengan positioning & konsentrasi tinggi hampir selalu di titik yang tepat
          const gerr = (21 - (a.pos * 2 + a.con) / 3) / 20;
          x += b.ox * gerr * 0.5;
          y += b.oy * gerr * 0.9;
        } else if (inPoss) {
          // wing back menyerang seperti pemain sayap saat timnya menguasai bola
          const wb = isWB(slot);
          const def = isDef(slot) && !wb;
          // striker kanan dari duet penyerang bergerak ke celah antara bek tengah dan bek sayap
          const wing = isWing(slot) || isWideMid(slot) || wb || (TUNE.channel > 0 && slot === 'RS');
          const rk = b.rk;
          // v21 penyerang menahan garis bek lawan (pin) walau bola masih jauh di belakang: berdiri sejajar bek
          // terakhir, siap lari ke belakang garis. Off the Ball & Anticipation menentukan seberapa rapat ke garis.
          const pin = TUNE.pin > 0 && isST(slot) && b.run <= 0 && rk.drop - b.tdrop < 5;
          const gap = pin ? this.pinGap(a) : 0.9;
          if (def) {
            const fb = isFB(slot);
            if (fb && (b.p.role === 'ifb' || b.p.role === 'iwb')) {
              // bek sayap terbalik: masuk ke tengah (jadi bek tengah ketiga atau gelandang tambahan)
              x = line + (b.p.role === 'iwb' ? 13 : 3);
              y = 34 + (by - 34) * 0.45;
            } else if (b.p.role === 'lib') {
              // libero: maju dari lini belakang ke lini tengah, makin jauh saat bola di depan
              x = line + 9 + (b.p.duty === 'At' ? 5 : 0) + 6 * adv;
              y = 34 + (by - 34) * 0.3 + (bfy - 34) * 0.15;
            } else {
              x = fb ? clamp(bfx - 12 + 12 * adv + rk.up + (tk?.overlap ? 6 * adv : 0), 16, 75 + Math.max(0, rk.up)) : line + rk.up * 0.5;
              y = 34 + (by - 34) * (fb ? 1.15 : 1.25) * (1 + rk.wide * 0.4 + (halfBack && !fb ? 0.45 : 0)) + (bfy - 34) * 0.12;
            }
          } else if (b.p.role === 'hb') {
            // half-back: turun di antara dua bek tengah saat membangun serangan
            x = line + 1;
            y = 34 + (bfy - 34) * 0.1;
          } else {
            const shift = (bfx - 45) * (isBox(slot) || slot === 'AM' ? 0.75 : 0.6);
            // gelandang sayap dan wing back ikut naik sejajar penyerang
            x = (wb ? bx + TUNE.wbUp * clamp((bfx - 35) / 30, 0, 1) : isWideMid(slot) ? Math.max(bx, TUNE.wideUp) : bx) + shift + 7 + rk.up;
            y = 34 + (by - 34) * (1.1 + rk.wide * 0.35) * (1 + 0.06 * (tk?.width ?? 0)) + (bfy - 34) * 0.12;
            if (wing) {
              // sayap sisi jauh menyerang tiang jauh, sayap sisi bola memberi lebar
              const far = (by - 34) * (bfy - 34) < 0;
              y += (34 - y) * (far ? 0.75 : 0.35) * adv;
              x += (far ? 10 : 5) * adv;
            } else if (isHold(slot)) x += 6 * adv;
            else if (isBox(slot) || slot === 'AM') {
              x = Math.max(x + 13 * adv, bfx - 14 + 10 * adv);
              y += (34 - y) * 0.35 * adv;
            } else if (isST(slot) && b.run <= 0) x = Math.min(x, Math.max(bfx + 22, 55)) - (slot === 'LS' ? TUNE.drop : 0);
            if (pin && b.check > 0) {
              // turun menjemput bola sebentar (checking): memberi opsi umpan ke kaki, lalu kembali menahan garis
              x = oppLine - 7 - rk.drop * 0.8;
              y += (bfy - y) * 0.3;
              sprint = Math.hypot(this.fx(side, b.x) - x, this.fy(side, b.y) - y) > 3;
            } else if (pin) x = Math.max(x, oppLine - gap - (rk.drop - b.tdrop));
            // false 9 / deep-lying forward turun ke ruang di antara lini lawan
            else if (rk.drop > 0 && b.run <= 0) x = Math.min(x, oppLine - rk.drop * (1 - 0.5 * adv));
            // poacher, shadow striker, raumdeuter: menyerbu kotak saat bola di sepertiga akhir
            if (rk.box > 0 && adv > 0) {
              x += (Math.max(x, 91) - x) * rk.box * adv;
              y += (34 - y) * 0.5 * rk.box * adv;
            }
            [x, y] = this.shapeBlend(b, shape, support, x, y, pin && b.check > 0);
            if (b.run > 0) {
              // v38 Off the Ball: pelari cerdas menyusuri garis dan baru menembusnya saat bola dilepas (tetap onside),
              // yang kurang pandai lari terlalu cepat dan terjebak offside
              // (salah hitung waktu lari: jarang & kecil untuk yang pandai, sering & besar untuk yang tidak)
              x = Math.min(100, oppLine + wmix(5, 5 - 5.4 * clamp((a.otb * 0.75 + a.ant * 0.25 - 4) / 12, 0, 1) + b.lean * 6 + (this.owner && this.owner.side === side && this.canPlayForward(this.owner) ? 1.6 : 0)));
              // v17: lari ke celah yang dipilih saat mulai berlari
              y = b.runY >= 0 ? b.runY : clamp(y + (34 - y) * (wing ? 0.55 : 0.35), 6, 62);
              sprint = true;
            } else {
              // v17 mencari ruang: bergeser ke kantong ruang terdekat yang dikuasai timnya (Off the Ball)
              x = Math.min(x, oppLine - gap + b.lean);
              // v24 positional play: kantong yang jalur umpannya dari pembawa bola terbuka & tidak sejajar rekan lain
              const lane = carrier && TUNE.laneW > 0 && Math.hypot(carrier.x - b.x, carrier.y - b.y) < 38 ? carrier : null;
              const wideHold = shape?.spots.get(b)?.[3] === 'w';
              let bc = this.ctrl(side, this.wx(side, x), this.wy(side, y)) + 0.04 + (lane ? this.laneValue(b, lane, x, y) : 0);
              let px = 0;
              let py = 0;
              for (const [ddx, ddy] of POCKETS) {
                // penyerang yang menahan garis hanya bergeser ke samping, tidak turun meninggalkan garis
                if (pin && ddx < 0) continue;
                // pemberi lebar tetap di garis samping
                if (wideHold && (ddy > 0) === (y < 34)) continue;
                const c =
                  this.ctrl(side, this.wx(side, clamp(x + ddx, 1, 104)), this.wy(side, clamp(y + ddy, 2, 66))) +
                  (lane ? this.laneValue(b, lane, clamp(x + ddx, 1, 104), clamp(y + ddy, 2, 66)) : 0);
                if (c > bc) {
                  bc = c;
                  px = ddx;
                  py = ddy;
                }
              }
              // v22 tidak melompat-lompat antar kantong ruang: geser bertahap ke kantong yang dipilih
              if (TUNE.steady > 0) {
                b.pkx += (px - b.pkx) * 0.35;
                b.pky += (py - b.pky) * 0.35;
                px = b.pkx;
                py = b.pky;
              }
              const seek = wmix(a.otb / 20, 0.1 + a.otb * 0.06);
              x += px * seek;
              y += py * seek;
              // berdiri tepat di garis offside: pemain cerdas tidak terjebak
              x = Math.min(x, oppLine - gap + b.lean);
            }
          }
          if (def || b.p.role === 'hb') [x, y] = this.shapeBlend(b, shape, support, x, y, false);
          // v27 rest defence: bek tengah tetap di sisi gawang dari penyerang lawan yang menunggu di depan
          // kebebasan bergerak: pemain dengan peran bebas & flair tinggi berpindah ke ruang kosong
          if (!def && b.run <= 0) {
            const roam = clamp(b.rk.roam * (0.5 + a.fla / 20) * (1 + 0.4 * (tk?.creative ?? 0)), 0, 1.2);
            if (roam > 0.05 && this.rng.chance(TUNE.steady > 0 ? 0.1 : 0.25)) {
              let best = -1;
              for (let i = 0; i < 6; i++) {
                const ang = this.rng.float(0, Math.PI * 2);
                const rx = Math.cos(ang) * 7 * roam;
                const ry = Math.sin(ang) * 9 * roam;
                const [, od] = this.nearest(opps, this.wx(side, clamp(x + rx, 1, 104)), this.wy(side, clamp(y + ry, 1, 67)));
                if (od > best) {
                  best = od;
                  b.rx = rx;
                  b.ry = ry;
                }
              }
            } else if (roam <= 0.05) b.rx = b.ry = 0;
            x += b.rx;
            y += b.ry;
          }
          const err = wmix((21 - (a.otb + a.tea) / 2) / 20, ((22 - (a.otb * 0.6 + a.tea * 0.4)) / 20) ** 1.5 * 2.3) * famErr;
          x += b.ox * err;
          y += b.oy * err;
          // v26 Off the Ball & Decisions rendah: ikut tertarik ke arah bola (menumpuk, ruang tidak terpakai)
          if (TUNE.drift > 0 && b.run <= 0) [x, y] = this.drift(x, y, bfx, bfy, ((isDef(slot) ? a.pos : a.otb) + a.dec) / 40, !isDef(slot));
          // penyerang yang menahan garis tetap tidak melewati garis (kecuali salah baca karena Off the Ball rendah)
          if (pin) x = Math.min(x, oppLine - gap + b.lean);
          // v38 baru mengoper: lari ke ruang di depannya (satu-dua)
          if (this.t < b.go && b.run <= 0 && live) {
            x = Math.min(b.gox, oppLine - 0.5);
            y = b.goy;
            sprint = Math.hypot(this.fx(side, b.x) - x, this.fy(side, b.y) - y) > 2.5;
          }
          // umpan silang sedang melayang: penyerang menyerbu kotak
          const cr = this.pass;
          if (cr?.cross && cr.from.side === side && cr.from !== b && !def && cr.to !== b) {
            x = Math.max(x, isST(slot) ? 95 : wing ? 93 : 89);
            y = 34 + (y - 34) * 0.45;
            sprint = true;
          }
          if (gkOwn) {
            [x, y] = this.goalKickSpot(b, gkShort, oppLine, x, y);
            x += b.ox * 0.4;
            y += b.oy * 0.4;
          }
        } else {
          // bertahan: tiga lini bergeser bersama
          const def = isDef(slot);
          const mid = isCentralMid(slot) || isWideMid(slot);
          const rk = b.rk;
          if (def) {
            const fb = isFB(slot);
            if (fb && rk.wideCover > 0) {
              // jaga sayap: tetap melebar sedikit di belakang garis, menjaga pemain sayap lawan
              x = line - 0.5;
              y = 34 + (by - 34) * 0.95 + (bfy - 34) * 0.18;
            } else {
              // cover & libero berdiri sedikit di belakang garis untuk menyapu bola terobosan
              x = line + (fb ? 1 : Math.min(0, rk.step));
              // (v24 empat bek rapat: jarak bek sayap ke bek tengah ~10 m, bergeser bersama ke sisi bola)
              y = 34 + (by - 34) * (fb ? (TUNE.back4 > 0 ? 0.64 : 0.78) : 0.62) + (bfy - 34) * 0.32;
            }
          } else if (mid) {
            if (rk.screen > 0) {
              // menutup jalur: tetap di tengah di depan lini belakang, bergeser ke sisi bola
              x = line + (isHold(slot) ? 8 : slot === 'AM' ? 14 : 10) - (rk.back - 1) * 6;
              y = 34 + (by - 34) * 0.45 + (bfy - 34) * 0.45;
            } else {
              x = line + (isHold(slot) ? 9 : slot === 'AM' ? 16 : 12) - (rk.back - 1) * 6;
              y = 34 + (by - 34) * 0.72 + (bfy - 34) * 0.4;
            }
            // v37 RL: jarak ke lini belakang (rapat / renggang) dan geser ke sisi bola, sebesar kecerdasan bertahan
            const [mp, ml] = this.dpol(b);
            if (ml > 0) {
              x -= ml * mp.dComp;
              y += (bfy - 34) * ml * mp.dShift;
            }
            // tetap di depan: gelandang sayap / gelandang serang menunggu serangan balik
            if (rk.outlet > 0) {
              x = Math.max(x, line + 22);
              if (isWideMid(slot)) y = 34 + (by - 34) * 0.95;
            }
          } else {
            // penyerang yang malas bertahan (poacher, enganche) tetap di depan menunggu serangan balik
            x = Math.min(line + (isST(slot) ? 30 : 24) - (rk.back - 1) * 12, 64 + 6 * eng + (1 - rk.back) * 10);
            y = 34 + (by - 34) * 0.78 + (bfy - 34) * 0.3;
            if (rk.screen > 0) {
              // membayangi gelandang bertahan lawan: sedikit lebih dalam dan di tengah
              x = Math.min(x, line + 25);
              y = 34 + (by - 34) * 0.5 + (bfy - 34) * 0.3;
            }
            if (rk.outlet > 0) {
              x = Math.max(x, 58);
              if (isWing(slot)) y = 34 + (by - 34) * 0.95;
            }
          }
          if (gkOpp) {
            // v21 tendangan gawang lawan: penyerang tetap di depan (tidak mundur sejajar gelandang), makin tinggi
            // garis mulai menekan makin dekat ke bek tengah lawan di tepi kotak; gelandang serang di belakangnya
            const w = isWing(slot);
            if (isST(slot)) {
              x = clamp(76 + 5.5 * eng + (rk.press - 1) * 4, 62, 87);
              y = 34 + (by - 34) * 0.7;
            } else if (w) {
              x = clamp(68 + 8 * eng, 50, 85);
              y = 34 + (by - 34) * (eng >= 1 ? 0.7 : 0.95);
            } else if (slot === 'AM') {
              x = clamp(66 + 5 * eng, 54, 78);
              y = 34 + (bfy - 34) * 0.15;
            }
          }
          // v24 menutup jalur umpan (cover shadow): gelandang & penyerang bergeser ke jalur umpan pembawa bola
          // ke lawan terdekat di zonanya
          if (!def && live && !rs) [x, y] = this.laneBlock(b, side, x, y);
          // disiplin posisi: positioning & konsentrasi rendah = sering tidak sejajar; lini belakang yang
          // terorganisasi (teamwork, positioning, konsentrasi) bergerak sebagai satu unit
          const err = wmix((21 - (a.pos + a.con) / 2) / 20, ((22 - (a.pos * 0.6 + a.con * 0.15 + a.tea * 0.25)) / 20) ** 1.5 * 2.8) * famErr;
          x += b.ox * err * (def ? 0.8 * this.lineErr[side] : 1);
          y += b.oy * err;
          // v26 Positioning & Concentration rendah: tertarik ke sisi bola (ball-watching), sisi jauh terbuka
          if (TUNE.drift > 0) [x, y] = this.drift(x, y, bfx, bfy, wmix((a.pos + a.con) / 40, a.pos * 0.05 - 0.15 + a.con * 0.01), !def, wmix(0.12, 0.25));
          const mk = tk?.marking === 'man' ? this.marks.get(b) : undefined;
          if (def && trapOn && !this.trapLate.has(b)) {
            // jebakan offside: maju bersama, tidak mengikuti pelari lawan
            x = line + TUNE.trapStep + b.ox * err * 0.3;
            sprint = true;
          } else if (mk && mk.on && mk.hurt < 0 && this.fx(side, mk.x) < (def ? line + TUNE.manDef : 82)) {
            // man marking: menempel lawan yang dijaga dari sisi gawang sendiri
            const mfx = this.fx(side, mk.x);
            const mfy = this.fy(side, mk.y);
            x = mfx - (TUNE.manGap + (20 - a.mar) * 0.08);
            y = mfy + (34 - mfy) * 0.1;
            sprint = Math.hypot(this.fx(side, b.x) - x, this.fy(side, b.y) - y) > 5;
          } else if (def) {
            const m = this.markAdjust(b, side, line, x, y);
            x = m[0];
            y = m[1];
            sprint = m[2];
            // v17: bek tengah menutup ruang berbahaya yang dikuasai lawan
            if (!isFB(slot) && !sprint) [x, y] = this.coverSpace(b, side, x, y);
          }
          // mengawal mundur: kejar pelari lawan di sisinya sampai ke belakang
          if (rk.track > 0 && !def && !isHold(slot)) {
            const zy = 34 + (by - 34) * 0.85;
            let runner: Body | null = null;
            let rd = 15;
            for (const o of opps) {
              if (o.p.slot === 'GK') continue;
              const ofx = this.fx(side, o.x);
              if (!(o.run > 0 || this.dir(side) * o.vx < -2.5) || ofx > x + 4 || ofx < line - 6) continue;
              const dy = Math.abs(this.fy(side, o.y) - zy);
              if (dy < rd) {
                rd = dy;
                runner = o;
              }
            }
            if (runner) {
              x = this.fx(side, runner.x) - 1.5;
              y = this.fy(side, runner.y) + (34 - this.fy(side, runner.y)) * 0.1;
              sprint = true;
            }
          }
          if (isHold(slot)) {
            const runner = opps.find((o) => o.run > 0 && (isBox(o.p.slot) || o.p.slot === 'AM'));
            if (runner) {
              x = this.fx(side, runner.x) - 2;
              y = this.fy(side, runner.y);
              sprint = true;
            }
          }
        }
        b.tx = this.wx(side, clamp(x, 1, PITCH_W - 1));
        b.ty = this.wy(side, clamp(y, 1, PITCH_H - 1));
        // lari kembali ke posisi: bek tidak boleh tertinggal (mis. setelah sepak pojok), pemain lain
        // sprint kalau jauh dari posisinya, makin rajin (work rate) makin cepat kembali
        b.fast = 0;
        if (!sprint && slot !== 'GK') {
          const far = Math.hypot(b.x - b.tx, b.y - b.ty);
          const backLine = isDef(slot) || b.p.role === 'hb';
          const behind = !inPoss && this.fx(side, b.x) > bfx + 3;
          if (backLine) sprint = far > (inPoss ? 12 : behind ? 5 : 7);
          // (v30 bola sudah di belakangnya: pekerja keras lebih cepat sprint pulang)
          else if (!inPoss) sprint = far > (TUNE.roles > 0 && behind ? 6 + (20 - a.wor) * 0.5 : 9 + (20 - a.wor) * 0.6) && (behind || b.rk.back >= 0.9);
          // v21 penyerang yang tertinggal di belakang garis lawan berlari menyusul (Off the Ball: lebih cepat sadar)
          else if (TUNE.pin > 0 && inPoss && (isST(slot) || isWing(slot))) {
            const fxNow = this.fx(side, b.x);
            if (this.fx(side, b.tx) > fxNow + 2) sprint = far > 6 + (20 - a.otb) * 0.4;
            // tertinggal di posisi offside (garis lawan maju): pemain yang cerdas cepat kembali onside
            else if (fxNow > oppLine - 0.2 && fxNow > bfx + 1) sprint = (a.otb + a.ant) / 2 > 6;
          } else if (TUNE.roles > 0 && inPoss && (isCentralMid(slot) || isWideMid(slot)) && b.energy > 0.5) {
            // v30 gelandang menyusul serangan (jembatan antar lini): yang tertinggal jauh di belakang posisinya sprint
            // naik, makin tinggi Work Rate makin cepat
            if (this.fx(side, b.tx) > this.fx(side, b.x) + 4) sprint = far > 7 + (20 - a.wor) * 0.5;
          }
          // v38 lari ke posisi sesuai kebutuhan: makin jauh makin cepat (lari kecil -> lari cepat), sprint penuh hanya
          // kalau bola sudah melewatinya saat bertahan, atau saat serangan balik
          if (TUNE.urge > 0 && sprint && !(behind && bfx < 62) && !(inPoss && this.counterPhase(side))) {
            sprint = false;
            b.fast = clamp(0.46 + a.wor * 0.011 + (far - 5) * 0.018, 0.55, 0.92);
          }
        }
        b.sprint = sprint;
      }
    }
    if (live) this.activeRoles();
    if (live && !this.restart) for (const side of [0, 1] as const) this.aiRoles(side);
    if (live && !this.restart) for (const side of [0, 1] as const) this.aiBackUnit(side);
    this.setPieceShape();
  }

  /**
   * v27 menahan serangan balik: kalau lawan baru merebut bola (< 6 detik) dan pembela di sisi gawang tidak lebih banyak
   * dari penyerang lawan di sekitar bola, penekan pertama menahan 3,5 m di depan pembawa bola (tidak menerjang) supaya
   * rekannya sempat kembali. Hasil: jarak tahan (m), atau 0 kalau tidak perlu menahan. side = tim yang bertahan
   */
  private aiDelay(side: 0 | 1, owner: Body): number {
    if (TUNE.delay <= 0 || this.t - this.wonAt[owner.side] > 6) return 0;
    const ofx = this.fx(side, owner.x);
    if (ofx > 60) return 0;
    let defs = 0;
    for (const d of this.onPitch[side]) if (d.p.slot !== 'GK' && this.fx(side, d.x) < ofx) defs++;
    let atts = 0;
    for (const o of this.onPitch[owner.side]) if (o.p.slot !== 'GK' && this.fx(side, o.x) < ofx + 6 && Math.hypot(o.x - owner.x, o.y - owner.y) < 30) atts++;
    return defs <= atts + 1 ? 3.5 * TUNE.delay : 0;
  }

  /** v30 penekan pertama & kedua yang dipilih activeRoles (tidak diubah oleh tugas posisi) */
  private pressers: Body[] = [];
  /** v30 pemain yang terakhir kehilangan kontrol bola (bola liar) dan sampai kapan ia harus menguasai bola lagi */
  private looseBy: { b: Body; t: number } | null = null;
  private regather: { b: Body; until: number } | null = null;

  /**
   * v30 tugas per posisi di atas struktur dasar. Work Rate & Teamwork menentukan seberapa rajin.
   * - Tanpa bola: winger turun sejajar gelandang dan menjaga bek sayap lawan di sisinya saat bola di separuh lapangan
   *   sendiri (kecuali peran outlet); gelandang tengah jadi bek tambahan di depan lini belakang saat bola di sepertiga
   *   akhir sendiri; striker menekan dari belakang pembawa bola yang baru melewatinya di tengah lapangan.
   * - Dengan bola: full back / wing back overlap melewati winger di sisinya kalau taktik menginginkannya (instruksi
   *   overlap, tugas menyerang, wing back, winger yang masuk ke dalam) dan tenaganya masih cukup.
   */
  /**
   * v31 bantu menekan: pembawa bola sudah ditempel satu pemain, rekan di dekatnya yang tidak sedang menjaga siapa-siapa
   * ikut mengepung dari sisinya sendiri (menutup jalan keluar). Zonal: siapa pun yang bebas di zonanya (lawan di dekatnya
   * sudah dijaga rekan lain); man marking: hanya yang lawan jagaannya jauh dari bola. Teamwork, Decisions, Anticipation
   * dan Work Rate menentukan siapa yang membaca situasinya. Bek tengah hanya ikut di depan kotak sendiri.
   */
  private aiHelp(side: 0 | 1, o: Body, team: Body[]) {
    const p0 = this.pressers[0];
    if (!p0 || p0.side !== side || Math.hypot(p0.x - o.x, p0.y - o.y) > 4) return;
    const bfx = this.fx(side, o.x);
    const man = this.tk[side]?.marking === 'man';
    const opps = this.opponents(side).filter((q) => q !== o && q.p.slot !== 'GK');
    const cand: [Body, number][] = [];
    for (const b of team) {
      if (b.p.slot === 'GK' || b.leaving || b.entering || b.hurt >= 0 || this.pressers.includes(b)) continue;
      const d = Math.hypot(b.x - o.x, b.y - o.y);
      const [hp, hl] = this.dpol(b);
      if (d > 13 * clamp(1 + hl * hp.dHelp, 0.5, 1.8) || (isCB(b.p.slot) && bfx > 28)) continue;
      let busy = false;
      if (man) {
        const mk = this.marks.get(b);
        busy = !!mk && mk.on && Math.hypot(mk.x - o.x, mk.y - o.y) < 16;
      } else {
        for (const q of opps) {
          const dq = Math.hypot(q.x - b.x, q.y - b.y);
          if (dq >= 5 || this.fx(side, q.x) > bfx + 8) continue;
          if (!team.some((t) => t !== b && t !== p0 && Math.hypot(t.x - q.x, t.y - q.y) < dq - 0.5)) {
            busy = true;
            break;
          }
        }
      }
      if (busy) continue;
      const a = b.p.a;
      const read = (a.tea + a.dec + a.ant) / 3 + (a.wor - 10) * 0.3;
      if (read < 8) continue;
      cand.push([b, d - read * 0.25]);
    }
    if (!cand.length) return;
    cand.sort((p, q) => p[1] - q[1]);
    const tk = this.tk[side];
    const max = (tk && tk.press > 0) || this.counterPressing(side) ? 2 : 1;
    const n = Math.max(0, max - (this.pressers.length - 1));
    for (const [b] of cand.slice(0, n)) {
      const d = Math.hypot(b.x - o.x, b.y - o.y) || 1;
      const gap = Math.min(1.6 * TUNE.help, d);
      b.tx = o.x + o.vx * 0.3 + ((b.x - o.x) / d) * gap;
      b.ty = o.y + o.vy * 0.3 + ((b.y - o.y) / d) * gap;
      b.sprint = b.p.a.wor >= 9 || d > 6;
      b.think = Math.max(b.think, 0.1);
      this.helpers.push(b);
    }
  }

  private helpers: Body[] = [];

  private aiRoles(side: 0 | 1) {
    const f0 = this.focus;
    if (side === 0) this.helpers = [];
    if (TUNE.roles <= 0 || !f0) return;
    const o = f0.b;
    const team = this.mates(side);
    const wf = (b: Body) => clamp(((b.p.a.wor + b.p.a.tea) / 2 - 4) / 10, 0.15, 1) * TUNE.roles;
    const tfx = (b: Body) => this.fx(side, b.tx);
    const tfy = (b: Body) => this.fy(side, b.ty);
    const set = (b: Body, x: number, y: number) => {
      b.tx = this.wx(side, clamp(x, 1, PITCH_W - 1));
      b.ty = this.wy(side, clamp(y, 1, PITCH_H - 1));
    };
    const bfx = this.fx(side, f0.x);
    const bfy = this.fy(side, f0.y);
    const wide = (b: Body) => isWing(b.p.slot) || isWideMid(b.p.slot);
    if (o.side !== side) {
      const line = this.defLine(side, false);
      let midX = 0;
      let nm = 0;
      for (const b of team) {
        if (!isCentralMid(b.p.slot)) continue;
        midX += tfx(b);
        nm++;
      }
      midX = nm ? midX / nm : line + 12;
      const opps = this.opponents(side);
      for (const b of team) {
        if (b.p.slot === 'GK' || b.leaving || b.entering || this.pressers.includes(b)) continue;
        const w = wf(b);
        if (wide(b) && b.rk.outlet <= 0 && (bfx < 55 || (bfx < 62 && b.p.a.wor >= 12))) {
          // winger turun membantu bertahan: sejajar gelandang, menjaga bek sayap lawan yang naik di sisinya
          const my = tfy(b) < 34 ? -1 : 1;
          let fb: Body | null = null;
          let fd = 20;
          for (const q of opps) {
            if (!isFB(q.p.slot) || Math.sign(this.fy(side, q.y) - 34) !== my) continue;
            const qx = this.fx(side, q.x);
            const d = Math.abs(qx - tfx(b));
            if (qx < tfx(b) + 6 && d < fd) {
              fd = d;
              fb = q;
            }
          }
          let nx = Math.min(tfx(b), midX + 3);
          let ny = tfy(b);
          if (fb) {
            const qy = this.fy(side, fb.y);
            nx = Math.min(nx, this.fx(side, fb.x) + 1.5);
            ny = qy + (34 - qy) * 0.15;
          }
          nx = Math.max(nx, line + 3);
          set(b, tfx(b) + (nx - tfx(b)) * w, tfy(b) + (ny - tfy(b)) * w);
          // lari balik: pekerja keras langsung sprint, yang malas baru sprint kalau sudah jauh tertinggal
          if (b.p.a.wor >= 8 && this.fx(side, b.x) > nx + 3 + (20 - b.p.a.wor) * 0.45) b.sprint = true;
        } else if (isCentralMid(b.p.slot) && b.p.slot !== 'AM' && bfx < 35) {
          // gelandang jadi bek tambahan: turun tepat di depan lini belakang dan menutup ruang cutback di sisi bola
          const nx = Math.min(tfx(b), line + 5);
          const ny = tfy(b) + (clamp(bfy, 20, 48) - tfy(b)) * 0.3;
          set(b, tfx(b) + (nx - tfx(b)) * w, tfy(b) + (ny - tfy(b)) * w);
        } else if (isST(b.p.slot) && bfx > 25 && bfx < 75) {
          // striker menekan dari belakang pembawa bola yang baru melewatinya (memotong umpan balik), sesuai Work Rate
          const sx = this.fx(side, b.x);
          if (sx > bfx && Math.hypot(b.x - f0.x, b.y - f0.y) < 14 && b.p.a.wor + b.rk.press * 4 > 13) {
            set(b, bfx + 1.8, bfy);
            b.sprint = b.p.a.wor > 12;
          }
        }
      }
      if (TUNE.help > 0 && this.owner) this.aiHelp(side, o, team);
      return;
    }
    // dengan bola: gelandang tengah paling bertahan jadi jembatan - opsi umpan aman di belakang / samping pembawa bola
    // (jalur umpan terbuka), supaya serangan bisa dialirkan ulang
    if (o.p.slot !== 'GK' && bfx > 30 && bfx < 88 && this.t - this.wonAt[side] > 1.5) {
      const dutyRank = (b: Body) => {
        const d = b.p.duty === 'Au' ? (b.autoDuty ?? 'Su') : b.p.duty;
        return d === 'De' ? 0 : d === 'Su' ? 1 : 2;
      };
      let bridge: Body | null = null;
      for (const b of team) {
        if (b === o || !isCentralMid(b.p.slot) || b.p.slot === 'AM' || b.run > 0 || b.leaving || b.entering) continue;
        if (!bridge || dutyRank(b) < dutyRank(bridge) || (dutyRank(b) === dutyRank(bridge) && tfx(b) < tfx(bridge))) bridge = b;
      }
      const cx = bridge ? this.fx(side, bridge.x) : 0;
      const cy = bridge ? this.fy(side, bridge.y) : 0;
      if (bridge && !isCentralMid(o.p.slot) && cx < bfx + 4) {
        // naik mendekat sampai 8-16 m di belakang pembawa bola (gelandang bertahan paling dalam), tidak lebih dari 12 m ke
        // samping, lalu bergeser beberapa meter sampai jalur umpannya terbuka
        const opps = this.opponents(side);
        const a = bridge.p.a;
        const depth = [16, 12, 9][dutyRank(bridge)];
        const x = clamp(cx, bfx - depth, bfx - 6);
        const y0 = clamp(cy, bfy - 12, bfy + 12);
        const toMid = y0 > 34 ? -1 : 1;
        let best: [number, number] | null = null;
        for (const dy of [0, 4 * toMid, -4 * toMid, 8 * toMid, -8 * toMid, 12 * toMid]) {
          const yy = clamp(y0 + dy, 4, 64);
          if (this.laneOpen(f0.x, f0.y, this.wx(side, x), this.wy(side, yy), opps)) {
            best = [x, yy];
            break;
          }
        }
        if (best) {
          const w = clamp(((a.tea + a.dec + a.ant) / 3 - 4) / 10, 0.2, 1) * TUNE.roles;
          set(bridge, tfx(bridge) + (best[0] - tfx(bridge)) * w, tfy(bridge) + (best[1] - tfy(bridge)) * w);
          if (Math.hypot(this.fx(side, bridge.x) - best[0], this.fy(side, bridge.y) - best[1]) > 9 && a.wor >= 10) bridge.sprint = true;
        }
      }
    }
    // dengan bola: full back overlap
    if (bfx < 55 || this.t - this.wonAt[side] < 3) return;
    const tk = this.tk[side];
    for (const b of team) {
      if (!isFB(b.p.slot) || b.energy < 0.45 || b.p.role === 'ifb' || b.p.role === 'iwb' || b === o) continue;
      const my = this.fy(side, b.y) < 34 ? -1 : 1;
      if (Math.sign(bfy - 34) !== my || Math.abs(bfy - 34) < 8) continue;
      const wing = team.find((q) => wide(q) && Math.sign(this.fy(side, q.y) - 34) === my);
      const inside = wing ? Math.abs(this.fy(side, wing.y) - 34) < 20 || wing.rk.cutIn >= 0.4 : false;
      const want =
        (tk?.overlap ? 0.6 : 0) + (b.p.duty === 'At' ? 0.4 : b.p.duty === 'Su' ? 0.15 : 0) + (isWB(b.p.slot) ? 0.3 : 0) + (inside ? 0.3 : 0) +
        (b.p.a.otb + b.p.a.wor - 20) * 0.015;
      if (want < 0.5) continue;
      const ref = wing ?? o;
      const nx = Math.max(tfx(b), Math.min(this.fx(side, ref.x) + 6, this.offsideLine(side) - 1));
      set(b, tfx(b) + (nx - tfx(b)) * Math.min(1, want), tfy(b) + (34 + my * 30 - tfy(b)) * 0.7);
      if (this.fx(side, b.x) < nx - 6) b.sprint = true;
    }
  }

  /**
   * v27 lini belakang sebagai satu unit saat lawan menguasai bola (cover & balance):
   * - hanya satu bek tengah yang keluar dari garis (menekan > mengejar pelari > stopper maju); bek lain yang disiplin
   *   (Positioning, Decisions, Teamwork) tetap di garis, yang tidak disiplin tetap ikut keluar
   * - kalau satu bek mengejar pelari ke belakang, rekannya ikut turun (tidak ada gunanya garis tetap tinggi)
   * - celah yang ditinggalkan ditutup: jarak antar bek dijaga rapat dari sisi bola, bek sisi jauh merapat ke tengah
   * Lini yang terorganisasi (Positioning, Teamwork, Concentration, aba-aba kiper) lebih rapat dan lebih cepat kembali.
   */
  private aiBackUnit(side: 0 | 1) {
    const owner = this.focus;
    if (TUNE.unit <= 0 || !owner || owner.b.side === side) return;
    const back = this.onPitch[side].filter((b) => isDef(b.p.slot) && !b.leaving && !b.entering && b.hurt < 0);
    const cbs = back.filter((b) => isCB(b.p.slot));
    if (cbs.length < 2) return;
    let org = 0;
    for (const b of back) org += (b.p.a.pos + b.p.a.tea + b.p.a.con) / 3;
    org = org / back.length + this.gkCall(side) * 1.5;
    // 0..1: lini yang kacau (rata-rata ~5) longgar, lini yang rapi (~15) rapat
    const wU = clamp((org - 4) / 11, 0.15, 1) * TUNE.unit;
    const tol = TUNE.unitTol + (1 - wU) * 5;
    const gapCB = TUNE.unitGap + (1 - wU) * 8;
    const line = this.defLine(side, false);
    const tfx = (b: Body) => this.fx(side, b.tx);
    const tfy = (b: Body) => this.fy(side, b.ty);
    const moved = new Set<Body>();
    const set = (b: Body, x: number, y: number) => {
      b.tx = this.wx(side, clamp(x, 1, PITCH_W - 1));
      b.ty = this.wy(side, clamp(y, 1, PITCH_H - 1));
      moved.add(b);
    };
    // siapa yang keluar dari garis, dan untuk apa
    const out: [Body, number][] = [];
    for (const b of cbs) {
      const x = tfx(b);
      if (Math.hypot(b.tx - owner.x, b.ty - owner.y) < 3) out.push([b, 3]);
      else if (x < line - tol - Math.max(0, -b.rk.step)) out.push([b, 2]);
      else if (x > line + tol) out.push([b, 1]);
    }
    out.sort((p, q) => q[1] - p[1]);
    const go = out.length ? out[0][0] : null;
    for (let i = 1; i < out.length; i++) {
      const b = out[i][0];
      // mengawal pelari ke belakang garis tetap wajib; yang ditahan hanya bek kedua yang ikut maju.
      // bek yang tidak disiplin tetap ikut maju (dua bek meninggalkan garis)
      if (out[i][1] === 2 || (b.p.a.pos + b.p.a.dec + b.p.a.tea) / 3 < 8) continue;
      set(b, clamp(tfx(b), line - tol - Math.max(0, -b.rk.step), line + tol), tfy(b));
    }
    // satu bek mengejar pelari ke belakang: garis ikut turun mendekatinya
    if (go && out[0][1] === 2) {
      const gx = tfx(go) + 4 + (1 - wU) * 4;
      for (const b of back) if (b !== go && tfx(b) > gx) set(b, gx, tfy(b));
    }
    // jarak antar bek dari sisi bola: bek yang keluar menekan / maju tidak dihitung, rekannya menutup celahnya
    const ballY = this.fy(side, this.refBall(side).y);
    const row = back.filter((b) => b !== go || out[0][1] === 2).sort((p, q) => tfy(p) - tfy(q));
    if (row.length >= 2) {
      let k = 0;
      for (let i = 1; i < row.length; i++) if (Math.abs(tfy(row[i]) - ballY) < Math.abs(tfy(row[k]) - ballY)) k = i;
      const gap = (p: Body, q: Body) => (isCB(p.p.slot) && isCB(q.p.slot) ? gapCB : gapCB + 3);
      for (let i = k + 1; i < row.length; i++) {
        const lim = tfy(row[i - 1]) + gap(row[i - 1], row[i]);
        if (tfy(row[i]) > lim) set(row[i], tfx(row[i]), lim);
      }
      for (let i = k - 1; i >= 0; i--) {
        const lim = tfy(row[i + 1]) - gap(row[i + 1], row[i]);
        if (tfy(row[i]) < lim) set(row[i], tfx(row[i]), lim);
      }
    }
    // bek yang ditarik kembali ke garis: yang tertinggal di depan garis (habis menekan) atau jauh dari tempatnya berlari
    for (const b of moved) {
      if (b === go) continue;
      if (this.fx(side, b.x) > line + tol + 1 || Math.hypot(b.x - b.tx, b.y - b.ty) > 5 + (1 - wU) * 3) b.sprint = true;
    }
  }

  /** Bek: geser ke lawan terdekat di sisinya, kejar lari lawan ke belakang garis (bingkai tim) */
  /** jebakan offside per tim: aktif sampai detik ini, boleh dipicu lagi setelah detik ini, bek yang terlambat */
  private trapUntil: [number, number] = [-1, -1];
  private trapNext: [number, number] = [0, 0];
  private trapLate = new Set<Body>();
  /** jumlah jebakan offside yang dipasang tiap tim */
  traps: [number, number] = [0, 0];
  /** man marking: pemain -> lawan yang dijaga */
  private marks = new Map<Body, Body>();
  private markNext: [number, number] = [0, 0];
  /** pengali kesalahan posisi lini belakang (organisasi: teamwork, positioning, konsentrasi) */
  private lineErr: [number, number] = [1, 1];

  /**
   * Jebakan offside: pembawa bola lawan punya waktu di depan lini belakang dan ada pelari di dekat garis.
   * Lini belakang maju bersama; bek dengan teamwork, konsentrasi & antisipasi rendah bisa terlambat
   * (dan malah membuat pelari lawan onside).
   */
  /** v21 jarak penyerang dari garis offside lawan: Off the Ball & Anticipation 20 = 0,8 m, 10 = 2,1 m, 5 = 2,75 m */
  private pinGap(a: EAttrs): number {
    return clamp(0.8 + (20 - a.otb) * 0.1 + (20 - a.ant) * 0.03, 0.8, 3.5);
  }

  /** v21 tendangan gawang pendek: instruksi pelatih "bagi bola ke bek tengah" dan/atau sweeper keeper */
  private shortGoalKick(side: 0 | 1): boolean {
    const tk = this.tk[side];
    const gk = this.keeper(side);
    return (gk?.p.role === 'sk' ? 1 : 0) + (tk ? (tk.gkShort ? 1 : -0.5) : 0) > 0;
  }

  /**
   * v21 posisi saat tendangan gawang sendiri (bingkai tim). Pendek: bek tengah melebar ke sudut kotak, bek sayap
   * tinggi & lebar, gelandang bertahan di depan kotak, sayap & penyerang menahan garis lawan (meregangkan lawan).
   * Panjang: tim naik mengerumuni zona jatuhnya bola di sekitar penyerang untuk memenangi bola kedua.
   */
  private goalKickSpot(b: Body, short: boolean, oppLine: number, x: number, y: number): [number, number] {
    const slot = b.p.slot;
    const [, by] = this.baseOf(b);
    const s = Math.sign(by - 34) || 1;
    if (slot === 'CB') return short ? [12, 34] : [17, 34];
    if (isCB(slot)) return short ? [6.5, 34 + s * 15] : [16, 34 + s * 11];
    if (isWB(slot)) return short ? [30, 34 + s * 30] : [40, 34 + s * 29];
    if (isFB(slot)) return short ? [22, 34 + s * 29] : [32, 34 + s * 27];
    if (isHold(slot)) return short ? [19, 34 + (slot === 'CM' ? 0 : s * 6)] : [40, 34 + (slot === 'CM' ? 0 : s * 7)];
    if (isBox(slot)) return short ? [34, 34 + s * 13] : [48, 34 + s * 11];
    if (slot === 'AM') return short ? [44, 34] : [54, 34];
    if (isWideMid(slot)) return short ? [44, 34 + s * 30] : [Math.min(oppLine - 3, 56), 34 + s * 24];
    if (isWing(slot)) return short ? [Math.min(oppLine - 1.5, 56), 34 + s * 31] : [Math.min(oppLine - 2, 60), 34 + s * 22];
    return [x, y];
  }

  /** v18 komunikasi kiper: -1..1 (Communication 1 = -0,9, 10 = 0, 20 = 1) */
  private gkCall(side: 0 | 1): number {
    const gk = this.keeper(side);
    return gk ? clamp((gk.p.a.com - 10) / 10, -1, 1) : -0.5;
  }

  private offsideTrap(side: 0 | 1, line: number, team: Body[], opps: Body[]): boolean {
    if (this.t < this.trapUntil[side]) return true;
    const o = this.owner;
    if (!o || o.side === side || this.t < this.trapNext[side] || this.restart || this.dead) return false;
    const ofx = this.fx(side, o.x);
    if (ofx < line + 10 || ofx > line + 40) return false;
    const [, pd] = this.nearest(team, o.x, o.y);
    if (pd < 2.5) return false;
    if (!opps.some((r) => r !== o && r.p.slot !== 'GK' && Math.abs(this.fx(side, r.x) - line) < 3)) return false;
    this.trapUntil[side] = this.t + TUNE.trapTime;
    this.trapNext[side] = this.t + 6;
    this.traps[side]++;
    // v18: kiper yang komunikatif meneriakkan aba-aba "maju!", bek lebih jarang terlambat
    const call = this.gkCall(side);
    for (const d of team) {
      if (!isDef(d.p.slot)) continue;
      this.trapLate.delete(d);
      const a = d.p.a;
      if (this.rng.chance(clamp(0.3 - ((a.tea + a.con + a.ant) / 3 - 10) * 0.025 - call * 0.1, 0.03, 0.5))) this.trapLate.add(d);
      else d.think = 0;
    }
    return true;
  }

  /** Man marking: tiap pemain (kecuali penyerang, pemain yang tetap di depan, dan bek penyapu) menjaga satu lawan */
  private assignMarks(side: 0 | 1, team: Body[], opps: Body[]) {
    this.markNext[side] = this.t + 3;
    const markers = team.filter((b) => b.p.slot !== 'GK' && !isST(b.p.slot) && b.rk.outlet === 0 && !(isCB(b.p.slot) && b.rk.step < 0));
    const taken = new Set<Body>();
    const free = new Set(markers);
    // pasangan lama tetap dipertahankan selama masih masuk akal
    for (const m of markers) {
      const t = this.marks.get(m);
      if (t && t.on && t.hurt < 0 && !taken.has(t) && Math.hypot(t.x - m.x, t.y - m.y) < 25 && this.fx(side, t.x) < 78) {
        taken.add(t);
        free.delete(m);
      } else this.marks.delete(m);
    }
    // lawan yang paling dekat ke gawang sendiri dijaga dulu; bek tengah lawan yang jauh di belakang tidak
    const targets = opps.filter((o) => o.p.slot !== 'GK' && !taken.has(o) && this.fx(side, o.x) < 78).sort((p, q) => this.fx(side, p.x) - this.fx(side, q.x));
    for (const t of targets) {
      let best: Body | null = null;
      let bd = 28;
      for (const m of free) {
        const d = Math.hypot(t.x - m.x, t.y - m.y);
        if (d < bd) {
          bd = d;
          best = m;
        }
      }
      if (best) {
        this.marks.set(best, t);
        free.delete(best);
      }
    }
  }

  private markAdjust(b: Body, side: 0 | 1, line: number, x: number, y: number): [number, number, boolean] {
    const a = b.p.a;
    const step = isCB(b.p.slot) ? b.rk.step : 0;
    // stopper juga menjaga penyerang yang turun ke depan garis (sampai ~13 m)
    const ahead = step > 0 ? 4 + step * (TUNE.unit > 0 && TUNE.unitPress > 0 ? 2 : 3) : 4;
    let bestD = 13;
    let att: Body | null = null;
    for (const o of this.opponents(side)) {
      if (o.p.slot === 'GK') continue;
      const ox = this.fx(side, o.x);
      const dy = Math.abs(this.fy(side, o.y) - y);
      if (ox < line + ahead && dy < bestD) {
        bestD = dy;
        att = o;
      }
    }
    if (!att) return [x, y, false];
    const ox = this.fx(side, att.x);
    const oy = this.fy(side, att.y);
    // cover menjaga ruang: tidak terlalu terpancing mengikuti lawan ke samping
    const [mp, ml] = this.dpol(b);
    const ny = y + (oy - y) * (0.25 + a.mar * 0.025) * (step < 0 ? 0.6 : 1) * clamp(1 + ml * mp.dMarkY, 0, 1.3);
    // lawan sudah lolos ke belakang garis: kejar dan tetap di sisi gawang
    // (v24: penyerang yang hanya berdiri di belakang garis saat bola masih jauh dan pembawa bola ditekan tidak diikuti
    // mundur: garis tetap naik, penyerang itu tertinggal offside)
    if (ox < line - 1) {
      const bfx = this.fx(side, this.refBall(side).x);
      const still = att.run <= 0 && this.dir(side) * att.vx > -2.5;
      if (TUNE.stepUp > 0 && still && bfx > 45 && bfx - line > 18 && this.carrierPressed(side)) return [x, ny, false];
      // v29 penyerang yang berdiri offside (tidak ada rekan kita yang lebih dalam darinya, bola masih di depan) tidak
      // diikuti mundur: garis tetap dan dia tertinggal offside, umpan ke sana = offside. Baru dikejar kalau dia onside
      // (garis sudah pecah), bola sudah dioper ke arahnya, atau dia membawa bola. Bek yang membaca permainan
      // (Positioning, Anticipation, Decisions) lebih yakin menahan garis.
      if (TUNE.holdLine > 0 && this.pass?.to !== att && this.owner !== att && ox < bfx - 1) {
        let onside = false;
        for (const m of this.mates(side)) {
          if (m === b || m.p.slot === 'GK' || m.hurt >= 0) continue;
          if (this.fx(side, m.x) < ox + 0.3) {
            onside = true;
            break;
          }
        }
        const sure = clamp(0.35 + (a.pos + a.ant + a.dec) / 45, 0, 1) * TUNE.holdLine;
        if (!onside && (b.ox + 2) / 4 < sure) return [x, ny, false];
      }
      return [Math.max(1, ox - 1.5), ny, true];
    }
    // stopper: keluar dari garis menempel penyerang yang turun menjemput bola (tetap di sisi gawang)
    if (step > 0 && ox > line + 1.5) return [Math.max(x, ox - 1.6), y + (oy - y) * 0.85, ox - x > 6];
    // v38 Marking: di sepertiga sendiri bek menempel lawan di zonanya dari sisi gawang (tidak hanya menjaga garis)
    if (TUNE.wt > 0 && this.fx(side, this.refBall(side).x) < 40 && bestD < 8) {
      const w = clamp((a.mar - 6) / 14, 0, 1) * 0.65 * TUNE.wt;
      return [x + (Math.min(ox - 1.1, line + ahead) - x) * w, ny + (oy + (34 - oy) * 0.06 - ny) * w, false];
    }
    return [x, ny, false];
  }

  /** Titik kiper: di garis antara bola dan tengah gawang, maju menyapu kalau garis pertahanan tinggi */
  /** Titik ideal kiper (bingkai tim): di garis antara bola dan tengah gawang */
  gkSpot(b: Body, line: number, ahead = 0): [number, number] {
    const side = b.side;
    const bfx = this.fx(side, clamp(this.ball.x + this.ball.vx * ahead, 0, PITCH_W));
    const bfy = this.fy(side, clamp(this.ball.y + this.ball.vy * ahead, 0, PITCH_H));
    const dist = Math.hypot(bfx, bfy - 34) || 1;
    let depth = clamp(1 + dist * 0.045, 1, 5.5);
    // sweeper keeper berdiri lebih tinggi di belakang garis pertahanan, tapi hanya saat bola jauh; makin dekat
    // bola, makin dekat ke gawang (tugas utama kiper tetap menjaga gawang). Kiper klasik tetap dekat gawang.
    const sk = b.p.role === 'sk';
    const far = clamp((dist - (sk ? 38 : 50)) / 22, 0, 1);
    if (far > 0) {
      const duty = b.p.duty === 'At' ? 2.5 : b.p.duty === 'De' ? -1.5 : 0.5;
      const maxD = sk ? 7 + duty + b.p.a.rus * 0.15 : 3.5 + b.p.a.rus * 0.1;
      const want = clamp(line - (sk ? 11 : 14), depth, maxD);
      depth += (want - depth) * far;
    }
    // v18: berdiri di garis bagi sudut antara bola dan kedua tiang (bukan garis ke tengah gawang): saat bola
    // di sisi lapangan, kiper bergeser ke tiang dekat tanpa membuka tiang jauh (bergerak di busur depan gawang)
    const u1x = -bfx;
    const u1y = 34 - GOAL_HALF - bfy;
    const u2y = 34 + GOAL_HALF - bfy;
    const l1 = Math.hypot(u1x, u1y) || 1;
    const l2 = Math.hypot(u1x, u2y) || 1;
    const bx = u1x / l1 + u1x / l2;
    const by = u1y / l1 + u2y / l2;
    const gy = bx < -1e-6 ? clamp(bfy + (-bfx / bx) * by, 34 - GOAL_HALF, 34 + GOAL_HALF) : 34;
    const dl = Math.hypot(bfx, bfy - gy) || 1;
    return [(bfx / dl) * depth, gy + ((bfy - gy) / dl) * depth];
  }

  /** Peran aktif tiap langkah: pembawa bola ditekan, bola lepas dikejar, penerima umpan menjemput */
  private activeRoles() {
    const owner = this.owner;
    this.pressers = [];
    if (owner) {
      const def = (1 - owner.side) as 0 | 1;
      const team = this.mates(def);
      // penekan pertama: yang paling cepat sampai, pekerja keras lebih sering maju
      let best: Body | null = null;
      let bt = Infinity;
      let second: Body | null = null;
      let st = Infinity;
      const ofx = this.fx(def, owner.x);
      const ofy = this.fy(def, owner.y);
      const dline = this.defLine(def, false);
      for (const b of team) {
        if (b.p.slot === 'GK') continue;
        let tt = Math.hypot(b.x - owner.x, b.y - owner.y) / vmaxOf(b) - b.p.a.wor * 0.03 - (b.rk.press - 1) * 0.35;
        // pemain lini belakang hanya keluar menekan di zonanya sendiri; jauh di depan, gelandang yang menekan
        if (isDef(b.p.slot) || b.p.role === 'hb') {
          const [, by] = this.baseOf(b);
          // stopper keluar menekan lebih jauh dari garis; cover & libero jarang meninggalkan garis
          const step = isCB(b.p.slot) ? b.rk.step : 0;
          // (v27 lini sebagai unit: bek tengah hanya keluar menekan dekat garisnya, dan gelandang yang hampir sama cepat
          // sampai didahulukan supaya garis tidak bolong)
          const unit = TUNE.unit > 0 && TUNE.unitPress > 0 && isCB(b.p.slot);
          const zone =
            ofx < dline + (unit ? 7 + step * 2 : 11 + step * 3) && Math.abs(ofy - (34 + (by - 34) * 0.8)) < (isFB(b.p.slot) ? 17 : 13);
          if (!zone && ofx > 22) tt += 2.5;
          tt -= step * 0.08;
          if (unit) tt += 0.4;
        }
        if (tt < bt) {
          second = best;
          st = bt;
          best = b;
          bt = tt;
        } else if (tt < st) {
          second = b;
          st = tt;
        }
      }
      const k = this.k[def];
      // tim yang bertahan dalam tidak menekan tinggi: menunggu di depan pembawa bola
      const tkd = this.tk[def];
      const cpress = this.counterPressing(def);
      // garis mulai menekan dari taktik pelatih; counter-press: langsung memburu bola di mana pun
      const engage = tkd ? 72 + 12 * tkd.engage : 50 + 50 * k.press;
      // tiap pemain punya pemicu menekan sendiri: peran penekan, work rate, dan agresi membuatnya menekan lebih tinggi
      // (v30 striker = lini pertama pressing: striker pekerja keras menekan bek lawan lebih tinggi, yang malas menunggu)
      // (v34 kebijakan RL: pemain cerdas menekan lebih tinggi / lebih rendah sesuai hasil latihan)
      const deepFor = (b: Body) =>
        !cpress &&
        this.fx(def, owner.x) >
          engage + (b.rk.press - 1) * 14 + (b.p.a.wor - 10) * wmix(0.9, 0.4) + (b.p.a.agg - 10) * 0.3 + (isST(b.p.slot) ? TUNE.roles * (4 + (b.p.a.wor - 10) * wmix(1.0, 0.5)) : 0) +
            this.dpol(b)[1] * this.dpol(b)[0].dHigh;
      // v26 pemicu pressing: penekan yang membaca situasi menutup walaupun timnya bertahan dalam
      const deep = best ? deepFor(best) && this.aiTrigger(best, owner) < 0.5 : true;
      if (best) {
        const gx = this.wx(def, 0);
        const d = Math.hypot(gx - owner.x, 34 - owner.y) || 1;
        // tekan dari sisi gawang sendiri, berhenti sedikit di depan pembawa bola
        // v27 diserang balik dengan jumlah pemain kalah: tahan (jockey) 3,5 m di depan, tunggu rekan kembali
        const hold = this.aiDelay(def, owner);
        const [bp, bl] = this.dpol(best);
        const gap = hold > 0 ? hold : deep ? 7 : clamp(0.8 + bl * bp.dGap, 0.5, 4);
        best.tx = owner.x + owner.vx * 0.3 + ((gx - owner.x) / d) * gap;
        // (v26 dari sisi dalam: menggiring pembawa bola di sayap ke garis samping)
        best.ty = owner.y + owner.vy * 0.3 + ((34 - owner.y) / d) * gap + this.aiShowWide(best, owner);
        best.sprint = !deep || hold > 0;
        best.think = Math.max(best.think, 0.1);
        this.pressers.push(best);
      }
      // penekan kedua: pekerja keras, atau selalu kalau timnya gegenpress
      const keen = second ? cpress || k.press > 1.3 || second.rk.press > 1.3 || second.p.a.wor + second.p.a.tea > 22 / (k.press * second.rk.press) : false;
      const keen2 = second ? (keen ? 1 : 0) + this.dpol(second)[1] * this.dpol(second)[0].d2 > 0.5 : false;
      if (second && !deepFor(second) && keen2 && !isDef(second.p.slot)) {
        const gx = this.wx(def, 0);
        second.tx = (owner.x * 2 + gx) / 3;
        second.ty = (owner.y * 2 + 34) / 3;
        second.sprint = second.p.a.wor > 12;
        this.pressers.push(second);
      }
      // kiper: menutup sudut saat lawan lolos sendirian di kotak
      const gk = this.keeper(def);
      if (gk && this.inBox(def, owner.x, owner.y)) {
        const gx = this.wx(def, 0);
        const d = Math.hypot(gx - owner.x, 34 - owner.y);
        if (d < 15) {
          const out = clamp(d - 2.5 - (20 - gk.p.a.ono) * 0.1, 1, 9) / d;
          gk.tx = gx + (owner.x - gx) * out;
          gk.ty = 34 + (owner.y - 34) * out;
          gk.sprint = true;
        }
      }
      return;
    }
    if (this.shot) {
      // kiper terjun ke garis tembakan
      const s = this.shot;
      const gk = this.keeper((1 - s.by.side) as 0 | 1);
      if (gk && gk.dive > 0 && gk.think <= 0) {
        const b = this.ball;
        const tt = Math.abs(s.gkX - b.x) / (Math.abs(b.vx) || 1);
        gk.tx = s.gkX;
        gk.ty = s.diveY ?? clamp(b.y + b.vy * tt, 30, 38);
        gk.sprint = true;
      }
      return;
    }
    // bola lepas atau umpan di udara
    this.predict();
    const pass = this.pass;
    const p10 = this.traj[Math.min(10, this.traj.length - 1)];
    // tiap tim: pemain lapangan tercepat dan kiper (kalau boleh keluar) dinilai terpisah
    type Reach = { b: Body; r: [number, number, number]; tt: number };
    const field: (Reach | null)[] = [null, null];
    const keep: (Reach | null)[] = [null, null];
    for (const side of [0, 1] as const) {
      const dline = this.defLine(side, this.poss === side);
      for (const b of this.mates(side)) {
        let hands = b.p.slot === 'GK';
        let r: [number, number, number] | null = null;
        if (hands && !this.inBox(side, p10.x, p10.y)) {
          // v18: bola (umpan silang) yang baru bisa diraih di dalam kotak: kiper boleh menyambutnya di sana
          const rh = this.reachPoint(b, true);
          if (rh[2] < 99 && this.inBox(side, rh[0], rh[1])) r = rh;
          // sweeper keeper keluar dari kotak hanya untuk bola terobosan di depan kotaknya (bukan ke sayap)
          else if (b.p.role !== 'sk' || this.fx(side, p10.x) > 30 || Math.abs(this.fy(side, p10.y) - 34) > 20 || p10.z > 1.5) continue;
          else hands = false;
        }
        if (pass && b === pass.from && pass.from.side === side) continue;
        // v22 pemain yang sadar dirinya offside tidak mengejar bola
        const op = this.offPos;
        if (op && op.side === side && op.leave.includes(b) && b !== pass?.to) continue;
        r ??= this.reachPoint(b, hands);
        // penerima umpan selalu menjemput bola; bek tidak mengejar bola jauh di depan garisnya
        let tt = pass && b === pass.to ? r[2] - 0.5 : r[2];
        if ((isDef(b.p.slot) || b.p.role === 'hb') && this.fx(side, r[0]) > dline + 18 && b !== pass?.to) tt += 1.2;
        const slot = b.p.slot === 'GK' ? keep : field;
        if (!slot[side] || tt < slot[side]!.tt) slot[side] = { b, r, tt };
      }
    }
    for (const side of [0, 1] as const) {
      let pick = field[side];
      const gk = keep[side];
      // v18 bola atas ke kotak: "bola kiper!" - kiper didahulukan dari rekannya kalau bisa meraihnya;
      // Command of Area membuatnya berani keluar menyambut bola, kiper eksentrik tidak terduga
      const ga = gk?.b.p.a;
      const air = !!gk && (p10.z > 1.5 || !!pass?.cross) && this.inBox(side, gk.r[0], gk.r[1]);
      const claim = ga && air ? (ga.cmd - 10) * TUNE.claimK + (ga.hgt - 188) * 0.006 + (ga.ecc > 10 ? (ga.ecc - 10) * 0.03 * this.rng.float(-0.5, 1) : 0) : 0;
      if (gk && ga && (!pick || gk.tt < pick.tt + (air ? 0.3 + claim * 2 : 0))) {
        // kiper hanya meninggalkan gawang kalau yakin sampai lebih dulu dari lawan; bola dekat gawang selalu diambil
        const other = (1 - side) as 0 | 1;
        const opp = Math.min(field[other]?.tt ?? Infinity, keep[other]?.tt ?? Infinity);
        const dGoal = Math.hypot(this.fx(side, gk.r[0]), this.fy(side, gk.r[1]) - 34);
        const out = !this.inBox(side, gk.r[0], gk.r[1]);
        const margin = dGoal < 6.5 ? -0.4 : (air ? -0.25 : 0.15) + (out ? 0.2 : 0) - (ga.rus - 10) * 0.01 - (ga.dec - 10) * 0.01 - claim;
        if (gk.tt + margin < opp) pick = gk;
      }
      if (pick) {
        pick.b.tx = pick.r[0];
        pick.b.ty = pick.r[1];
        pick.b.sprint = true;
        pick.b.think = Math.max(pick.b.think, 0.1);
      }
    }
    if (TUNE.closing > 0 && pass && !pass.cross && this.focus) this.closeDown(pass, field[1 - pass.from.side]?.b ?? null);
  }

  /**
   * v38 menekan selagi bola berjalan: begitu umpan dilepas, pemain bertahan terdekat dengan penerimanya sudah menutup
   * jarak (dari sisi gawang sendiri), bukan menunggu bola sampai. Hanya kalau ia membaca umpannya (Anticipation, Work
   * Rate) dan bolanya masuk zona menekan timnya.
   */
  private closeDown(pass: Pass, chaser: Body | null) {
    const to = pass.to;
    if (to.p.slot === 'GK') return;
    const def = (1 - pass.from.side) as 0 | 1;
    const tk = this.tk[def];
    const px = this.fx(def, pass.tx);
    const dline = this.defLine(def, false);
    const engage = (tk ? 72 + 12 * tk.engage : 50 + 50 * this.k[def].press) + (this.counterPressing(def) ? 30 : 0);
    let best: Body | null = null;
    let bd = 16;
    for (const b of this.mates(def)) {
      if (b === chaser || b.p.slot === 'GK' || b.leaving || b.entering || b.hurt >= 0) continue;
      if (isDef(b.p.slot) && px > dline + (isCB(b.p.slot) ? 7 : 12)) continue;
      const read = clamp((b.p.a.ant * 0.5 + b.p.a.wor * 0.3 + b.p.a.dec * 0.2 - 4) / 12, 0, 1);
      const d = Math.hypot(b.x - pass.tx, b.y - pass.ty) + (1 - read) * 6;
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    if (!best || px > engage + (best.rk.press - 1) * 14 + (best.p.a.wor - 10) * 0.4) return;
    const gx = this.wx(def, 0) - pass.tx;
    const gy = 34 - pass.ty;
    const L = Math.hypot(gx, gy) || 1;
    best.tx = pass.tx + (gx / L) * 2.2;
    best.ty = pass.ty + (gy / L) * 2.2;
    best.sprint = Math.hypot(best.tx - best.x, best.ty - best.y) > 3;
    best.think = Math.max(best.think, 0.1);
  }

  /** Bola mati: jarak lawan dari bola, pagar tendangan bebas, posisi pojok & penalti */
  private setPieceShape() {
    const r = this.restart ?? this.dead;
    if (!r) return;
    const att = r.side;
    const def = (1 - att) as 0 | 1;
    if (r.kind === 'corner' || (r.kind === 'free' && this.restart?.cross)) this.cornerTargets();
    if (r.kind === 'penalty') {
      const spotX = this.wx(att, PITCH_W - 11);
      for (const b of this.active()) {
        if (b.p.slot === 'GK' && b.side === def) {
          b.tx = this.wx(def, 0.4);
          b.ty = 34;
          continue;
        }
        const f = this.fx(att, b.tx);
        if (f > PITCH_W - BOX_X - 1) b.tx = this.wx(att, PITCH_W - BOX_X - 1.5);
        if (Math.hypot(b.tx - spotX, b.ty - 34) < 10) b.tx = this.wx(att, PITCH_W - BOX_X - 3);
      }
      return;
    }
    if (r.kind === 'kickoff') {
      for (const b of this.active()) {
        const [x, y] = this.kickoffSpot(b);
        b.tx = x;
        b.ty = y;
        // masih jauh (mis. setelah selebrasi di bendera sudut): berlari kecil kembali
        b.sprint = Math.hypot(b.x - x, b.y - y) > 9;
      }
      return;
    }
    const minD = r.kind === 'throw' ? 2.5 : r.kind === 'goalkick' ? 0 : 9.15;
    for (const b of this.mates(def)) {
      b.sprint = false;
      if (r.kind === 'goalkick') {
        // lawan harus di luar kotak penalti saat tendangan gawang
        if (this.inBox(att, b.tx, b.ty)) b.tx = this.wx(att, BOX_X + 1.5);
        continue;
      }
      const d = Math.hypot(b.tx - r.x, b.ty - r.y);
      if (d < minD) {
        const k = minD / (d || 1);
        b.tx = r.x + (b.tx - r.x) * k;
        b.ty = r.y + (b.ty - r.y) * k;
      }
    }
    // pagar tendangan bebas langsung
    if (r.kind === 'free' && this.restart?.direct) {
      const gx = this.wx(def, 0);
      const d = Math.hypot(gx - r.x, 34 - r.y) || 1;
      const ux = (gx - r.x) / d;
      const uy = (34 - r.y) / d;
      const wall = this.mates(def)
        .filter((b) => b.p.slot !== 'GK')
        .sort((p, q) => Math.hypot(p.x - r.x, p.y - r.y) - Math.hypot(q.x - r.x, q.y - r.y))
        .slice(0, 4);
      wall.forEach((b, i) => {
        const off = (i - 1.5) * 0.7;
        b.tx = r.x + ux * 9.15 - uy * off;
        b.ty = r.y + uy * 9.15 + ux * off;
      });
    }
    for (const b of this.active()) {
      b.tx = clamp(b.tx, 0.5, PITCH_W - 0.5);
      b.ty = clamp(b.ty, 0.5, PITCH_H - 0.5);
      // jam berhenti: pemain yang masih jauh berlari ke posisinya supaya bola bisa segera dimainkan
      if (FROZEN.has(r.kind) && Math.hypot(b.x - b.tx, b.y - b.ty) > 6) b.sprint = true;
    }
  }

  /**
   * Sepak pojok / bola mati dari sayap: bek tengah, striker, dan gelandang naik ke kotak (sprint
   * kalau masih jauh); lawan menjaga zona di depan gawang dan menempel pemain yang naik.
   */
  private cornerTargets() {
    const r = this.restart ?? this.dead;
    if (!r) return;
    const att = r.side;
    const def = (1 - att) as 0 | 1;
    const corner = r.kind === 'corner';
    // sisi bola: pemain menyebar dari tiang dekat ke tiang jauh
    const near = Math.sign(this.fy(att, r.y) - 34) || 1;
    // tempat di kotak, diisi menurut urutan tempat formasi yang cocok (formasi apa pun)
    const spots: [Slot[], number, number][] = corner
      ? [[['RCB', 'CB', 'LCB'], 95, 34 + near * 2], [['LCB', 'CB', 'RCB'], 94.5, 34 - near * 4], [['ST', 'RS', 'LS'], 97.5, 34 + near * 4.5], [['CM', 'RDM', 'LDM', 'RCM', 'LCM'], 92, 34 - near * 1], [['LW', 'LS', 'LM', 'AM'], 96.5, 34 - near * 7.5], [['RW', 'RM', 'AM', 'RCM'], 88, 34 + near * 6]]
      : // tendangan bebas (v22): penyerang berbaris sejajar / sedikit di belakang garis bek supaya tidak offside saat bola ditendang
        [[['RCB', 'CB', 'LCB'], 90, 34 + near * 2], [['LCB', 'CB', 'RCB'], 89.5, 34 - near * 4], [['ST', 'RS', 'LS'], 91, 34 + near * 5], [['CM', 'RDM', 'LDM', 'RCM', 'LCM'], 87, 34 - near * 1], [['LW', 'LS', 'LM', 'AM'], 90, 34 - near * 8], [['RW', 'RM', 'AM', 'RCM'], 84, 34 + near * 8]];
    const taker = this.restartTaker();
    const up: Body[] = [];
    const pick = (team: Body[], prefs: Slot[], used: Set<Body>) => {
      for (const sl of prefs) {
        const b = team.find((q) => q.p.slot === sl && !used.has(q));
        if (b) return b;
      }
      return undefined;
    };
    const taken = new Set<Body>(taker ? [taker] : []);
    for (const [prefs, x, y] of spots) {
      const b = pick(this.mates(att), prefs, taken);
      if (!b) continue;
      taken.add(b);
      b.tx = this.wx(att, x);
      b.ty = this.wy(att, y);
      b.sprint = Math.hypot(b.x - b.tx, b.y - b.ty) > 5;
      up.push(b);
    }
    // v18 sepak pojok pendek: bek sayap / wing back di sisi bola datang mendekat ke pengambil
    if (corner && this.restart?.routine === 'short') {
      const fb = this.mates(att).find((b) => !taken.has(b) && (isFB(b.p.slot) || isWB(b.p.slot)) && Math.sign(this.baseOf(b)[1] - 34) === near);
      if (fb) {
        fb.tx = this.wx(att, PITCH_W - 7);
        fb.ty = this.wy(att, 34 + near * 27);
        fb.sprint = Math.hypot(fb.x - fb.tx, fb.y - fb.ty) > 5;
      }
    }
    // bertahan: tiga pemain menjaga zona, sisanya menempel penyerang di sisi gawang
    const defs = this.mates(def).filter((b) => b.p.slot !== 'GK');
    const zone: [number, number][] = corner
      ? [[5.5, 34 + near * 2.5], [6, 34 - near * 1.5], [4.5, 34 + near * 6]]
      : [[13, 34], [13, 34 - near * 6], [13, 34 + near * 6]];
    const zoneOrder: Slot[] = ['CM', 'RCM', 'LCM', 'RDM', 'LDM', 'AM', 'RM', 'LM'];
    const used = new Set<Body>();
    for (const [x, y] of zone) {
      const b = pick(defs, zoneOrder, used);
      if (!b) continue;
      b.tx = this.wx(def, x);
      b.ty = this.wy(def, y);
      b.sprint = Math.hypot(b.x - b.tx, b.y - b.ty) > 6;
      used.add(b);
    }
    const markers = defs.filter((b) => !used.has(b) && !isWing(b.p.slot) && (!isST(b.p.slot) || corner));
    for (const a of up) {
      // penjaga terkuat di udara menempel penyerang paling berbahaya
      let mk: Body | null = null;
      for (const b of markers) if (!mk || Math.hypot(b.x - a.x, b.y - a.y) < Math.hypot(mk.x - a.x, mk.y - a.y)) mk = b;
      if (!mk) break;
      markers.splice(markers.indexOf(mk), 1);
      const gx = this.wx(def, 0);
      const d = Math.hypot(gx - a.tx, 34 - a.ty) || 1;
      mk.tx = a.tx + ((gx - a.tx) / d) * 1.1;
      mk.ty = a.ty + ((34 - a.ty) / d) * 1.1;
      mk.sprint = Math.hypot(mk.x - mk.tx, mk.y - mk.ty) > 5;
    }
    const gk = this.keeper(def);
    if (gk) {
      gk.tx = this.wx(def, corner ? 1 : 3);
      gk.ty = this.wy(def, 34 + near * (corner ? 1.2 : 0.5));
    }
  }

  // --- gerak pemain -----------------------------------------------------------------

  private move(b: Body) {
    const a = b.p.a;
    const isOwner = b === this.owner;
    const vmax = vmaxOf(b);
    let cap: number;
    if (b.dive > 0) cap = vmax * 1.2;
    // (v28: pembawa bola yang sedang memutar badan untuk menendang ke belakang melambat)
    else if (isOwner) {
      // v31b bola masih bergulir di luar jangkauan: kejar dulu, berbalik nanti
      const chase = TUNE.stick > 0 && b.p.slot !== 'GK' && Math.hypot(this.ball.x - b.x, this.ball.y - b.y) > footReach(b);
      cap =
        TUNE.turnFirst > 0 && !chase && this.t - b.aimAt < 0.8 && b.aimAt >= this.gotAt
          ? Math.min(vmax * 0.45, 1.2)
          : vmax * (b.sprint ? 0.68 + a.dri * 0.012 : 0.45);
    }
    else if (b.sprint) cap = vmax;
    // kiper bergeser cepat menyesuaikan posisi; positioning & antisipasi membuatnya selalu tepat waktu
    else if (b.p.slot === 'GK') cap = vmax * (0.45 + (a.pos + a.ant) * 0.015);
    else cap = vmax * Math.max(wmix(0.42 + a.wor * 0.006, 0.36 + a.wor * 0.011), b.fast);
    const dx = b.tx - b.x;
    const dy = b.ty - b.y;
    const d = Math.hypot(dx, dy);
    const sp0 = Math.hypot(b.vx, b.vy);
    // v22 berdiri mantap: setelah sampai di posisinya pemain diam, dan baru bergerak lagi kalau posisinya bergeser
    // cukup jauh (dekat bola dan bek yang menjaga garis lebih cepat bereaksi), bukan mengejar setiap geseran kecil
    if (TUNE.steady > 0 && !isOwner && !b.sprint && b.dive <= 0 && b.p.slot !== 'GK' && b.on && !b.entering) {
      if (b.settled) {
        const nearBall = Math.hypot(this.ball.x - b.x, this.ball.y - b.y) < 14;
        let hold = nearBall ? 0.55 : this.poss === b.side ? 1.4 : isBack(b.p.slot) ? 0.6 : 1.0;
        // bola mati: semua harus benar-benar di tempatnya sebelum peluit
        if (this.restart || this.dead) hold = Math.min(hold, 0.7);
        if (d > hold * TUNE.steady) b.settled = false;
      } else if (d < 0.35 && sp0 < 1.2) b.settled = true;
    } else b.settled = false;
    // v22 penyesuaian kecil dilakukan dengan berjalan / berlari kecil, bukan melesat; yang jauh dari posisinya tetap bergegas
    const walk = TUNE.steady > 0 && TUNE.walk > 0 && !b.sprint && b.dive <= 0 && !isOwner;
    const want = b.settled || d < 0.25 ? 0 : Math.min(cap, walk && d < 3 ? d * 1.1 + 0.3 : walk ? 3.6 + (d - 3) * 1.6 : d * 1.6 + 0.4);
    const wvx = d ? (dx / d) * want : 0;
    const wvy = d ? (dy / d) * want : 0;
    // akselerasi & kelincahan menentukan seberapa cepat mengubah kecepatan dan arah;
    // makin dekat kecepatan puncak, makin kecil tambahan kecepatannya (mengerem tetap penuh)
    const speeding = want > sp0 ? 1 - 0.6 * Math.min(1, sp0 / vmax) : 1;
    const amax = accOf(b) * (b.sprint || b.dive > 0 ? 1 : 0.8) * speeding;
    let ax = wvx - b.vx;
    let ay = wvy - b.vy;
    const al = Math.hypot(ax, ay);
    const lim = amax * DT;
    if (al > lim) {
      ax *= lim / al;
      ay *= lim / al;
    }
    b.vx += ax;
    b.vy += ay;
    b.x = clamp(b.x + b.vx * DT, -2, PITCH_W + 2);
    b.y = clamp(b.y + b.vy * DT, -2, PITCH_H + 2);
    if (isOwner) {
      b.x = clamp(b.x, 0.6, PITCH_W - 0.6);
      b.y = clamp(b.y, 0.6, PITCH_H - 0.6);
    }
    // tenaga: sprint menguras, stamina menentukan seberapa cepat
    const sp = Math.hypot(b.vx, b.vy);
    // kelelahan jangka panjang: tiap menit di lapangan menguras tenaga (stamina menentukan seberapa cepat,
    // tim yang banyak menekan lebih cepat lelah); tenaga sprint pulih saat jogging, tapi tidak melewati batas ini
    // intensitas taktik (pressing, tempo, garis tinggi) menguras tenaga; stamina & natural fitness menahannya
    const tkb = this.tk[b.side];
    const inten = tkb ? 0.7 + 0.6 * tkb.intensity : 0.75 + 0.25 * this.k[b.side].press;
    if (!this.frozen()) b.tire += DT * TUNE.tire * (1.5 - a.sta / 20) * (1.15 - a.nf * 0.015) * inten * (b.p.slot === 'GK' ? 0.3 : 1);
    const fresh = 1 - b.tire;
    if (sp > vmax * 0.7) b.energy = Math.max(0.2, b.energy - DT * 0.004 * (1.6 - a.sta / 20) * (tkb ? 0.5 + 0.9 * tkb.intensity : 0.4 + 0.6 * this.k[b.side].press));
    else b.energy = Math.min(fresh, b.energy + DT * 0.0012 * (a.sta / 20));
    b.energy = Math.max(0.2, Math.min(b.energy, fresh));
  }

  // --- aksi pemain yang menguasai bola -------------------------------------------

  /** v38 penerima umpan yang sudah tahu langkah berikutnya sebelum bola sampai (umpan satu sentuhan) */
  private firstTime: { b: Body; t: number; v: number } | null = null;

  private gain(b: Body, touch = false) {
    // v23 menerima bola sambil menghadap arah datangnya bola; yang baru saja scanning sudah membuka badan
    // setengah ke arah gawang lawan (menerima dengan kaki belakang)
    // (v28: badan sudah berputar menghadap bola selama bola datang, tidak lagi melompat saat menerima)
    const ib = this.ball;
    if (TUNE.look <= 0 && Math.hypot(ib.vx, ib.vy) > 2) {
      const inc = Math.atan2(-ib.vy, -ib.vx);
      b.face = inc + (this.t - b.scan < TUNE.scanMem ? angDiff(this.goalDir(b), inc) * 0.5 : 0);
    }
    // v30 merebut kembali bola yang baru lepas dari kontrolnya sendiri: butuh waktu menguasai bola (First Touch, Composure)
    const lb = this.looseBy;
    this.regather = null;
    if (TUNE.loose > 0 && lb && lb.b === b && this.t - lb.t < 3 && b.p.slot !== 'GK') {
      this.regather = { b, until: this.t + 0.3 + (20 - b.p.a.ft) * 0.015 + (20 - b.p.a.cmp) * 0.01 };
    }
    this.looseBy = null;
    const inc = this.pass && this.pass.to === b && this.pass.from.side === b.side && !this.pass.air ? Math.hypot(ib.vx, ib.vy) : -1;
    this.firstTime = null;
    this.owner = b;
    this.lastTouch = b;
    this.gotAt = this.t;
    // menguasai bola = memainkan bola dengan sengaja: penilaian offside sebelumnya selesai
    this.offPos = null;
    if (this.poss !== b.side) this.wonAt[b.side] = this.t;
    this.poss = b.side;
    this.pass = null;
    // tanpa tekanan pemain mengontrol dulu dan mengangkat kepala; pengambil keputusan bagus lebih cepat
    // first touch menentukan berapa lama bola dikontrol; ditekan dari dekat = harus cepat
    const [, pd] = this.nearest(this.opponents(b.side), b.x, b.y);
    const a = b.p.a;
    b.cool =
      pd < 3
        ? 0.12 + (20 - a.ft) * wmix(0.01, 0.018)
        : (TUNE.hold + (20 - a.ft) * wmix(0.012, 0.018) + (20 - a.dec) * 0.012) * this.k[b.side].hold * b.rk.hold;
    b.go = -99;
    if (TUNE.quick > 0 && inc >= 0 && b.p.slot !== 'GK' && !this.restart) {
      // v38 selagi bola datang pemain sudah melihat sekeliling: Anticipation & Decisions menentukan seberapa siap ia,
      // Technique & First Touch seberapa berani ia langsung mengoper. Yang siap menilai umpan satu sentuhan saat itu juga
      // (decide memakai kontrol biasa kalau tidak ada umpan bagus), yang lain tetap mengontrol lebih singkat
      const read = clamp((a.ant * 0.35 + a.dec * 0.35 + a.vis * 0.3 - 5) / 12, 0, 1) * (this.t - b.scan < TUNE.scanMem + 1 ? 1 : 0.75);
      const feet = clamp((a.tec * 0.5 + a.ft * 0.5 - 5) / 12, 0, 1);
      const wait = b.cool * (1 - 0.45 * read * TUNE.quick);
      b.cool = wait;
      if (this.rng.chance((0.15 + 0.75 * read * (0.4 + 0.6 * feet)) * TUNE.quick)) {
        this.firstTime = { b, t: this.t, v: inc };
        b.cool = 0;
      }
    }
    b.run = 0;
    this.touchV = 0;
    const ball = this.ball;
    ball.vx = ball.vy = ball.vz = 0;
    ball.z = 0;
    if (touch && TUNE.stick > 0 && b.p.slot !== 'GK') {
      // v31b sentuhan pertama mengontrol bola ke kakinya (searah larinya): bola yang diterima di ujung jangkauan tidak
      // berhenti mati di samping / belakang badan lalu ditinggal pemain yang sedang berlari kencang
      const sp = Math.hypot(b.vx, b.vy);
      const ux = sp > 1.5 ? b.vx / sp : Math.cos(b.face);
      const uy = sp > 1.5 ? b.vy / sp : Math.sin(b.face);
      ball.x = clamp(b.x + ux * 0.5, 0.2, PITCH_W - 0.2);
      ball.y = clamp(b.y + uy * 0.5, 0.2, PITCH_H - 0.2);
      if (TUNE.openTouch > 0 && !this.restart) this.openTouch(b);
    }
  }

  /**
   * v38 sentuhan pertama mengarahkan bola ke ruang kosong: penerima terus bergerak (lari kecil dengan bola) ke arah yang
   * paling terbuka, bukan berhenti di titik ia menerima bola. First Touch menentukan seberapa jauh ia bisa langsung
   * membawanya, Anticipation & Decisions seberapa tepat ia membaca lawan yang datang.
   */
  private openTouch(b: Body) {
    const side = b.side;
    const a = b.p.a;
    const fx = this.fx(side, b.x);
    const fy = this.fy(side, b.y);
    const opps = this.opponents(side);
    const L = (2.5 + a.ft * 0.15) * TUNE.openTouch;
    const sd = (20 - (a.ant + a.dec) / 2) * 0.04;
    const mv = Math.atan2(b.vy, b.vx);
    const sp = Math.hypot(b.vx, b.vy);
    let best = -99;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const x = fx + Math.cos(ang) * L;
      const y = fy + Math.sin(ang) * L;
      if (x < 2 || x > PITCH_W - 2 || y < 2 || y > 66) continue;
      const wx = this.wx(side, x);
      const wy = this.wy(side, y);
      const [, od] = this.nearest(opps, wx, wy);
      // ruang di titik itu, arah ke depan, dan tidak melawan arah larinya sendiri
      const turn = sp > 1.5 ? Math.abs(angDiff(Math.atan2(wy - b.y, wx - b.x), mv)) : 0;
      const v = Math.min(od, 9) * 0.22 + Math.cos(ang) * 0.75 - turn * 0.25 + this.rng.normal(0, sd);
      if (v > best) {
        best = v;
        b.tx = wx;
        b.ty = wy;
      }
    }
    b.sprint = false;
  }

  /**
   * mustKick (v22): bola mati (tendangan bebas, tendangan gawang) harus ditendang, tidak boleh dibawa lari;
   * noShot: tendangan bebas tidak langsung tidak boleh langsung ditembak
   */
  private decide(c: Body, mustKick = false, noShot = false) {
    const side = c.side;
    const a = c.p.a;
    // v30 bola belum terjangkau kaki, atau baru saja direbut kembali setelah lepas dari kontrolnya sendiri: kuasai
    // bola dulu sebelum bisa mengoper / menembak (tidak ada lagi bola lepas yang langsung bisa dioper)
    if (TUNE.loose > 0 && !mustKick && c.p.slot !== 'GK') {
      const rg = this.regather;
      if (Math.hypot(this.ball.x - c.x, this.ball.y - c.y) > footReach(c)) {
        c.cool = 0.1;
        return;
      }
      if (rg && rg.b === c && this.t < rg.until) {
        c.cool = rg.until - this.t;
        return;
      }
    }
    const fx = this.fx(side, c.x);
    const fy = this.fy(side, c.y);
    const opps = this.opponents(side);
    const [near, pd] = this.nearest(opps, c.x, c.y);
    const pressure = pd < 2 ? 1 : pd < 4 ? 0.5 : 0;
    // diving: penyerang dengan Sportsmanship rendah menjatuhkan diri saat dijaga ketat di sekitar kotak penalti
    if (
      !mustKick && near && a.spo < 9 && pd < 1.8 && near.p.slot !== 'GK' && fx > PITCH_W - BOX_X - 6 && Math.abs(fy - 34) < BOX_Y + 4 &&
      this.rng.chance((9 - a.spo) * TUNE.dive)
    ) {
      this.simulate(c, near);
      return;
    }
    const tk = this.tk[side];
    // pemahaman taktik & kebebasan kreatif: pemain yang belum paham ragu-ragu, tim ekspresif lebih spontan
    // v26 panik: ditempel lawan, pemain dengan Composure rendah salah memilih; pikiran yang lelah juga
    const panic = TUNE.panic * (pressure * Math.max(0, wmix(15, 17) - a.cmp) * wmix(0.006, 0.011) + (1 - c.energy) * 0.1);
    const sd = wmix(0.04 + (20 - a.dec) * 0.012, 0.02 + (20 - a.dec) * 0.018) + (1 - (c.p.a && (c.p.fam ?? 1))) * 0.03 + (tk?.creative ?? 0) * 0.01 + panic;
    const noise = () => this.rng.normal(0, sd);
    // serangan balik: setelah merebut bola tim langsung mencari jalan maju
    const cp = this.counterPhase(side) ? 1.2 : 1;
    const keeper = c.p.slot === 'GK';
    const oppLine = this.offsideLine(side);
    const k = this.k[side];
    const rk = c.rk;
    const options: [number, () => void, number?][] = [];
    // v23 Creativity aktif (peran bebas) & Teamwork (mengoper vs egois)
    const cr = this.creative(c);
    // v25 gaya per kecerdasan tim: skill individu (liga lemah) vs permainan kolektif (liga kuat)
    const iq = this.iq[side];
    const teamIq = (iq - 0.5) * TUNE.indiv * 0.6;
    const teamTea = (a.tea - 10) * wmix(TUNE.teamPass, TUNE.teamPass * 0.4);
    const team = teamTea + teamIq;
    // v26 peluang sendiri, pembanding untuk "rekan yang posisinya lebih baik"
    const ownXg = this.xgAt(fx, fy);
    const indiv = (1 - iq) * TUNE.indiv;
    // egois hanya untuk Teamwork rendah; Teamwork tinggi tidak menolak menembak, tapi lebih mencari rekan yang posisinya lebih bagus
    const selfish = (TUNE.selfAsym ? Math.max(0, 10 - a.tea) : 10 - a.tea) * wmix(TUNE.selfish, TUNE.selfish * 1.6);
    const eye = 1 + (a.tea - 10) * TUNE.teamEye;
    // v26 kebijakan hasil latihan, sebesar kecerdasan pemain
    const sm = TUNE.train > 0 ? this.smart(c, a.dec, a.vis, a.ant) * TUNE.train : 0;
    const progW = TUNE.progW + (TUNE.progWS - TUNE.progW) * sm;
    const keepW = TUNE.keep + (TUNE.keepS - TUNE.keep) * sm;
    const carryB = TUNE.carryBase + (TUNE.carryS - TUNE.carryBase) * sm;
    // v33 kebijakan hasil reinforcement learning, juga sebesar kecerdasan pemain
    const P = this.pol[side][policyGroup(c.p.slot)];
    const L = TUNE.rl > 0 ? this.smart(c, a.dec, a.vis, a.ant) * TUNE.rl : 0;
    const fin = fx > 70 ? 1 : 0;
    const gsNow = clamp(this.score[side] - this.score[1 - side], -1, 1);

    // ruang di depan: lawan terdekat di koridor selebar 14 m ke arah gawang lawan
    let space = 20;
    let front: Body | null = null;
    for (const o of opps) {
      const ofx = this.fx(side, o.x);
      const ofy = this.fy(side, o.y);
      if (ofx > fx - 1 && Math.abs(ofy - fy) < 7) {
        const dd = Math.hypot(ofx - fx, ofy - fy);
        if (dd < space) {
          space = dd;
          front = o;
        }
      }
    }

    // tembak
    const distGoal = Math.hypot(PITCH_W - fx, 34 - fy);
    if (distGoal < 35 && !keeper && !noShot) {
      const xg = this.xgAt(fx, fy);
      const v =
        this.shotProb(c, fx, fy, pressure) * TUNE.shootV * k.shoot * (1 + rk.shoot) * Math.max(0.2, 1 + L * P.shV) +
        L * (P.sh + (distGoal > 22 ? P.shFar : 0) + pressure * P.shPress) -
        // pemain yang frustrasi lebih nekat menembak dari jauh
        (distGoal > 22 ? wmix(0.14 - a.lon * 0.009, 0.1 - a.lon * 0.003) - rk.long - c.frus * 0.1 : 0) +
        (distGoal < 20 ? 0.12 : 0) +
        // bebas tanpa penjaga: langsung tembak hanya dari posisi bagus (bukan dari sudut sempit / jauh)
        (pd > 3 && xg > TUNE.openXg ? TUNE.openShot : 0) +
        // v23 Teamwork rendah = egois; Creativity (peran bebas) mencoba mencetak gol dari mana saja
        (TUNE.teamSmart > 0 ? selfish * (xg < 0.1 ? 1.5 : 0) : selfish) + cr * (distGoal > 16 ? 0.12 : 0.05);
      options.push([v + noise(), () => this.shoot(c, xg, pressure), this.goalDir(c)]);
    }

    // umpan
    for (const m of this.mates(side)) {
      if (m === c) continue;
      const d = Math.hypot(m.x - c.x, m.y - c.y);
      if (d < 4 || d > 52) continue;
      if (d > 32 && a.vis < 11 && !keeper) continue;
      // v23 rekan di luar jangkauan pandang (dan belum terlihat saat scanning) tidak bisa dicari
      if (!this.sees(c, m)) continue;
      // v38 Decisions: seberapa banyak pilihan yang sempat dipertimbangkan (20 = semua, 5 = sekitar 70%)
      if (TUNE.wt > 0 && !keeper && !mustKick && this.rng.chance((20 - a.dec) * 0.02 * TUNE.wt)) continue;
      const mfx = this.fx(side, m.x);
      const mfy = this.fy(side, m.y);
      const progress = mfx - fx;
      const [, open] = this.nearest(opps, m.x, m.y);
      // v17: risiko jalur berbasis waktu (siapa yang lebih dulu sampai di lintasan bola)
      const vEnd = 8 + a.pas * 0.2;
      const ground = this.laneRisk(c, m.x, m.y, false, vEnd, false);
      const wide = fx > (tk?.crosses === 'awal' ? 62 : 72) && Math.abs(fy - 34) > 12;
      const inBox = mfx > 87 && Math.abs(mfy - 34) < 18;
      // penyerang di depan kotak bisa dicari dengan umpan silang ke ruang di depannya
      const runner = mfx > 76 && Math.abs(mfy - 34) < 17 && !isBack(m.p.slot) && m.p.slot !== 'GK';
      const cross = wide && (inBox || runner);
      const air =
        cross || (TUNE.ground > 0 ? d > 38 || (ground > 0.85 && d > 18 && (a.pas + a.tec) / 2 > 13) : d > 30 || (ground > 0.8 && d > 18 && (a.pas + a.tec) / 2 > 11));
      const risk = air ? this.laneRisk(c, m.x, m.y, true, vEnd, false, m, cross || mfx > 84) : ground;
      // di sepertiga akhir, umpan ke belakang tidak terlalu dihukum: yang penting peluang si penerima
      // umpan ke belakang tidak terlalu dihukum (menjaga bola, mencari jalan lain), umpan maju ada batasnya
      const prog = progress < 0 ? progress * (fx > 70 ? 0.6 : TUNE.back) : Math.min(progress, 28);
      // pengumpan kreatif (vision, flair) lebih berani dan lebih mencari rekan di posisi berbahaya
      const daring = Math.max(0.3, wmix(1.25 - a.vis * 0.0125, 1.17 - a.vis * 0.006) - a.fla * 0.0075 - rk.create);
      const danger = (0.6 + a.vis * 0.03) * eye;
      const safe = risk < 0.25 && open > 5 && !air;
      let v =
        0.22 +
        (prog / progW) * k.prog * cp * Math.max(0, 1 + L * P.paProg) +
        Math.min(open, 8) * (0.03 + L * P.paOpen) -
        risk * (cross ? 0.2 : air ? 0.3 : TUNE.risk) * (fx > 70 ? 0.6 : 1) * k.risk * daring * Math.max(0.2, 1 + L * P.paRisk) +
        L * (P.pa + (air && !cross ? P.paAir : 0) + (progress < 0 ? P.paBack : 0) + (safe ? P.paKeep + gsNow * P.paGs : 0) + (m.run > 0 ? P.paRun : 0) + fin * P.paFin + pressure * P.paPress) -
        (d > 30 ? 0.12 : 0) +
        (air ? k.long + rk.direct * (d > 28 ? 1 : 0.3) : 0) +
        this.xgAt(mfx, mfy) * TUNE.xgPassW * clamp(open / 4, 0.3, 1.2) * danger * Math.max(0, 1 + L * P.paXg) +
        (m.run > 0 ? TUNE.runPass : 0) +
        // umpan aman ke rekan yang bebas menjaga penguasaan bola (membangun serangan)
        // (ruang luas di depan pembawa bola: lebih baik dibawa maju daripada dioper ke samping)
        (risk < 0.25 && open > 5 && !air ? (keepW * k.keep * (fx < 55 ? 1 : 0.3) + rk.safe) * (space > 12 && pressure === 0 ? 0.5 : 1) : 0) +
        // rekan yang pandai mengatur permainan lebih sering dicari
        (m.p.a.vis + m.p.a.pas - 20) * 0.006 +
        (TUNE.teamSmart > 0 ? teamIq + (this.xgAt(mfx, mfy) > ownXg + 0.01 || progress > 8 ? teamTea * 2 : 0) : team);
      // v38 kombinasi pendek: tim cerdas mengalirkan bola lewat rekan terdekat yang jalurnya terbuka; umpan jauh hanya
      // kalau memang lebih menguntungkan (serangan balik tidak dibatasi)
      if (TUNE.combo > 0 && !cross && !keeper && cp === 1) {
        const w = TUNE.combo * (0.3 + 0.7 * iq);
        v += d < 17 ? (open > 2 && risk < 0.4 ? 0.08 * w : 0) : -Math.min(d - 17, 20) * 0.009 * w;
      }
      if (m.p.slot === 'GK') v -= 0.5;
      // v31 bola lambung (bukan umpan silang) lebih sulit dikontrol penerima: dipilih kalau memang perlu
      if (TUNE.ground > 0 && air && !cross) v -= 0.08 * (1.3 - (a.pas + a.tec) / 40);
      // v31 penerima yang ditempel ketat (lawan < 2,5 m): umpan ke kakinya mudah dipotong, pengumpan yang membaca
      // permainan (Decisions, Vision) mencari rekan lain
      if (TUNE.ground > 0 && open < 2.5) v -= 0.1 * (1 - open / 2.5) * (0.5 + (a.dec + a.vis) / 40);
      // v31 gelandang tengah yang bebas dengan jalur aman: poros permainan (lebih sering dicari)
      if (TUNE.ground > 0 && isCentralMid(m.p.slot) && !air && risk < 0.35 && open > 3) v += TUNE.midPass * (0.6 + 0.4 * this.iq[side]);
      if (cross) {
        const [lx, ly] = this.crossSpot(mfx, mfy);
        v += TUNE.cross + L * P.cr + k.cross + rk.cross + (a.cro - 10) * 0.02 + (m.p.a.hea - 10) * 0.015 + this.xgAt(lx, ly) * 0.8;
      }
      // target man: dicari dengan bola atas, apalagi kalau kuat & jago duel udara
      if (air && m.rk.target > 0) v += m.rk.target * (0.06 + (m.p.a.hea + m.p.a.str - 20) * 0.006);
      // tidak langsung mengembalikan bola ke pengumpan (kecuali ia berlari untuk umpan satu-dua)
      // v38 pengumpan yang sedang lari ke ruang setelah mengoper: kembalikan bolanya (umpan satu-dua)
      if (m === this.lastPasser && this.t < m.go) v += progress > 2 && open > 2 ? 0.1 + (a.vis + a.tea - 20) * 0.006 : 0;
      else if (m === this.lastPasser && m.run <= 0 && pressure === 0) v -= TUNE.giveGo;
      else if (m === this.lastPasser && m.run > 0 && (m.rk.oneTwo > 0 || rk.oneTwo > 0)) v += 0.12;
      // fokus serangan dari pelatih (tengah / sayap / sisi kiri / sisi kanan)
      if (tk?.focus && mfx > 45) {
        const inZone =
          tk.focus === 'tengah' ? Math.abs(mfy - 34) < 12 : tk.focus === 'sayap' ? Math.abs(mfy - 34) > 17 : tk.focus === 'kiri' ? mfy < 26 : mfy > 42;
        if (inZone) v += 0.06;
      }
      if (pressure > 0 && fx > 75 && open > 5 && mfx > 65) v += 0.15 * pressure * 2;
      if (fx > 92 && Math.abs(fy - 34) > 9 && mfx > 78 && mfx < 96 && Math.abs(mfy - 34) < 13 && progress < 0) v += 0.3;
      // kiper: sweeper keeper membangun dari belakang lewat bek yang bebas, kiper klasik lebih sering menendang jauh
      if (keeper) {
        // instruksi pelatih (bagi bola ke bek tengah / tendang jauh) ditambah gaya kiper sendiri
        const short = (c.p.role === 'sk' ? 1 : 0) + (tk ? (tk.gkShort ? 1 : -0.5) : 0);
        // (v18: kiper yang pandai melempar lebih sering memulai serangan dengan lemparan pendek)
        if (isDef(m.p.slot) && open > 8) v += 0.15 + 0.2 * Math.max(0, short) + (d < 40 ? (a.thr - 10) * 0.012 : 0);
        else if (d > 35) v += (a.kic - 10) * 0.02 + 0.2 - 0.15 * Math.max(0, short);
      }
      // rekan berdiri offside: pengumpan dengan visi & keputusan bagus tidak memberi bola
      if (this.isOffside(m, oppLine, fx) && m.run <= 0 && this.rng.chance(0.45 + (a.vis + a.dec) * 0.0125)) v -= 1;
      options.push([v + noise(), () => this.passTo(c, m, air, false, 0, cross), Math.atan2(m.y - c.y, m.x - c.x)]);

      // umpan terobosan (killer ball) ke ruang di belakang garis pertahanan untuk rekan yang berlari
      const runs = m.run > 0 || mfx > oppLine - 5;
      if (keeper || fx < 30 || isBack(m.p.slot) || m.p.slot === 'GK' || !runs || oppLine > 95) continue;
      // (v38: pengumpan dengan Vision & Decisions rendah kadang tidak sadar pelarinya sudah offside)
      if (this.isOffside(m, oppLine, fx) && !(TUNE.wt > 0 && m.run > 0 && this.rng.chance((22 - (a.vis + a.dec) / 2) * 0.05))) continue;
      // pengumpan bervisi tinggi jauh lebih sering melihat celahnya
      // (v23: pemain kreatif dengan peran bebas jauh lebih sering mencoba killer ball)
      if (!this.rng.chance(clamp(0.06 + (a.vis - 6) * 0.05 + rk.create * 0.5 + cr * 0.35, 0.03, 0.9))) continue;
      // v17: titik di ruang kosong yang paling jelas dimenangkan si pelari (adu cepat dengan bek & kiper)
      const spot = this.spaceSpot(c, m, oppLine, mfx, mfy);
      if (!spot) continue;
      const [tfx, tfy, win] = spot;
      const tx = this.wx(side, tfx);
      const ty = this.wy(side, tfy);
      const trisk = this.laneRisk(c, tx, ty, false, 4 + a.pas * 0.15, true);
      const chip = trisk > (cr > 0.5 ? 0.4 : 0.6) && (a.pas + a.tec) / 2 > 13;
      const tv =
        0.15 + (a.vis - 10) * 0.035 + (a.pas - 10) * 0.02 + (a.dec - 10) * 0.01 + (a.fla - 10) * 0.01 +
        this.xgAt(tfx, tfy) * TUNE.xgPassW * 0.9 * (0.4 + 0.8 * win) + (m.run > 0 ? 0.1 : 0) + (k.prog - 1) * 0.2 + rk.create -
        // v23 pemain kreatif berani mencoba umpan yang lebih berisiko
        ((chip ? 0.25 : trisk * 0.45 * Math.max(0.2, 1 + L * P.thRisk)) + (1 - win) * TUNE.spaceLose) * (1 - 0.4 * cr) + cr * wmix(0.15, 0.3) + team + L * P.th;
      options.push([tv + noise(), () => this.passTo(c, m, chip, false, chip ? 0.3 : 0, false, [tfx, tfy]), Math.atan2(ty - c.y, tx - c.x)]);
    }

    // buang bola dari kotak sendiri saat ditekan
    if (fx < 20 && pressure > 0 && !keeper) {
      const v = 0.2 + pressure * 0.45 - (a.tec + a.cmp) / 80 + rk.clear + L * P.cl;
      options.push([v + noise(), () => this.clear(c)]);
    }

    // dribel / membawa bola: dribbling, flair, dan technique membuat pemain lebih suka membawa bola
    if (!keeper && !mustKick) {
      const flair = (a.dri - 10) * 0.02 + (a.fla - 10) * 0.012 + (a.tec - 10) * 0.006 + (a.cmp - 10) * 0.005;
      // di sayap dekat garis gawang tidak ada ruang lagi: saatnya mengumpan silang
      const corner = fx > 84 && Math.abs(fy - 34) > 14 ? 0.12 : 0;
      // v30 winger di sisi lapangan: tugasnya menggiring melewati bek sayap lawan
      const flank = (isWing(c.p.slot) || isWideMid(c.p.slot)) && Math.abs(fy - 34) > 14 ? TUNE.flankDrib : 0;
      const [cv, ctx, cty] = this.bestCarry(c, fx, fy, progW);
      const v =
        carryB + k.drib + rk.carry + flair + cv + Math.min(space, 15) * (TUNE.carrySpace + L * P.caSpace) - pressure * 0.25 - corner + indiv + flank * 0.5 +
        L * (P.ca + pressure * P.caPress + fin * P.caFin + (fx < 35 ? P.caOwn : 0)) +
        (TUNE.teamSmart > 0 ? selfish * (pressure > 0 ? 1.5 : 0) : selfish);
      options.push([v + noise(), () => this.dribble(c, ctx, cty, space)]);
      // melewati lawan yang menghadang (take-on): winger dengan dribbling, flair, bravery, technique
      if (front && space < 6 && fx > 30) {
        const o = front;
        const tv =
          TUNE.takeOn + k.drib + rk.takeOn + (a.dri - 10) * 0.035 + (a.fla - 10) * 0.03 + (a.bra - 10) * 0.012 + (a.tec - 10) * 0.01 +
          (a.agi - 10) * 0.01 - (o.p.a.tck - 10) * 0.01 + (fx > 60 ? 0.12 : 0) + (fx > 80 ? 0.06 : 0) - (fx < 45 ? 0.15 : 0) +
          (TUNE.teamSmart > 0 ? selfish * (pressure > 0 || space < 3 ? 1.5 : 0) : selfish) + indiv * 1.2 + flank + L * P.to -
          // v38 bek yang sama tidak terlewati setelah lebih dari sedetik: cari jalan lain (oper, tahan bola)
          (TUNE.wt > 0 && c.duel?.o === o && this.t - c.duel.last < 1.5 ? clamp(this.t - c.duel.from - 1, 0, 3) * 0.2 * (0.6 + a.dec * 0.04) : 0);
        options.push([tv + noise(), () => this.takeOn(c, o)]);
      }
    }

    if (!options.length) options.push([0, () => this.clear(c)]);
    let best = options[0];
    for (const o of options) if (o[0] > best[0]) best = o;
    // v38 satu sentuhan hanya kalau langkah terbaiknya memang umpan / tembakan (ada arah tendangan) di depan badannya;
    // selain itu bola dikontrol dulu seperti biasa
    const ft1 = this.firstTime;
    if (ft1 && ft1.b === c && !mustKick) {
      const d1 = best[2];
      if (d1 === undefined || Math.abs(angDiff(d1, c.face)) > 1.7) {
        this.firstTime = null;
        c.cool = (pd < 3 ? 0.12 + (20 - a.ft) * wmix(0.01, 0.018) : (TUNE.hold + (20 - a.ft) * wmix(0.012, 0.018) + (20 - a.dec) * 0.012) * k.hold * rk.hold) * 0.7;
        return;
      }
    }
    // v28 berbalik dulu: umpan / tembakan ke belakang badan butuh memutar badan. Tanpa lawan yang menempel, pemain
    // memutar badan dulu (Agility & Technique: makin lincah makin cepat) lalu membaca situasi lagi; yang ditempel lawan
    // terpaksa menendang tanpa berbalik (lebih meleset, v26)
    const dir = best[2];
    if (dir !== undefined && TUNE.turnFirst > 0 && !mustKick && !keeper && pressure < 1 && this.t - c.aimAt > 1.2) {
      const off = Math.abs(angDiff(dir, c.face));
      if (off > 1.6) {
        c.aim = dir;
        c.aimAt = this.t;
        // v31b bola dihentikan dulu (diinjak) sebelum berbalik, tidak terus bergulir menjauh saat ia melambat
        if (TUNE.stick > 0) this.touchV = 0;
        c.cool = clamp((off - 1) / (2.5 + (a.agi + a.tec) * 0.1), 0.15, 0.6);
        return;
      }
    }
    best[1]();
    // (Math.max: aksi seperti umpan silang yang terblok sudah memberi jeda lebih lama)
    c.cool = Math.max(c.cool, keeper ? 0.6 : this.owner === c ? (0.35 + this.rng.float(0, 0.4)) * k.hold * clamp(1 + L * P.hold, 0.5, 1.6) : 0.5 - a.dec * 0.012);
  }

  /** Tendang bola: arah, kecepatan, dan tinggi dihitung supaya sampai di titik tujuan */
  private kick(c: Body, tx: number, ty: number, air: boolean, err: number, lob = 0, soft = false, flat = false) {
    const from = this.kickFrom(c);
    const sx = from ? from[0] : c.x;
    const sy = from ? from[1] : c.y;
    const d0 = Math.hypot(tx - sx, ty - sy) || 1;
    // salah arah dan salah jarak sesuai kemampuan
    const ang = this.rng.normal(0, err);
    const len = d0 * (1 + this.rng.normal(0, err * 0.4));
    const ux = (tx - sx) / d0;
    const uy = (ty - sy) / d0;
    const dx = ux * Math.cos(ang) - uy * Math.sin(ang);
    const dy = ux * Math.sin(ang) + uy * Math.cos(ang);
    const b = this.ball;
    b.x = from ? sx : c.x + dx * 0.5;
    b.y = from ? sy : c.y + dy * 0.5;
    b.z = 0.1;
    if (air) {
      const T = flyTime(len, lob, flat);
      // (umpan silang tidak kena hambatan udara: lintasannya tetap seperti dulu)
      const h = flat ? len / T : airSpeed(len, T);
      b.vx = dx * h;
      b.vy = dy * h;
      b.vz = (G * T) / 2;
    } else {
      // bola sampai di kaki penerima dengan kecepatan yang masih bisa dikontrol
      // umpan terobosan: bola melambat di ruang kosong supaya bisa dikejar pelari
      const vEnd = soft ? 4 + c.p.a.pas * 0.15 : 8 + c.p.a.pas * 0.2;
      const v0 = rollV0(vEnd, len);
      b.vx = dx * v0;
      b.vy = dy * v0;
      b.vz = 0;
      b.z = 0;
    }
    this.owner = null;
    this.lastTouch = c;
    // v28 mata mengikuti arah tendangan
    c.aim = Math.atan2(dy, dx);
    c.aimAt = this.t;
  }

  /** Titik jatuh umpan silang ke ruang di depan penyerang (bingkai tim penyerang) */
  private crossSpot(mfx: number, mfy: number): [number, number] {
    return [clamp(Math.max(mfx + 6, 92), 90, 98), 34 + clamp((mfy - 34) * 0.6, -9, 9)];
  }

  private passTo(c: Body, m: Body, air: boolean, setPiece: boolean, lob = 0, intoBox = false, spot?: [number, number]) {
    const a = c.p.a;
    const side = c.side;
    // offside dinilai saat bola dimainkan (v22: juga tendangan bebas, termasuk umpan silang dari tendangan bebas)
    this.judgeOffside(c);
    let tx: number;
    let ty: number;
    const vEnd = 8 + a.pas * 0.2;
    if (spot) {
      // umpan terobosan ke ruang kosong: penerima langsung berlari mengejarnya
      tx = this.wx(side, spot[0]);
      ty = this.wy(side, spot[1]);
      c.st.throughBalls++;
      m.run = Math.max(m.run, 2.5);
      m.runY = -1;
    } else if (intoBox) {
      // umpan silang bisa diblok bek yang menempel: bola sering keluar garis gawang
      const [o, od] = this.nearest(this.opponents(side), c.x, c.y);
      if (o && od < 2.2 && o.p.slot !== 'GK' && this.rng.chance(Math.min(0.8, (0.2 + o.p.a.pos * 0.01) * TUNE.crossBlock))) {
        this.blockCross(c, o);
        return;
      }
      // umpan silang: bola dilambungkan ke ruang di kotak, penerima berlari menyambutnya
      const [lx, ly] = this.crossSpot(this.fx(side, m.x), this.fy(side, m.y));
      tx = this.wx(side, lx);
      ty = this.wy(side, ly);
    } else {
      const d = Math.hypot(m.x - c.x, m.y - c.y);
      // perkiraan waktu bola sampai, lalu umpan diarahkan ke depan larinya penerima
      const T = air ? flyTime(d, lob, air && this.fx(side, m.x) > 84) : TUNE.grass > 0 ? rollTimeTo(rollV0(vEnd, d), vEnd) : (2 * d) / (rollV0(vEnd, d) + vEnd);
      const lead = setPiece && air ? 0.2 : m.run > 0 || this.t < m.go ? 1.1 : 0.7;
      // jangan mengarahkan bola ke garis: umpan panjang jatuh agak ke dalam lapangan
      const margin = air ? (d > 25 ? 6 : 4) : 2.5;
      tx = clamp(m.x + m.vx * T * lead, margin, PITCH_W - margin);
      ty = clamp(m.y + m.vy * T * lead, margin, PITCH_H - margin);
    }
    const [, pd] = this.nearest(this.opponents(c.side), c.x, c.y);
    // ditekan dari dekat: pemain yang tenang (composure) tetap mengumpan dengan akurat
    // kaki lemah membuat umpan (terutama umpan jauh dan umpan silang) kurang akurat
    const weak = !setPiece && this.rng.chance(TUNE.weakUse * 0.8) ? 1 + (20 - a.wf) * (air ? 0.06 : 0.04) : 1;
    // v18: kiper melempar bola dari tangannya (umpan pendek dari kotak sendiri): Throwing menentukan akurasinya
    const thrown = c.p.slot === 'GK' && !setPiece && !air && this.inBox(side, c.x, c.y) && Math.hypot(m.x - c.x, m.y - c.y) < 40;
    // v23 killer ball pemain kreatif: risiko meleset lebih besar, Consistency tinggi justru membuatnya lebih akurat
    const creErr = spot ? 1 + this.creRisk(c, this.creative(c)) : 1;
    // v26 arah badan: mengumpan ke belakang badan tanpa berbalik butuh Technique; lelah = kurang akurat
    let bodyK = 1;
    if (TUNE.body > 0 && !setPiece && c.p.slot !== 'GK') {
      const turn = Math.abs(angDiff(Math.atan2(ty - c.y, tx - c.x), c.face));
      bodyK = 1 + TUNE.body * (Math.max(0, turn - 0.8) * Math.max(0.05, 0.35 - a.tec * 0.012) + (1 - c.energy) * 0.6);
    }
    // v38 umpan satu sentuhan: bola yang datang kencang lebih sulit diarahkan (Technique & First Touch)
    const ft1 = this.firstTime;
    const oneK = ft1 && ft1.b === c && this.t - ft1.t < 0.25 ? 1 + clamp(ft1.v - 6, 0, 14) * 0.03 * (1.6 - (a.tec + a.ft) / 25) : 1;
    this.firstTime = null;
    // v38 Concentration rendah: sesekali umpan ceroboh tanpa ditekan siapa pun, lebih sering saat lelah
    const slip = TUNE.wt > 0 && !thrown && a.con < 16 && this.rng.chance((16 - a.con) * 0.007 * (1 + (1 - c.energy) * 2) * TUNE.wt) ? 2.6 : 1;
    const err = thrown
      ? (21 - a.thr) * 0.006
      : ((21 - wmix((a.pas + a.tec) / 2, a.pas * 0.65 + a.tec * 0.35)) * 0.006 + wmix(pd < 2 ? 0.05 - a.cmp * 0.0015 : 0, pd < 3.5 ? (0.075 - a.cmp * 0.0032) * (pd < 2 ? 1 : 0.5) : 0)) * (air ? 1.25 : 1) * weak * creErr * bodyK * oneK * slip;
    const cross = intoBox || (air && this.fx(c.side, m.x) > 84);
    this.kick(c, tx, ty, air, err, lob, !!spot, cross);
    this.pass = { from: c, to: m, air, cross, tx, ty, setPiece };
    m.tx = tx;
    m.ty = ty;
    m.sprint = true;
    c.st.passes++;
    this.lastPasser = c;
    if (!setPiece && !cross) this.moveAfterPass(c, m);
  }

  /**
   * v38 mengoper lalu bergerak: pengumpan tidak diam menonton bola, tapi lari ke ruang di depannya supaya bisa menerima
   * bola lagi (umpan satu-dua, orang ketiga). Teamwork dan Work Rate menentukan seberapa sering, Off the Ball seberapa bagus
   * ruang yang dipilih. Bek tengah dan gelandang bertahan tetap menjaga posisinya.
   */
  private moveAfterPass(c: Body, m: Body) {
    if (TUNE.passMove <= 0) return;
    const sl = c.p.slot;
    if (sl === 'GK' || isCB(sl) || c.p.role === 'hb' || c.energy < 0.4) return;
    const side = c.side;
    const a = c.p.a;
    const fx = this.fx(side, c.x);
    const fy = this.fy(side, c.y);
    const near = Math.hypot(m.x - c.x, m.y - c.y);
    if (fx < 30 || fx > 92 || near > 28) return;
    const hold = isHold(sl) || c.p.duty === 'De' ? 0.35 : isFB(sl) ? 0.7 : 1;
    if (!this.rng.chance(clamp((0.4 + (a.tea * 0.6 + a.wor * 0.4 - 10) * 0.03) * hold * TUNE.passMove, 0, 0.9))) return;
    const oppLine = this.offsideLine(side);
    const opps = this.opponents(side);
    const sd = (20 - a.otb) * 0.03;
    let best: [number, number] | null = null;
    let bv = -9;
    for (const [dx, dy] of GO_SPOTS) {
      const x = Math.min(fx + dx, oppLine - 0.5);
      const y = fy + dy;
      if (y < 3 || y > 65 || x < fx + 2) continue;
      const wx = this.wx(side, x);
      const wy = this.wy(side, y);
      const [, od] = this.nearest(opps, wx, wy);
      const v =
        this.ctrl(side, wx, wy) + (this.laneOpen(m.x, m.y, wx, wy, opps) ? 0.3 : 0) + Math.min(od, 6) * 0.03 + this.xgAt(x, y) * 1.5 + this.rng.normal(0, sd);
      if (v > bv) {
        bv = v;
        best = [x, y];
      }
    }
    if (!best) return;
    c.go = this.t + 1.6 + Math.hypot(best[0] - fx, best[1] - fy) * 0.07;
    [c.gox, c.goy] = best;
    c.think = 0;
  }

  /** Umpan silang membentur kaki bek: memantul ke arah garis gawang atau kembali ke lapangan */
  private blockCross(c: Body, o: Body) {
    const side = c.side;
    const ball = this.ball;
    const fy = this.fy(side, c.y);
    c.st.passes++;
    this.log('block', side, c.p.name);
    const fx = this.fx(side, c.x);
    if (fx > 78 && this.rng.chance(0.7)) {
      // memantul ke arah garis gawang lawan, ke sisi luar
      const out = fy < 34 ? -1 : 1;
      const tx = this.wx(side, PITCH_W + 2);
      const ty = this.wy(side, clamp(fy + out * this.rng.float(-3, 8), 1, 67));
      const d = Math.hypot(tx - c.x, ty - c.y) || 1;
      const v = rollV0(Math.sqrt(30), d * 1.3);
      ball.vx = ((tx - c.x) / d) * v;
      ball.vy = ((ty - c.y) / d) * v;
    } else {
      const ang = this.rng.float(0, Math.PI * 2);
      const v = this.rng.float(4, 8);
      ball.vx = Math.cos(ang) * v;
      ball.vy = Math.sin(ang) * v;
    }
    ball.x = c.x + this.dir(side) * 0.6;
    ball.z = 0.2;
    ball.vz = this.rng.float(0.3, 2);
    this.pass = null;
    this.owner = null;
    this.lastPasser = null;
    this.lastTouch = o;
    o.cool = 1;
    c.cool = 1;
  }

  /** Sapuan: bola ditendang jauh ke depan dan ke sayap */
  private clear(c: Body) {
    const side = c.side;
    const fx = this.fx(side, c.x);
    const fy = this.fy(side, c.y);
    const tx = this.wx(side, clamp(fx + 35 + this.rng.float(0, 15), 30, 95));
    const ty = this.wy(side, clamp(fy + (fy < 34 ? -1 : 1) * this.rng.float(5, 20), 3, 65));
    this.pass = null;
    this.judgeOffside(c);
    this.kick(c, tx, ty, true, 0.12 + (20 - c.p.a.tec) * 0.01);
    this.lastPasser = null;
  }

  /**
   * Arah terbaik membawa bola (bingkai tim): lurus ke depan, menuju gawang (memotong ke dalam), atau
   * menyusuri sayap ke garis gawang. Nilainya: kemajuan + peluang di ujung bawaan, dikurangi risiko
   * lawan sampai lebih dulu di titik itu (dihitung dari kecepatan dan antisipasi mereka).
   */
  private bestCarry(c: Body, fx: number, fy: number, progW = TUNE.progW): [number, number, number] {
    const side = c.side;
    const a = c.p.a;
    const rk = c.rk;
    const k = this.k[side];
    const opps = this.opponents(side);
    const vc = vmaxOf(c) * (0.68 + a.dri * 0.012);
    const distGoal = Math.hypot(PITCH_W - fx, 34 - fy);
    const wideMan = isWing(c.p.slot) || isWideMid(c.p.slot) || isWB(c.p.slot) || isFB(c.p.slot);
    const onFlank = Math.abs(fy - 34) > 11;
    const cands: [number, number, number][] = [];
    // lurus ke depan (sedikit ke tengah)
    cands.push([Math.min(PITCH_W - 2, fx + 9), fy + (34 - fy) * 0.12, 0]);
    // menuju gawang: pemain sayap memotong ke dalam, penyerang menusuk ke kotak
    if (fx > 55 && distGoal > 9) {
      const L = Math.min(9, distGoal - 7);
      const gx = fx + ((PITCH_W - fx) / distGoal) * L;
      const gy = fy + ((34 - fy) / distGoal) * L;
      cands.push([gx, gy, wideMan && onFlank ? rk.cutIn * 0.3 + (a.dri - 10) * 0.01 : 0]);
    }
    // pemain sayap menyusuri garis untuk umpan silang / cut-back
    if (wideMan && onFlank && fx > 62 && fx < PITCH_W - 4) {
      cands.push([Math.min(PITCH_W - 2.5, fx + 9), fy + Math.sign(fy - 34) * 1.5, rk.cross * 0.8 + (a.cro - 10) * 0.012 - rk.cutIn * 0.15]);
    }
    let best: [number, number, number] = [-9, cands[0][0], cands[0][1]];
    for (const [px, py0, bonus] of cands) {
      const py = clamp(py0, 2, 66);
      const L = Math.hypot(px - fx, py - fy) || 1;
      const tC = L / vc + 0.15;
      let risk = 0;
      for (const o of opps) {
        const ofx = this.fx(side, o.x);
        const ofy = this.fy(side, o.y);
        const tO = Math.max(0, Math.hypot(ofx - px, ofy - py) - 1.2) / vmaxOf(o) + 0.15 + (20 - o.p.a.ant) * 0.01;
        // lawan yang sampai lebih dulu di ujung bawaan baru berbahaya kalau jauh lebih dulu
        // (kalau hanya bersamaan, pembawa bola masih sempat mengumpan)
        let r = clamp((tC - tO) / 1.2, 0, 1) * 0.7;
        // lawan berdiri di jalur bawaan bola
        if (this.laneDist(fx, fy, px, py, ofx, ofy) < 1.6) r = Math.max(r, 0.8);
        if (r > risk) risk = r;
      }
      const v =
        ((px - fx) / progW) * k.prog * (this.counterPhase(side) ? 1.2 : 1) +
        this.shotProb(c, px, py, 0) * TUNE.shootV * TUNE.carryXg * (1 - risk) -
        risk * TUNE.carryRisk * (fx < 40 ? 1.5 : 1) +
        bonus;
      if (v > best[0]) best = [v, px, py];
    }
    return best;
  }

  private dribble(c: Body, tfx: number, tfy: number, space: number) {
    const side = c.side;
    const fy = this.fy(side, c.y);
    let ty = tfy + this.rng.normal(0, 1.5);
    // menghindari lawan terdekat
    const [o, od] = this.nearest(this.opponents(side), c.x, c.y);
    if (o && od < 5) ty += Math.sign(fy - this.fy(side, o.y) || 1) * 2.5;
    c.tx = this.wx(side, tfx);
    c.ty = this.wy(side, clamp(ty, 2, 66));
    // bawa bola cepat kalau ada ruang
    c.sprint = space > 5;
    // terus membawa bola sebentar sebelum menilai ulang (lebih lama untuk pemain yang suka memegang bola)
    c.cool = (0.5 + this.rng.float(0, 0.35)) * c.rk.hold;
  }

  /** Melewati lawan: bawa bola ke sisi lawan yang lebih terbuka, lalu ke belakangnya */
  private takeOn(c: Body, o: Body) {
    const side = c.side;
    const fy = this.fy(side, c.y);
    const ofx = this.fx(side, o.x);
    const ofy = this.fy(side, o.y);
    let dir = Math.sign(fy - ofy) || (fy < 34 ? -1 : 1);
    // dekat garis samping: potong ke dalam
    if ((fy < 8 && dir < 0) || (fy > 60 && dir > 0)) dir = -dir;
    c.tx = this.wx(side, Math.min(PITCH_W - 2, ofx + 4));
    c.ty = this.wy(side, clamp(ofy + dir * (2.5 + c.p.a.agi * 0.05), 2, 66));
    c.sprint = true;
    // v38 satu duel dengan bek yang sama dihitung satu kali
    const again = TUNE.wt > 0 && c.duel?.o === o && this.t - c.duel.last < 1.5;
    if (again) c.duel!.last = this.t;
    else {
      c.duel = { o, from: this.t, last: this.t };
      c.st.takeOns++;
    }
  }

  /**
   * Penalti: penendang memilih sisi (kiri/kanan, kadang tengah), kiper menebak arah saat bola ditendang.
   * Tebakan benar = peluang menyelamatkan besar (refleks kiper vs ketenangan & kemampuan penalti penendang).
   */
  private penaltyKick(c: Body) {
    const a = c.p.a;
    const gk = this.keeper((1 - c.side) as 0 | 1);
    const ga = gk?.p.a;
    const side = this.rng.chance(0.12) ? 0 : this.rng.chance(0.5) ? -1 : 1;
    // kiper dengan antisipasi tinggi sedikit lebih sering menebak dengan benar
    const read = ga ? (ga.ant - 10) * 0.012 : 0;
    const guess = this.rng.chance(0.1) ? 0 : this.rng.chance(0.5 + (side !== 0 ? read * side : 0)) ? 1 : -1;
    const miss = clamp(0.06 + (12 - a.pen) * 0.007 - (a.cmp - 10) * 0.004, 0.02, 0.16);
    const gkSkill = ga ? (ga.ref * 2 + ga.ono + ga.han) / 4 : 8;
    let save = 0;
    if (side !== 0 && guess === side) save = clamp(0.18 + (gkSkill - 10) * 0.02 - (a.pen - 10) * 0.02, 0.15, 0.65);
    else if (side === 0 && guess === 0) save = 0.85;
    else if (side !== 0 && guess === 0) save = 0.1;
    const r = this.rng.next();
    const outcome: Shot['outcome'] = r < miss ? 'miss' : r < miss + (1 - miss) * save ? 'save' : 'goal';
    // sasaran di mulut gawang (bingkai tim penendang): sisi pilihan, kiper terjun ke tebakannya
    const aimY = outcome === 'miss' ? 34 + (side || 1) * this.rng.float(GOAL_HALF + 0.3, GOAL_HALF + 1.5) : 34 + side * this.rng.float(1.9, 3.2);
    const h = outcome === 'miss' && this.rng.chance(0.4) ? this.rng.float(BAR + 0.2, BAR + 1.2) : this.rng.float(0.15, 1.6);
    const diveY = this.wy(c.side, outcome === 'save' ? aimY : 34 + guess * 2.6);
    this.shoot(c, 0.76, 0, false, true, { outcome, aimY, h, diveY });
  }

  private shoot(
    c: Body,
    xg: number,
    pressure: number,
    header = false,
    setPiece = false,
    forced?: { outcome: Shot['outcome']; aimY: number; h: number; diveY: number },
  ) {
    const side = c.side;
    const a = c.p.a;
    const opps = this.opponents(side);
    const gk = this.keeper((1 - side) as 0 | 1);
    c.st.shots++;
    c.aim = this.goalDir(c);
    c.aimAt = this.t;
    this.shots[side]++;
    this.xgFor[side] += xg;
    const fx = this.fx(side, c.x);
    const fy = this.fy(side, c.y);
    const dist = Math.hypot(PITCH_W - fx, 34 - fy);
    const goalX = this.wx(side, PITCH_W);
    // diblok bek di jalur tembakan
    let blocker: Body | null = null;
    for (const o of setPiece ? [] : opps) {
      if (o.p.slot === 'GK') continue;
      const ld = this.laneDist(c.x, c.y, goalX, 34, o.x, o.y);
      if (ld < 1.5 && Math.hypot(o.x - c.x, o.y - c.y) < 11 && this.rng.chance(0.4 + o.p.a.pos * 0.01 + (o.p.a.bra - 10) * 0.012)) {
        blocker = o;
        break;
      }
    }
    const skill = setPiece && dist > 14 ? a.fk : setPiece ? a.pen : header ? a.hea : dist < 18 ? a.fin : a.lon;
    const gkSkill = gk ? (gk.p.a.ref * 2 + gk.p.a.ono + gk.p.a.han + gk.p.a.pos) / 5 : 8;
    // kaki lemah: tidak selalu sempat memindahkan bola ke kaki terkuat (pemain dua kaki tidak terpengaruh)
    const foot = !header && !setPiece && this.rng.chance(TUNE.weakUse) ? Math.min(1, 0.45 + a.wf * 0.0275) : 1;
    let p = xg * (!setPiece && !header && dist >= 18 ? longSkillK(skill) : skillK(skill)) * wmix(0.9 + a.cmp * 0.008, 0.82 + a.cmp * 0.016) * (1 - pressure * wmix(0.25, 0.4 - a.cmp * 0.012)) * foot;
    p *= 1.3 - gkSkill * 0.03;
    // kiper yang salah posisi (jauh dari titik idealnya) lebih mudah dibobol
    if (gk) {
      const [ix, iy] = this.gkSpot(gk, 0);
      const off = Math.hypot(this.fx(gk.side, gk.x) - ix, this.fy(gk.side, gk.y) - iy);
      p *= 1 + clamp(off - 0.6, 0, 4) * TUNE.gkOff;
    }
    p *= header ? TUNE.headK : 1;
    if (!header && !setPiece && dist > 18) p *= TUNE.longK;
    // v27 badan pembela di antara penembak dan gawang menutup sudut tembakan
    if (!setPiece && !forced) p *= this.aiCone((1 - side) as 0 | 1, c.x, c.y);
    // v23 Creativity (peran bebas): cara mencetak gol yang tidak biasa (chip, tembakan melengkung): high risk high
    // reward, Consistency menentukan apakah berhasil (20 = jauh lebih sering masuk, rendah = lebih sering gagal)
    if (!header && !setPiece) p *= 1 + this.creative(c) * (a.cons - 9) * 0.04;
    // v26 menembak sambil membelakangi / menyamping dari gawang (badan belum terbuka) lebih sulit, apalagi tanpa
    // Technique; kaki yang lelah juga kurang akurat
    if (TUNE.body > 0 && !setPiece && !forced) {
      const turn = header ? 0 : Math.abs(angDiff(this.goalDir(c), c.face));
      p *= (1 - clamp((turn - 0.7) * 0.25 * (1.25 - a.tec / 20), 0, 0.5) * TUNE.body) * (1 - (1 - c.energy) * 0.25 * TUNE.body);
    }
    // fase bola mati: pertahanan sudah tersusun dan menjaga lawan satu per satu
    // v18: kiper yang komunikatif mengatur penjagaan bola mati (siapa menjaga siapa)
    if (!setPiece && this.t < this.spUntil && this.spSide === side) p *= TUNE.spK * (1 - this.gkCall((1 - side) as 0 | 1) * 0.2);
    // penalti & tendangan bebas langsung: peluangnya sudah berupa persentase nyata (tanpa pengali tembakan)
    // peluang jenuh (dari dekat pun tidak pasti gol); kiper yang menutup sudut mengurangi peluang
    p = setPiece ? clamp(p, 0.004, 0.85) : clamp(this.sat(p * TUNE.shotK, skill) * (header ? 1 : 1 - this.gkCoverAt(side, fx, fy, a)), 0.004, 0.85);
    if (!forced && !blocker) this.pGoal[side] += p;
    const onTarget = clamp(Math.max(p + 0.12, TUNE.onT + skill * foot * 0.017 - dist * 0.004 - pressure * 0.08), 0, 0.95);
    const r = this.rng.next();
    const outcome: Shot['outcome'] = forced ? forced.outcome : blocker ? 'miss' : r < p ? 'goal' : r < onTarget ? 'save' : 'miss';
    // peluang emas gagal membuat penembak frustrasi
    if (outcome !== 'goal' && xg > 0.25) this.frustrate(c, 0.12);

    // titik sasaran di mulut gawang & tinggi bola saat melewati garis
    const gy = gk ? this.fy(side, gk.y) : 34;
    let aimY: number;
    let h: number;
    if (outcome === 'goal') {
      aimY = dist < 9 ? 34 + this.rng.float(-3.2, 3.2) : gy >= 34 ? 34 - this.rng.float(1.6, 3.3) : 34 + this.rng.float(1.6, 3.3);
      h = this.rng.float(0.15, header ? 1.6 : 2.1);
    } else if (outcome === 'save') {
      aimY = clamp(gy + this.rng.normal(0, 1.3), 34 - 3.3, 34 + 3.3);
      h = this.rng.float(0.2, 2.1);
    } else if (this.rng.chance(0.55)) {
      aimY = 34 + (this.rng.chance(0.5) ? 1 : -1) * this.rng.float(GOAL_HALF + 0.4, GOAL_HALF + 4);
      h = this.rng.float(0.1, 2);
    } else {
      aimY = 34 + this.rng.float(-3.4, 3.4);
      h = this.rng.float(BAR + 0.4, BAR + 3);
    }
    if (forced) {
      aimY = forced.aimY;
      h = forced.h;
    }
    const tyWorld = this.wy(side, aimY);
    const from = this.kickFrom(c);
    const sx = from ? from[0] : c.x;
    const sy = from ? from[1] : c.y;
    const dx = goalX - sx;
    const dy = tyWorld - sy;
    const d = Math.hypot(dx, dy) || 1;
    const speed = header ? 13 + a.hea * 0.2 : setPiece && dist > 14 ? 21 + a.fk * 0.3 : 20 + skill * 0.4 + (dist > 18 ? 3 : 0);
    const tl = d / speed;
    // v22 rekan yang offside saat tembakan dilepas tetap offside kalau menyambar bola muntah (tepisan kiper, blok)
    this.judgeOffside(c);
    const ball = this.ball;
    ball.x = from ? sx : c.x + (dx / d) * 0.4;
    ball.y = from ? sy : c.y + (dy / d) * 0.4;
    ball.z = header ? 1.8 : 0.1;
    ball.vx = (dx / d) * speed;
    ball.vy = (dy / d) * speed;
    // tinggi di garis = h  ->  vz = (h - z0 + g t²/2) / t
    ball.vz = (h - ball.z + (G * tl * tl) / 2) / tl;
    const assist = this.lastPasser && this.lastPasser.side === side && this.lastPasser !== c ? this.lastPasser : undefined;
    const gkX = gk && this.fx(side, gk.x) > fx ? gk.x : this.wx(side, PITCH_W - 0.4);
    const kind = header ? 'head' : setPiece ? 'set' : dist > 18 ? 'long' : undefined;
    const sp = setPiece || (this.t < this.spUntil && this.spSide === side);
    this.shot = { by: c, outcome, assist, blocker: forced ? null : blocker, gkX, passed: false, kind, sp, diveY: forced?.diveY };
    if (outcome !== 'miss') {
      c.st.onTarget++;
      this.onTarget[side]++;
    }
    if (assist) assist.st.keyPasses++;
    this.owner = null;
    this.pass = null;
    this.lastTouch = c;
    if (gk) {
      // kiper bereaksi: refleks bagus = terjun lebih cepat; gol = kiper terlambat
      gk.dive = 1.2;
      // penalti: kiper sudah memilih arah saat bola ditendang
      gk.think = forced || outcome === 'save' ? 0 : 0.35;
      gk.sprint = true;
    }
  }

  // --- bola lepas, umpan, tembakan -------------------------------------------------

  /** v31b hambatan udara untuk bola saat ini: tembakan dan umpan silang tidak (lintasannya tetap seperti dulu) */
  private ballDrag() {
    return this.shot || this.pass?.cross ? 0 : airDrag();
  }

  private ballPhysics(live: boolean) {
    const ball = this.ball;
    const px = ball.x;
    const py = ball.y;
    const pz = ball.z;
    [ball.x, ball.y, ball.z, ball.vx, ball.vy, ball.vz] = stepBall(ball.x, ball.y, ball.z, ball.vx, ball.vy, ball.vz, this.ballDrag());
    const rx = ball.x;
    const ry = ball.y;
    const rz = ball.z;
    if (!this.inNet) this.goalFrame(px, py, pz);

    // bola di jaring: berhenti di dalam gawang
    if (this.inNet) {
      const gx = ball.x < PITCH_W / 2 ? 0 : PITCH_W;
      const depth = Math.abs(ball.x - gx);
      if (depth > NET_DEPTH - 0.2 || Math.abs(ball.y - 34) > GOAL_HALF - 0.2) {
        ball.x = gx + Math.sign(ball.x - gx || 1) * Math.min(depth, NET_DEPTH - 0.2);
        ball.y = clamp(ball.y, 34 - GOAL_HALF + 0.2, 34 + GOAL_HALF - 0.2);
        ball.vx *= -0.15;
        ball.vy *= 0.3;
      }
      ball.z = Math.min(ball.z, BAR - 0.2);
      return;
    }

    if (this.shot && live) {
      const s = this.shot;
      // diblok bek
      if (s.blocker && Math.hypot(ball.x - s.blocker.x, ball.y - s.blocker.y) < 1.1) {
        this.log('block', s.by.side, s.by.p.name);
        this.shot = null;
        if (this.rng.chance(Math.min(0.9, 0.5 * TUNE.cornerK))) {
          // terbelokkan menjauhi gawang, sering keluar garis gawang
          this.nick(s.blocker, 0.35, 1.0, 0.5);
          ball.vz *= 0.6;
          s.blocker.cool = 0.6;
        } else this.deflect(s.blocker, 7);
        return;
      }
      // tembakan melenceng yang lewat tepat di dekat kaki bek bisa terbelokkan (jadi sepak pojok kalau keluar)
      if (s.outcome === 'miss' && ball.z < 1.9) {
        for (const o of this.opponents(s.by.side)) {
          if (o.p.slot === 'GK' || o === s.blocker || s.near?.includes(o)) continue;
          if (segDist(px, py, ball.x, ball.y, o.x, o.y) > 1.2) continue;
          (s.near ??= []).push(o);
          if (this.rng.chance(0.75)) this.nick(o);
          break;
        }
      }
      // kiper menepis / menangkap di posisinya
      const gk = this.keeper((1 - s.by.side) as 0 | 1);
      const crossedGk = (px - s.gkX) * (ball.x - s.gkX) <= 0 || Math.abs(ball.x - (gk?.x ?? s.gkX)) < 0.6;
      if (s.outcome === 'save' && gk && !s.passed && crossedGk) {
        s.passed = true;
        this.save(gk, s);
        return;
      }
    }

    // melewati garis gawang
    for (const gx of [0, PITCH_W]) {
      const crossed = !((px - gx) * (rx - gx) > 0 || px === gx);
      // (v31: bola yang sudah di luar garis gawang tanpa melewatinya - mis. ditendang pemain yang berdiri di luar
      // lapangan - juga keluar; dulu bola berhenti di luar dan laga macet)
      if (!crossed && !(live && (gx === 0 ? rx < 0 : rx > PITCH_W))) continue;
      const f = crossed ? (gx - px) / (rx - px || 1) : 1;
      const yc = py + (ry - py) * f;
      const zc = pz + (rz - pz) * f;
      const attacking: 0 | 1 = this.dir(0) > 0 === (gx === PITCH_W) ? 0 : 1;
      if (live && crossed && Math.abs(yc - 34) < GOAL_HALF && zc < BAR) {
        this.goal(attacking);
        return;
      }
      if (this.shot) {
        this.log('miss', this.shot.by.side, this.shot.by.p.name);
      }
      this.shot = null;
      if (live) {
        const defending = (1 - attacking) as 0 | 1;
        const lastDef = this.lastTouch?.side === defending;
        if (lastDef) {
          this.toDead('corner', attacking, gx, yc);
          this.log('corner', attacking);
        } else this.toDead('goalkick', defending, gx, yc);
      }
      return;
    }
    // melewati garis samping
    if (live && (ball.y < -0.12 || ball.y > PITCH_H + 0.12)) {
      const side = this.lastTouch ? ((1 - this.lastTouch.side) as 0 | 1) : this.poss;
      this.toDead('throw', side, ball.x, ball.y < 0 ? 0 : PITCH_H);
      return;
    }
    // bola di luar lapangan berhenti (anak gawang)
    if (ball.x < -2 || ball.x > PITCH_W + 2 || ball.y < -2 || ball.y > PITCH_H + 2) {
      ball.vx = ball.vy = ball.vz = 0;
      ball.z = 0;
      ball.x = clamp(ball.x, -2, PITCH_W + 2);
      ball.y = clamp(ball.y, -2, PITCH_H + 2);
    }
    // (v31: tembakan yang sudah kehabisan tenaga sebelum garis gawang jadi bola biasa; dulu bola tidak bisa diambil
    // siapa pun selama status tembakan masih aktif dan laga macet)
    if (live && this.shot && Math.hypot(ball.vx, ball.vy) < 2.5 && ball.z < 1) this.shot = null;
    if (!live || this.shot) return;
    this.receive(px, py);
  }

  private save(gk: Body, s: Shot) {
    const ball = this.ball;
    gk.st.saves++;
    this.log('save', s.by.side, s.by.p.name);
    this.shot = null;
    ball.x = gk.x + (ball.x - gk.x) * 0.3;
    ball.y = clamp(ball.y, gk.y - 2, gk.y + 2);
    // bola ditepis selalu di depan garis gawang (kalau sudah lewat garis, itu gol)
    if (this.fx(gk.side, ball.x) < 0.4) ball.x = this.wx(gk.side, 0.4);
    ball.z = Math.min(ball.z, BAR - 0.3);
    const power = Math.hypot(ball.vx, ball.vy);
    const hold = clamp(0.25 + gk.p.a.han * 0.03 - (power - 22) * 0.02, 0.1, 0.85);
    if (this.rng.chance(hold)) {
      // ditangkap
      ball.x = gk.x;
      ball.y = gk.y;
      this.gain(gk);
      gk.cool = 1.4;
      return;
    }
    this.lastTouch = gk;
    gk.cool = 1.6; // kiper masih terjatuh setelah menepis (~0,6 detik tidak bisa meraih bola)
    const side = gk.side;
    const away = -this.dir((1 - side) as 0 | 1); // arah keluar dari gawang
    // v18: tepisan keluar lapangan (sepak pojok), ke samping yang aman, atau muntah ke depan gawang (bahaya);
    // Handling & Reflexes membuat bola jarang muntah ke depan
    const ga = gk.p.a;
    const kind = this.parryKind(ga);
    if (kind === 'wide') {
      // ditepis ke samping, menjauh dari mulut gawang
      const sy = ball.y >= 34 ? 1 : -1;
      ball.vx = away * this.rng.float(2, 5);
      ball.vy = sy * this.rng.float(7, 11);
      ball.vz = this.rng.float(0.3, 2);
      return;
    }
    if (kind === 'out') {
      // ditepis melewati tiang: bola keluar garis gawang di luar tiang -> sepak pojok
      const sy = ball.y >= 34 ? 1 : -1;
      const cy = 34 + sy * (GOAL_HALF + this.rng.float(1, 3));
      const bfx = this.fx(side, ball.x);
      // titik di garis gawang di luar tiang, lalu bola terus bergerak ke arah yang sama
      const tgx = this.wx(side, -1.2);
      const tgy = cy + (cy - ball.y) * (1.2 / Math.max(bfx, 0.4));
      const d = Math.hypot(tgx - ball.x, tgy - ball.y) || 1;
      const v = this.rng.float(10, 14);
      ball.vx = ((tgx - ball.x) / d) * v;
      ball.vy = ((tgy - ball.y) / d) * v;
      ball.vz = this.rng.float(0.3, 1.2);
    } else {
      // ditepis ke depan: bola muntah di depan gawang
      ball.vx = away * this.rng.float(4, 9);
      ball.vy = this.rng.normal(0, 4);
      ball.vz = this.rng.float(0.5, 3);
    }
  }

  /** v18 arah tepisan kiper: keluar lapangan, ke samping (aman), atau muntah ke depan gawang (bahaya) */
  parryKind(a: EAttrs): 'out' | 'wide' | 'danger' {
    const r = this.rng.next();
    if (r < TUNE.parryOut) return 'out';
    const danger = clamp(0.5 - (a.han - 10) * 0.025 - (a.ref - 10) * 0.012, 0.15, 0.8);
    return r < TUNE.parryOut + (1 - TUNE.parryOut) * danger ? 'danger' : 'wide';
  }

  private goal(side: 0 | 1) {
    const s = this.shot;
    const ball = this.ball;
    const opp = (1 - side) as 0 | 1;
    const gk = this.keeper(opp);
    this.score[side]++;
    if (gk) gk.st.conceded++;
    for (const b of this.onPitch[opp]) this.frustrate(b, 0.15);
    for (const b of this.onPitch[side]) b.frus = Math.max(0, b.frus - 0.2);
    if (s?.sp && s.by.side === side) this.setPieceGoals++;
    // pencetak gol untuk selebrasi (gol bunuh diri: tanpa selebrasi pencetak)
    const scorer = s && s.by.side === side ? s.by : this.lastTouch?.side === side ? this.lastTouch : null;
    this.celeb = { side, scorer };
    if (s && s.by.side === side) {
      s.by.st.goals++;
      if (s.kind === 'long') s.by.st.longGoals++;
      else if (s.kind === 'set') s.by.st.setGoals++;
      else if (s.kind === 'head') s.by.st.headGoals++;
      if (s.assist) s.assist.st.assists++;
      this.log('goal', side, s.by.p.name, s.assist?.p.name);
    } else {
      const lt = this.lastTouch;
      if (lt && lt.side === side) {
        lt.st.goals++;
        this.log('goal', side, lt.p.name);
      } else this.log('goal', side, lt?.p.name ?? '', undefined, true);
    }
    this.shot = null;
    this.pass = null;
    this.owner = null;
    this.offPos = null;
    this.inNet = true;
    // bola sudah melewati garis: tahan di dalam jaring (tidak tembus ke belakang gawang)
    const gx = ball.x < PITCH_W / 2 ? 0 : PITCH_W;
    const out = gx === 0 ? -1 : 1;
    ball.x = gx + out * clamp(Math.abs(ball.x - gx), 0.3, NET_DEPTH - 0.2);
    ball.y = clamp(ball.y, 34 - GOAL_HALF + 0.2, 34 + GOAL_HALF - 0.2);
    ball.z = Math.min(ball.z, BAR - 0.2);
    ball.vx *= 0.6;
    ball.vy *= 0.6;
    this.pause = CELEBRATE;
    this.kickoffAfter = opp;
  }

  /** Bola lepas / umpan: siapa yang menguasai atau memotongnya */
  private receive(px: number, py: number) {
    const ball = this.ball;
    const sp = Math.hypot(ball.vx, ball.vy);
    const pass = this.pass;
    let best: Body | null = null;
    let bd = Infinity;
    const nt = this.noTouch && this.t < this.noTouch.until ? this.noTouch.side : -1;
    if (this.noRe && this.lastTouch !== this.noRe) this.noRe = null;
    const op = this.offPos;
    for (const b of this.active()) {
      if (pass && b === pass.from && sp > 3) continue;
      // pengambil bola mati belum boleh menyentuh bola lagi; pemain yang sadar dirinya offside membiarkan bola
      if (b === this.noRe) continue;
      if (op && op.side === b.side && op.leave.includes(b) && !(pass && b === pass.to)) continue;
      if (b.side === nt) continue;
      if (b.cool > (b.p.slot === 'GK' ? 1 : 0.5)) continue; // baru saja dilewati / kiper masih terjatuh
      const hands = b.p.slot === 'GK' && this.inBox(b.side, b.x, b.y);
      // tinggi badan menambah jangkauan: pemain jangkung menyundul bola yang lewat di atas kepala pemain lain
      const tall = (b.p.a.hgt - (hands ? 188 : 180)) * 0.01;
      let reach = hands ? 1.5 + b.p.a.aer * 0.02 + tall * 0.8 : footReach(b);
      // v31 bola cepat yang lewat di dekat lawan: butuh waktu reaksi (Anticipation membaca umpan lebih awal)
      if (TUNE.ground > 0 && !hands && pass && b.side !== pass.from.side && ball.z < 0.5) {
        reach *= clamp(1.2 - sp * 0.03 + (b.p.a.ant - 10) * 0.02, 0.5, 1);
      }
      const zMax = hands ? 2.4 + b.p.a.aer * 0.03 + tall : 1.3 + (b.p.a.hea + b.p.a.jmp) * 0.025 + tall;
      if (ball.z > zMax) continue;
      // jarak ke lintasan bola selama langkah ini (bola cepat tidak boleh "menembus" pemain)
      const d = segDist(px, py, ball.x, ball.y, b.x, b.y);
      if (d > reach) continue;
      const pri = pass && b === pass.to ? d - 0.4 : d;
      if (pri < bd) {
        bd = pri;
        best = b;
      }
    }
    if (!best) {
      if (pass && sp < 0.5) this.pass = null;
      return;
    }
    // v18: kiper ikut menyambut bola atas di kotaknya (tangan menjangkau lebih tinggi dari kepala penyerang)
    if (ball.z > 1.3 && best.p.slot !== 'GK' && pass && pass.from.side === best.side) {
      const gk = this.keeper((1 - best.side) as 0 | 1);
      if (gk && gk.cool <= 1 && gk.side !== nt && this.inBox(gk.side, gk.x, gk.y)) {
        const ga = gk.p.a;
        const reach = 1.5 + ga.aer * 0.02 + (ga.hgt - 188) * 0.008;
        // penyerang yang jangkung & jago melompat masih bisa mendahului tangan kiper
        const ba = best.p.a;
        const jump = (ba.hea + ba.jmp) / 2 + (ba.hgt - 180) * 0.15 - 10;
        if (
          segDist(px, py, ball.x, ball.y, gk.x, gk.y) < reach + 0.4 &&
          this.rng.chance(clamp(0.5 + (ga.cmd + ga.aer - 20) * 0.015 - jump * 0.04, 0.15, 0.85))
        ) {
          this.highBall(gk);
          return;
        }
      }
    }
    // duel udara: lawan di dekatnya ikut melompat, yang lebih kuat di udara menang
    let duel = false;
    if (ball.z > 1.3 && best.p.slot !== 'GK') {
      const aerial = (b: Body) => b.p.a.hea + b.p.a.jmp * 0.7 + b.p.a.str * 0.3 + b.p.a.bra * 0.25 + (b.p.a.hgt - 180) * TUNE.height;
      for (const o of this.opponents(best.side)) {
        if (o.p.slot === 'GK' || o.cool > 0.5 || o.side === nt) continue;
        if (segDist(px, py, ball.x, ball.y, o.x, o.y) > 1.9) continue;
        if (ball.z > 1.3 + (o.p.a.hea + o.p.a.jmp) * 0.025 + (o.p.a.hgt - 180) * 0.01) continue;
        // pembela menghadap bola: sedikit lebih unggul
        const defBonus = pass && o.side !== pass.from.side ? 0.08 : pass && best.side !== pass.from.side ? -0.08 : 0;
        // v26 duel udara dari selisih kemampuan (poin atribut; bobot aerial berjumlah 2,25)
        const pAir =
          TUNE.duel > 0
            ? clamp(duelP((aerial(o) - aerial(best)) / 2.25 + defBonus * 16, 0.5, 1), 0.08, 0.92)
            : clamp(0.5 + (aerial(o) - aerial(best)) * 0.025 + defBonus, 0.15, 0.85);
        if (this.rng.chance(pAir)) {
          best = o;
          duel = true;
        }
        best.st.aerialWon = (best.st.aerialWon ?? 0) + 1;
        break;
      }
    }
    // v18: penyerang yang kuat di udara (dan jangkung) kadang mendahului kiper yang keluar menyambut bola
    if (ball.z > 1.3 && best.p.slot === 'GK' && pass && pass.from.side !== best.side && this.inBox(best.side, best.x, best.y)) {
      const ga = best.p.a;
      const keepAir = ga.aer + ga.cmd * 0.5 + (ga.hgt - 188) * TUNE.height;
      for (const o of this.opponents(best.side)) {
        if (o.cool > 0.5 || o.side === nt) continue;
        if (segDist(px, py, ball.x, ball.y, o.x, o.y) > 1.4) continue;
        if (ball.z > 1.3 + (o.p.a.hea + o.p.a.jmp) * 0.025 + (o.p.a.hgt - 180) * 0.01) continue;
        const oa = o.p.a;
        const att = oa.hea + oa.jmp * 0.7 + oa.bra * 0.25 + (oa.hgt - 180) * TUNE.height;
        if (this.rng.chance(clamp(0.15 + (att - keepAir) * 0.03, 0.04, 0.5))) {
          best = o;
          best.st.aerialWon = (best.st.aerialWon ?? 0) + 1;
        }
        break;
      }
    }
    const a = best.p.a;
    const side = best.side;
    const high = ball.z > 1.3;
    const hands = best.p.slot === 'GK' && this.inBox(side, best.x, best.y);

    // offside: rekan yang berdiri offside saat bola terakhir dimainkan rekan setimnya ikut memainkan bola
    // (juga bola muntah dari tepisan kiper / pantulan lawan): tendangan bebas tidak langsung di tempat itu
    if (op && op.side === side && op.list.includes(best)) {
      best.st.offsides++;
      this.log('offside', side, best.p.name);
      this.toDead('free', (1 - side) as 0 | 1, best.x, best.y, 0.9);
      this.dead!.indirect = true;
      this.dead!.offside = TUNE.offFk > 0;
      return;
    }

    // v18: kiper menyambut bola atas lawan di kotaknya: menangkap atau meninju
    if (pass && side !== pass.from.side && hands && high) {
      this.highBall(best);
      return;
    }
    if (pass && side !== pass.from.side) {
      // memotong umpan
      let p = hands
        ? 0.6 + a.cmd * 0.015
        : high
          ? 0.35 + (a.hea + a.jmp) / 60
          : 0.22 + (a.ant + a.pos) / 100 - sp / 70;
      if (!hands && !high && TUNE.duel > 0) {
        // v26 membaca umpan (Anticipation, Positioning, Agility, Decisions) vs kualitas umpan (Passing, Technique,
        // Vision); bola cepat lebih sulit dipotong, bola yang datang dari belakang badan (tidak terlihat) juga
        const pa = pass.from.p.a;
        const read = wmix(a.ant * 0.45 + a.pos * 0.3 + a.agi * 0.15 + a.dec * 0.1, a.ant * 0.42 + a.pos * 0.4 + a.agi * 0.06 + a.dec * 0.12);
        const qual = pa.pas * 0.6 + pa.tec * 0.25 + pa.vis * 0.15;
        const unseen = TUNE.body > 0 && sp > 2 && Math.abs(angDiff(Math.atan2(-ball.vy, -ball.vx), best.face)) > 1.9 ? 2.5 : 0;
        p = duelP(read - qual - (sp - 12) * 0.35 - unseen, 0.29, 0.92);
      }
      if (duel || this.rng.chance(clamp(p, TUNE.duel > 0 ? 0.06 : 0.1, 0.92))) {
        best.st.interceptions++;
        const bfx = this.fx(side, best.x);
        // umpan ke kotak dipotong dekat garis gawang: sering dibuang ke luar (sepak pojok)
        const intoBox = pass.cross || this.fx(pass.from.side, pass.tx) > 86;
        if (!hands && intoBox && bfx < (high ? 18 : 12) && this.rng.chance(Math.min(0.9, (high ? 0.55 : 0.5) * TUNE.cornerK))) this.behind(best, high);
        else if (high && !hands && bfx < 35) this.header(best, true);
        else this.gain(best, !hands);
      } else if (this.rng.chance(TUNE.ground > 0 ? (bd < 0.45 ? 0.6 : 0.15) : 0.4)) {
        this.deflect(best, 5);
      } else {
        best.cool = 0.6; // bola lolos dari jangkauannya
      }
      return;
    }

    // bola lepas di kotak sendiri: kiper menangkap dengan tangan
    if (hands) {
      if (this.rng.chance(clamp(0.6 + a.han * 0.02 - (high ? 0.1 : 0), 0.4, 0.97))) {
        if (pass) pass.from.st.passesOk += pass.from.side === side ? 1 : 0;
        this.gain(best);
        best.cool = 1.2;
      } else this.deflect(best, 4);
      return;
    }

    if (high) {
      const fx = this.fx(side, best.x);
      // sundulan: menyerang dari umpan silang = tembakan, di daerah sendiri = sapuan
      if (pass?.cross && fx > 88 && pass.from.side === side) {
        this.gain(best);
        this.shoot(best, this.xgAt(fx, this.fy(side, best.y)) * 0.85, 0.5, true);
        pass.from.st.passesOk++;
        return;
      }
      if (fx < 40) {
        // bola atas di depan gawang sendiri: kadang disundul ke luar garis gawang
        if (fx < 12 && Math.abs(this.fy(side, best.y) - 34) < 22 && this.rng.chance(Math.min(0.9, 0.35 * TUNE.cornerK))) this.behind(best, true);
        else this.header(best, false);
        return;
      }
    }
    const [mk, pd] = this.nearest(this.opponents(side), best.x, best.y);
    let control = 0.78 + (a.ft + a.tec) / 100 - (pd < 1.5 ? 0.12 : 0) - Math.max(0, sp - 18) / 60 - (high ? 0.12 : 0);
    if (TUNE.duel > 0) {
      // v26 kontrol bola: First Touch & Technique vs sulitnya bola (kecepatan, bola atas, ditempel lawan - Composure
      // menenangkan, bola datang dari belakang badan tanpa sempat scanning)
      const unseen =
        TUNE.body > 0 && sp > 2 && Math.abs(angDiff(Math.atan2(-ball.vy, -ball.vx), best.face)) > 1.9 && this.t - best.scan > TUNE.scanMem ? 2 : 0;
      const hard = 5 + Math.max(0, sp - 10) * 0.35 + (high ? 3 : 0) + (pd < 1.5 ? 3.5 - a.cmp * 0.1 : pd < 3 ? 1.2 : 0) + unseen +
        // v38 Marking: penjaga yang rapat mengganggu sentuhan pertama
        (TUNE.wt > 0 && mk && pd < 2.5 ? clamp((mk.p.a.mar - 8) * 0.22, 0, 2.6) * TUNE.wt : 0);
      control = duelP(wmix(a.ft * 0.6 + a.tec * 0.4, a.ft * 0.8 + a.tec * 0.2) - hard, wmix(0.88, 0.85), 0.99);
    }
    if (this.rng.chance(clamp(control, TUNE.duel > 0 ? 0.3 : 0.35, 0.98))) {
      if (pass && pass.from.side === side) pass.from.st.passesOk++;
      this.gain(best, true);
    } else if (TUNE.loose > 0) {
      // v30 sentuhan pertama yang buruk: bola memantul makin jauh kalau bolanya kencang dan First Touch-nya buruk, dan
      // pemainnya butuh waktu untuk mengejar (Agility). Bola jadi bola liar: siapa yang lebih dulu sampai yang dapat
      this.deflect(best, 4 + Math.max(0, sp - 6) * 0.35 + (20 - a.ft) * 0.15);
      best.cool = 0.95 + (20 - a.agi) * 0.02;
      this.looseBy = { b: best, t: this.t };
    } else {
      this.deflect(best, 4);
    }
  }

  /**
   * v18 kiper menyambut bola atas (umpan silang, sepak pojok): menangkap (Handling, Aerial Reach) atau meninju
   * (Punching; lebih sering kalau kotak penuh pemain). Gagal = bola lepas di depan gawang. Kiper eksentrik
   * kadang salah membaca bola dan tidak menyentuhnya sama sekali.
   */
  private highBall(gk: Body) {
    let crowd = 0;
    for (const o of this.opponents(gk.side)) if (Math.hypot(o.x - gk.x, o.y - gk.y) < 2.5) crowd++;
    const res = this.highBallResult(gk.p.a, crowd);
    const ball = this.ball;
    if (res === 'miss') {
      gk.cool = 0.8;
      return;
    }
    this.pass = null;
    if (res === 'spill') {
      this.deflect(gk, 3);
      return;
    }
    gk.st.interceptions++;
    gk.st.aerialWon = (gk.st.aerialWon ?? 0) + 1;
    if (res === 'catch') {
      this.gain(gk);
      gk.cool = 1.2;
      return;
    }
    // meninju bola = memainkan bola dengan sengaja
    this.offPos = null;
    // tinju menjauh dari gawang, condong ke sisi tempat bola datang
    const out = -this.dir((1 - gk.side) as 0 | 1);
    const sy = Math.sign(ball.y - 34) || 1;
    const ang = this.rng.float(0.15, 0.7) * sy;
    const v = this.rng.float(13, 18);
    this.owner = null;
    this.lastTouch = gk;
    ball.vx = out * Math.cos(ang) * v;
    ball.vy = Math.sin(ang) * v;
    ball.vz = this.rng.float(3.5, 6);
    gk.cool = 0.8;
  }

  /** v18 hasil kiper menyambut bola atas, dengan `crowd` lawan di dekatnya */
  highBallResult(a: EAttrs, crowd: number): 'catch' | 'spill' | 'punch' | 'miss' {
    if (this.rng.chance(Math.max(0, a.ecc - 8) * 0.008)) return 'miss';
    if (this.rng.chance(clamp((a.pun / 20) * 0.6 + crowd * 0.12, 0.05, 0.9))) {
      return this.rng.chance(clamp(0.72 + (a.aer - 10) * 0.015 - crowd * 0.04, 0.4, 0.95)) ? 'punch' : 'spill';
    }
    return this.rng.chance(clamp(0.74 + (a.han - 10) * 0.02 + (a.aer - 10) * 0.01 - crowd * 0.07, 0.35, 0.96)) ? 'catch' : 'spill';
  }

  /** Sundulan menjauh dari gawang sendiri */
  private header(b: Body, intercept: boolean) {
    const side = b.side;
    const fx = this.fx(side, b.x);
    const fy = this.fy(side, b.y);
    const tx = this.wx(side, clamp(fx + 15 + b.p.a.hea, 10, 90));
    const ty = this.wy(side, clamp(fy + (fy < 34 ? -1 : 1) * this.rng.float(4, 14), 2, 66));
    this.pass = null;
    this.lastPasser = null;
    if (!intercept) this.poss = side;
    this.judgeOffside(b);
    this.kick(b, tx, ty, true, 0.18 + (20 - b.p.a.hea) * 0.012, -0.2);
    this.ball.z = 1.8;
    b.cool = 0.4;
  }

  /**
   * Bek membuang bola ke luar garis gawangnya sendiri, selalu di luar tiang (jadi sepak pojok,
   * bukan gol bunuh diri).
   */
  private behind(b: Body, high: boolean) {
    const side = b.side;
    const ball = this.ball;
    const bfx = Math.max(this.fx(side, ball.x), 0.6);
    const bfy = this.fy(side, ball.y);
    const sy = bfy >= 34 ? 1 : -1;
    // titik saat bola melewati garis gawang: di luar tiang, lalu sasaran 3 m di belakang garis
    const yc = 34 + sy * (GOAL_HALF + this.rng.float(1.5, 11));
    const ty = clamp(bfy + ((yc - bfy) * (bfx + 3)) / bfx, -1.5, PITCH_H + 1.5);
    const tx = this.wx(side, -3);
    const twy = this.wy(side, ty);
    const d = Math.hypot(tx - ball.x, twy - ball.y) || 1;
    // cukup keras supaya bola masih bergulir saat melewati garis
    const v = Math.max(this.rng.float(9, 14), rollV0(Math.sqrt(40), d * 1.3));
    ball.vx = ((tx - ball.x) / d) * v;
    ball.vy = ((twy - ball.y) / d) * v;
    ball.z = high ? Math.max(ball.z, 1.5) : 0.1;
    ball.vz = high ? this.rng.float(1, 3) : this.rng.float(0, 1);
    this.pass = null;
    this.owner = null;
    this.lastPasser = null;
    this.lastTouch = b;
    this.noTouch = { side, until: this.t + 2.5 };
    b.cool = 0.6;
  }

  /** Tembakan sedikit terbelokkan kaki bek: arah berubah menjauhi gawang, bola melambat */
  private nick(o: Body, min = 0.08, max = 0.25, keep = 0.8) {
    const ball = this.ball;
    this.lastTouch = o;
    const goalX = ball.vx > 0 ? PITCH_W : 0;
    const ang = this.rng.float(min, max);
    let best: [number, number] = [ball.vx, ball.vy];
    let far = -1;
    for (const a of [ang, -ang]) {
      const vx = (ball.vx * Math.cos(a) - ball.vy * Math.sin(a)) * keep;
      const vy = (ball.vx * Math.sin(a) + ball.vy * Math.cos(a)) * keep;
      const tLine = (goalX - ball.x) / (vx || 1e-6);
      const yc = tLine > 0 ? Math.abs(ball.y + vy * tLine - 34) : 99;
      if (yc > far) {
        far = yc;
        best = [vx, vy];
      }
    }
    [ball.vx, ball.vy] = best;
    ball.vz *= 0.7;
  }

  /**
   * Rangka gawang untuk bola yang bukan gol: jaring samping, atap, dan jaring belakang menahan bola,
   * jadi bola melenceng tidak terlihat "masuk" ke dalam gawang.
   */
  private goalFrame(px: number, py: number, pz: number) {
    const ball = this.ball;
    const gx = ball.x < PITCH_W / 2 ? 0 : PITCH_W;
    const out = gx === 0 ? -1 : 1;
    const inGoal = (x: number, y: number, z: number) => {
      const depth = (x - gx) * out;
      return depth > 0 && depth <= NET_DEPTH && Math.abs(y - 34) < GOAL_HALF && z < BAR;
    };
    const was = inGoal(px, py, pz);
    const now = inGoal(ball.x, ball.y, ball.z);
    if (was === now) return;
    const pDepth = (px - gx) * out;
    if (now) {
      // masuk lewat mulut gawang: urusan cek gol
      if (pDepth <= 0) {
        const f = (gx - px) / (ball.x - px || 1);
        if (Math.abs(py + (ball.y - py) * f - 34) < GOAL_HALF && pz + (ball.z - pz) * f < BAR) return;
      }
      if (pz >= BAR) {
        // jatuh di atap jaring lalu menggelinding ke belakang
        ball.z = BAR + 0.02;
        ball.vz = Math.abs(ball.vz) * 0.2;
        ball.vx = out * Math.max(Math.abs(ball.vx) * 0.5, 2);
        ball.vy *= 0.5;
      } else if (Math.abs(py - 34) >= GOAL_HALF) {
        // kena jaring samping dari luar
        const sy = Math.sign(py - 34);
        ball.y = 34 + sy * (GOAL_HALF + 0.12);
        ball.vy = sy * Math.abs(ball.vy) * 0.15;
        ball.vx *= 0.35;
      } else {
        // kena jaring belakang dari luar
        ball.x = gx + out * (NET_DEPTH + 0.12);
        ball.vx = out * Math.abs(ball.vx) * 0.15;
        ball.vy *= 0.4;
      }
    } else if (was && (ball.x - gx) * out > 0) {
      // bola mati yang sudah di dalam gawang tertahan jaring
      ball.x = gx + out * clamp((ball.x - gx) * out, 0.2, NET_DEPTH - 0.15);
      ball.y = clamp(ball.y, 34 - GOAL_HALF + 0.15, 34 + GOAL_HALF - 0.15);
      ball.z = Math.min(ball.z, BAR - 0.15);
      ball.vx *= -0.2;
      ball.vy *= 0.3;
      ball.vz = Math.min(ball.vz, 0);
    }
  }

  private deflect(b: Body, speed: number) {
    // sentuhan rekan setim = penilaian offside baru; bola memantul dari lawan (tidak sengaja) tidak menghapus offside
    if (!this.offPos || this.offPos.side === b.side) this.judgeOffside(b);
    this.pass = null;
    this.owner = null;
    this.lastTouch = b;
    const ball = this.ball;
    let ang = 0;
    let ux = 0;
    let uy = 0;
    if (TUNE.bounce > 0) {
      // v26 bola memantul menjauhi badan yang menyentuhnya dan membawa sebagian arah larinya (masih ada faktor untung)
      const bx = ball.x - b.x;
      const by = ball.y - b.y;
      const bl = Math.hypot(bx, by);
      if (bl > 0.05) {
        ux = bx / bl;
        uy = by / bl;
      }
      const s0 = Math.hypot(ball.vx, ball.vy);
      if (s0 > 1) {
        ux += (ball.vx / s0) * 0.8;
        uy += (ball.vy / s0) * 0.8;
      }
    }
    if (Math.hypot(ux, uy) > 0.2) ang = Math.atan2(uy, ux) + this.rng.normal(0, 0.9);
    else ang = this.rng.float(0, Math.PI * 2);
    const v = this.rng.float(speed * 0.4, speed);
    ball.vx = Math.cos(ang) * v;
    ball.vy = Math.sin(ang) * v;
    ball.vz = this.rng.float(0, 3);
    b.cool = 0.6;
  }

  /** Bola mati: bola masih bergerak keluar, lalu ditaruh di titik restart */
  private toDead(kind: RestartKind, side: 0 | 1, x: number, y: number, t = kind === 'throw' ? 0.5 : 0.9) {
    this.dead = { kind, side, x, y, t };
    this.offPos = null;
    this.noRe = null;
    this.pass = null;
    this.owner = null;
    this.poss = side;
    if (kind === 'free') {
      const b = this.ball;
      b.vx *= 0.3;
      b.vy *= 0.3;
    }
  }

  private setRestart(d: Dead) {
    const ball = this.ball;
    const { side, kind } = d;
    let x = clamp(d.x, 0, PITCH_W);
    let y = clamp(d.y, 0, PITCH_H);
    if (kind === 'goalkick') {
      x = this.wx(side, 5.5);
      y = this.wy(side, 34 + Math.sign(this.fy(side, d.y) - 34 || 1) * 6);
    } else if (kind === 'corner') {
      x = this.wx(side, PITCH_W - 0.3);
      y = y < 34 ? 0.3 : PITCH_H - 0.3;
    } else if (kind === 'throw') {
      x = clamp(x, 1, PITCH_W - 1);
      y = y < 34 ? 0 : PITCH_H;
    } else if (kind === 'free') {
      x = clamp(x, 1, PITCH_W - 1);
      y = clamp(y, 1, PITCH_H - 1);
    }
    let direct = false;
    let cross = false;
    let k: RestartKind = kind;
    if (kind === 'free') {
      // pelanggaran di kotak penalti lawan = penalti
      const fx = this.fx(side, x);
      const dist = Math.hypot(PITCH_W - fx, 34 - this.fy(side, y));
      if (fx > PITCH_W - BOX_X && Math.abs(this.fy(side, y) - 34) < BOX_Y) {
        k = 'penalty';
        x = this.wx(side, PITCH_W - 11);
        y = 34;
        this.log('penalty', side);
      } else {
        const wide = Math.abs(this.fy(side, y) - 34);
        direct = !d.indirect && fx > 74 && dist < 30 && wide < 18 && this.rng.chance(0.7);
        if (direct) this.log('freekick', side);
        // tendangan bebas dari sayap / agak jauh di sepertiga akhir: diumpan ke kotak
        else cross = fx > 68;
      }
    }
    ball.x = x;
    ball.y = y;
    ball.z = 0;
    ball.vx = ball.vy = ball.vz = 0;
    this.owner = null;
    this.pass = null;
    this.shot = null;
    this.poss = side;
    // kiper menaruh bola dan menunggu rekan menyebar sebelum tendangan gawang
    const wait = k === 'throw' ? 0.3 : k === 'penalty' ? 2 : k === 'goalkick' ? 1.5 : k === 'corner' || cross ? 1.2 : 0.8;
    this.restart = { side, x, y, wait, kind: k, direct, cross, indirect: d.indirect, offside: d.offside };
    // v34 tendangan bebas offside: tim naik (lihat pushRef)
    this.fkPush = d.offside && k === 'free' ? { side, fx: this.fx(side, x), until: Infinity } : null;
    this.offPos = null;
    if (k === 'corner') {
      this.corners[side]++;
      let r = this.rng.next();
      this.restart.routine = CORNER_ROUTINES.find(([, w]) => (r -= w) < 0)?.[0] ?? 'mix';
    }
  }

  private best(list: Body[], f: (a: EAttrs) => number): Body | null {
    let b: Body | null = null;
    for (const q of list) if (q.p.slot !== 'GK' && (!b || f(q.p.a) > f(b.p.a))) b = q;
    return b;
  }

  /** Pengambil bola mati yang sedang berlangsung */
  private restartTaker(): Body | null {
    const r = this.restart ?? this.dead;
    if (!r) return null;
    const team = this.mates(r.side);
    const restart = this.restart;
    if (r.kind === 'goalkick') return this.keeper(r.side) ?? this.nearest(team, r.x, r.y)[0];
    if (r.kind === 'kickoff') return team.find((b) => isST(b.p.slot)) ?? team[team.length - 1];
    const crosser = (list: Body[]) => this.best(list, (a) => a.cro * 2 + a.fk) ?? this.best(team, (a) => a.cro);
    if (r.kind === 'corner') return crosser(team.filter((b) => isWing(b.p.slot) || isWideMid(b.p.slot) || isBox(b.p.slot) || b.p.slot === 'AM' || isFB(b.p.slot)));
    if (r.kind === 'penalty') return this.best(team, (a) => a.pen * 2 + a.cmp);
    if (restart?.direct) return this.best(team, (a) => a.fk * 2 + a.lon);
    if (restart?.cross) return crosser(team.filter((b) => !isCB(b.p.slot) && !isST(b.p.slot) && !isHold(b.p.slot)));
    // v34 tendangan bebas offside: diambil bek terdekat (yang lain naik ke depan)
    if (restart?.offside) {
      const [d, dd] = this.nearest(team.filter((b) => isDef(b.p.slot)), r.x, r.y);
      if (d && dd < 30) return d;
    }
    return this.nearest(team.filter((b) => b.p.slot !== 'GK'), r.x, r.y)[0];
  }

  private doRestart() {
    const r = this.restart!;
    const team = this.mates(r.side);
    const taker = this.restartTaker();
    if (!taker) return;
    // pengambil berdiri sedikit di belakang bola (penalti: mengambil ancang-ancang beberapa langkah ke belakang)
    const pen = r.kind === 'penalty';
    const back = r.kind === 'throw' ? 0 : pen ? (r.runup !== undefined ? 0.5 : 3.4) : 0.6;
    const gxOwn = this.wx(r.side, 0);
    const dd = Math.hypot(r.x - gxOwn, r.y - 34) || 1;
    taker.tx = r.x + ((gxOwn - r.x) / dd) * back;
    taker.ty = r.y + ((34 - r.y) / dd) * back + (pen && r.runup === undefined ? (taker.p.a.wf < 10 ? 1.4 : -1.4) : 0);
    taker.sprint = !pen && Math.hypot(taker.x - r.x, taker.y - r.y) > 3;
    taker.think = 0.3;
    // v23 pengambil bola mati menghadap lapangan dan sudah melihat sekeliling
    taker.face = this.goalDir(taker);
    taker.scan = this.t;
    if (pen && r.runup !== undefined) {
      // peluit sudah ditiup: penendang berlari ke bola, kiper bergoyang di garis menunggu
      r.runup += DT;
      if (Math.hypot(taker.x - taker.tx, taker.y - taker.ty) > 0.45 && r.runup < 2.5) return;
      taker.x = taker.tx;
      taker.y = taker.ty;
      this.restart = null;
      this.taking = r.kind;
      this.noRe = taker;
      this.ball.x = r.x;
      this.ball.y = r.y;
      this.lastTouch = taker;
      this.poss = r.side;
      this.gain(taker);
      this.penaltyKick(taker);
      return;
    }
    r.wait -= DT;
    r.setup = (r.setup ?? 0) + DT;
    // pergantian pemain belum selesai (yang keluar belum melewati garis / pengganti belum di posisinya):
    // wasit menunggu, jam berhenti
    if (this.entering > 0 && r.setup < 30) return;
    const d = Math.hypot(taker.x - taker.tx, taker.y - taker.ty);
    if (r.wait > 0 || (d > 1 && r.wait > -3)) return;
    const max = SETUP_MAX[r.kind];
    if (max !== undefined && r.setup < max) {
      // jam berhenti: wasit baru meniup peluit setelah semua pemain sampai di posisinya
      const tol = SETUP_TOL[r.kind] ?? 2.2;
      for (const b of this.active()) if (b !== taker && Math.hypot(b.x - b.tx, b.y - b.ty) > tol) return;
    } else if ((r.kind === 'corner' || r.cross) && r.wait > -4) {
      // tunggu bek tengah naik ke kotak
      for (const cb of team) if (isCB(cb.p.slot) && Math.hypot(cb.x - cb.tx, cb.y - cb.ty) > 3) return;
    }
    if (pen) {
      // semua siap: wasit meniup peluit, penendang mulai berlari dari ancang-ancangnya
      r.runup = 0;
      return;
    }
    taker.x = taker.tx;
    taker.y = taker.ty;
    this.restart = null;
    // v22 jenis bola mati yang sedang diambil (offside tidak berlaku langsung dari tendangan gawang, lemparan, sepak pojok)
    this.taking = r.kind;
    // pengambil tidak boleh menyentuh bola lagi sebelum disentuh pemain lain (Law 13, 15, 16, 17)
    this.noRe = taker;
    const ball = this.ball;
    ball.x = r.x;
    ball.y = r.y;
    this.lastTouch = taker;
    this.poss = r.side;
    if (r.kind === 'kickoff') {
      this.log('kickoff', r.side);
      const mate = team.filter((b) => b !== taker && (isCentralMid(b.p.slot) || isST(b.p.slot))).sort((p, q) => Math.hypot(p.x - 52.5, p.y - 34) - Math.hypot(q.x - 52.5, q.y - 34))[0];
      if (mate) this.passTo(taker, mate, false, true);
      else this.gain(taker);
    } else if (r.direct) {
      this.gain(taker);
      this.shoot(taker, 0.06 + (taker.p.a.fk - 10) * 0.004, 0, false, true);
    } else if (r.kind === 'corner' || r.cross) {
      // umpan silang ke kotak: pemain dengan sundulan dan fisik bagus paling sering dicari
      this.spUntil = this.t + 6;
      this.spSide = r.side;
      const near = Math.sign(this.fy(r.side, r.y) - 34) || 1;
      const closest = (fx: number, fy: number, list: Body[]) => {
        const x = this.wx(r.side, fx);
        const y = this.wy(r.side, fy);
        let best: Body | null = null;
        for (const b of list) if (!best || Math.hypot(b.x - x, b.y - y) < Math.hypot(best.x - x, best.y - y)) best = b;
        return best;
      };
      const others = team.filter((b) => b !== taker && b.p.slot !== 'GK');
      const routine = r.routine ?? 'mix';
      if (routine === 'short') {
        // pendek: bola mendatar ke rekan terdekat, lalu dia mencari sudut umpan silang yang lain
        const mate = closest(PITCH_W - 7, 34 + near * 27, others);
        if (mate && Math.hypot(mate.x - taker.x, mate.y - taker.y) < 16) {
          this.passTo(taker, mate, false, true);
          return;
        }
      } else if (routine === 'edge') {
        // mendatar ke tepi kotak: ditembak dari jauh atau dimainkan ulang
        const mate = closest(88, 34 + near * 6, others);
        if (mate && this.fx(r.side, mate.x) > 80) {
          this.passTo(taker, mate, false, true);
          return;
        }
      }
      const box = others.filter((b) => this.fx(r.side, b.x) > 84);
      if (routine === 'near' || routine === 'far') {
        // ke tiang dekat (disundul langsung / diteruskan) atau tiang jauh
        const target = routine === 'near' ? closest(95, 34 + near * 3, box) : closest(95.5, 34 - near * 6.5, box);
        if (target) {
          this.passTo(taker, target, true, true, routine === 'near' ? -0.3 : 0);
          return;
        }
      }
      let total = 0;
      const w = box.map((b) => {
        const v = Math.max(1, b.p.a.hea + b.p.a.jmp / 2 + b.p.a.str / 2 + (b.p.a.hgt - 180) * TUNE.height) ** 2;
        total += v;
        return v;
      });
      let pick = this.rng.float(0, total);
      const target = box.find((_, i) => (pick -= w[i]) <= 0);
      if (target) this.passTo(taker, target, true, true, r.cross ? 0 : -0.2);
      else this.gain(taker);
    } else if (r.kind === 'throw') {
      // lemparan ke dalam: ke rekan terdekat yang bebas
      let best: Body | null = null;
      let bv = -Infinity;
      for (const m of team) {
        if (m === taker || m.p.slot === 'GK') continue;
        const d2 = Math.hypot(m.x - taker.x, m.y - taker.y);
        if (d2 < 4 || d2 > 24) continue;
        const [, open] = this.nearest(this.opponents(r.side), m.x, m.y);
        const v = Math.min(open, 6) + (this.fx(r.side, m.x) - this.fx(r.side, taker.x)) * 0.08 + this.rng.float(0, 1.5);
        if (v > bv) {
          bv = v;
          best = m;
        }
      }
      if (best) {
        this.passTo(taker, best, true, true, -0.35);
        this.ball.z = 2;
      } else this.gain(taker);
    } else {
      // tendangan gawang & tendangan bebas biasa: bola diam lalu langsung ditendang (umpan / sapuan), tidak dibawa lari
      // (v22; sebelumnya pengambil tendangan bebas mendapat bola seperti permainan biasa dan kadang menggiringnya)
      this.gain(taker);
      this.noRe = taker;
      taker.cool = 0.2;
      this.decide(taker, true, !!r.indirect);
      if (this.pass) this.pass.setPiece = r.kind === 'goalkick';
    }
  }

  // --- tekel ------------------------------------------------------------------------

  private tackles() {
    const c = this.owner;
    if (!c || this.restart || this.dead) return;
    for (const d of this.opponents(c.side)) {
      if (d.cool > 0) continue;
      const dist = Math.hypot(d.x - c.x, d.y - c.y);
      if (d.p.slot === 'GK') {
        // kiper menyergap bola di kaki penyerang (one on ones, kelincahan, keberanian)
        if (dist > 1.7 || !this.inBox(d.side, c.x, c.y)) continue;
        const ga = d.p.a;
        const ca = c.p.a;
        d.cool = 1.1;
        const p = 0.2 + (ga.ono - 10) * 0.02 + (ga.agi - 10) * 0.008 + (ga.bra - 10) * 0.005 - (ca.dri - 10) * 0.012 - (ca.cmp - 10) * 0.008;
        if (this.rng.chance(clamp(p, 0.05, 0.6))) {
          c.st.lost++;
          c.cool = 0.8;
          this.gain(d);
          return;
        }
        continue;
      }
      if (dist > 1.5) continue;
      const da = d.p.a;
      const ca = c.p.a;
      d.cool = 0.7;
      // v26 arah datang penjegal: dari belakang pembawa bola (bola terlindung badannya) sulit merebut bersih dan lebih
      // sering pelanggaran; dari depan (melihat bola dan lawan) tekelnya lebih bersih
      const facing = TUNE.body > 0 ? Math.cos(angDiff(Math.atan2(d.y - c.y, d.x - c.x), c.face)) : 0;
      const fromBehind = facing < -0.35;
      // v34 kebijakan RL: pemain cerdas memilih kapan menjegal dan kapan cukup menahan jarak (jockey), misalnya
      // menunggu kalau tidak ada rekan yang menutup di belakangnya atau kalau datang dari belakang lawan
      const [dp, dl] = this.dpol(d);
      if (dl > 0) {
        const gf = this.fx(d.side, c.x);
        const cover = this.mates(d.side).some(
          (t) => t !== d && t.p.slot !== 'GK' && t.on && this.fx(d.side, t.x) < gf && Math.hypot(t.x - c.x, t.y - c.y) < 12,
        );
        const q = 1 + dl * (dp.dTk + (cover ? dp.dTkCov : 0) + (fromBehind ? dp.dTkBeh : 0) + (this.inBox(d.side, c.x, c.y) ? dp.dTkBox : 0));
        if (q < 1 && !this.rng.chance(clamp(q, 0.05, 1))) {
          d.cool = 0.35;
          continue;
        }
      }
      let p: number;
      if (TUNE.duel > 0) {
        // v26 duel: kemampuan merebut vs kemampuan menjaga bola (poin atribut); lelah menurunkan keduanya
        const take =
          wmix(da.tck * 0.5 + da.ant * 0.2 + da.agi * 0.15 + da.str * 0.15, da.tck * 0.55 + da.ant * 0.15 + da.agi * 0.08 + da.str * 0.12 + da.pos * 0.1) + (da.agg - 10) * 0.1 + d.rk.tackle * 0.8 +
          (this.tk[d.side]?.tackling ?? 0) * 0.5 - (1 - d.energy) * 4;
        const keep =
          wmix(
            ca.dri * 0.45 + ca.agi * 0.2 + ca.tec * 0.15 + ca.str * 0.1 + ca.cmp * 0.1,
            ca.dri * 0.42 + ca.agi * 0.12 + ca.tec * 0.1 + ca.ft * 0.1 + ca.str * 0.12 + ca.cmp * 0.14,
          ) + c.rk.target * Math.max(0, ca.str - 8) * 0.12 -
          (1 - c.energy) * 4;
        p = clamp(duelP(take - keep - (fromBehind ? 2.5 : 0), 0.13, 0.6), 0.02, 0.6);
      } else {
        p = clamp(
          TUNE.tackle + (da.tck + da.ant) / 140 - (ca.dri + ca.agi * 0.5 + ca.str * 0.5) / 260 + (da.agg - 10) * 0.004 -
            // target man melindungi bola dengan badannya
            c.rk.target * Math.max(0, ca.str - 8) * 0.005 +
            // pemain bertipe keras & instruksi tekel keras: lebih berani masuk duel
            d.rk.tackle * 0.03 + (this.tk[d.side]?.tackling ?? 0) * 0.02,
          0.04,
          0.45,
        );
      }
      if (this.rng.chance(p)) {
        d.st.tackles++;
        c.st.lost++;
        c.cool = 0.8;
        this.frustrate(c, 0.07);
        if (this.rng.chance(0.45 + da.tec * 0.01)) this.gain(d, true);
        else this.deflect(d, 6);
        this.knock(c, 1);
        return;
      }
      // pemain yang sudah kena kartu kuning lebih berhati-hati; pemain "kotor" (Dirtiness) lebih sering melanggar
      // (v29: Tackling jauh lebih menentukan: penjegal bagus jarang melanggar, yang buruk sering)
      // v18: di kotak penalti sendiri bek menahan diri (tetap berdiri, tidak menjegal); Tackling & Decisions
      const care = this.inBox(d.side, c.x, c.y) ? clamp(TUNE.boxFoul * (1.5 - (da.tck + da.dec) / 40), 0.08, 1) : 1;
      const foul =
        TUNE.foul * (0.6 + da.agg / 25) * (1.6 - da.tck / 20) * (d.st.yellow ? 0.6 : 1) * (1 + 0.35 * d.rk.tackle + 0.2 * (this.tk[d.side]?.tackling ?? 0)) *
        (0.7 + da.dirt * 0.0375) * care * (fromBehind ? 1.5 : facing > 0.35 ? 0.85 : 1);
      if (this.rng.chance(foul)) {
        this.foul(d, c);
        // pelanggaran keras (agresif) lebih sering mencederai
        this.knock(c, 2 + (da.agg - 10) * 0.1);
        return;
      }
      const afx = this.fx(c.side, c.x);
      // pelanggaran taktis: pemain "kotor" menjatuhkan lawan yang lolos saat serangan balik
      if (
        da.dirt > 10 && afx > 40 && afx < PITCH_W - BOX_X - 3 && (c.run > 0 || this.t - this.wonAt[c.side] < 6) &&
        this.rng.chance((da.dirt - 10) * TUNE.tactical)
      ) {
        this.foul(d, c, true);
        return;
      }
      // dilewati: pembela butuh waktu untuk berbalik
      c.st.dribbles += dist < 1.2 ? 1 : 0;
      if (dist < 1.2) this.frustrate(d, 0.04);
      d.cool = 1.0 + (20 - da.agi) * 0.03;
    }
  }

  /**
   * Diving: penyerang menjatuhkan diri. Wasit bisa tertipu (pelanggaran; di kotak penalti jarang),
   * menghukumnya dengan kartu kuning, atau membiarkan permainan berjalan.
   */
  private simulate(c: Body, d: Body) {
    this.dives++;
    const fooled = this.inBox(d.side, c.x, c.y) ? 0.12 : 0.3;
    const r = this.rng.next();
    if (r < fooled) {
      this.foul(d, c);
      return;
    }
    if (r < fooled + 0.3) {
      // diving dihukum kartu kuning dan tendangan bebas tidak langsung
      this.toDead('free', d.side, c.x, c.y, 1.6);
      this.dead!.indirect = true;
      this.book(c, 'yellow', true);
      return;
    }
    // dibiarkan: penyerang terjatuh dan kehilangan bola
    c.cool = 1.3;
    c.vx *= 0.2;
    c.vy *= 0.2;
    c.st.lost++;
    if (this.owner === c) this.owner = null;
  }

  /** Pelanggaran: tendangan bebas / penalti, dan mungkin kartu. tactical = sengaja menghentikan serangan balik */
  private foul(d: Body, c: Body, tactical = false) {
    d.st.fouls++;
    this.fouls[d.side]++;
    this.frustrate(c, 0.2);
    const att = c.side;
    const fx = this.fx(att, c.x);
    const fy = this.fy(att, c.y);
    const box = fx > PITCH_W - BOX_X && Math.abs(fy - 34) < BOX_Y;
    // menggagalkan peluang emas: penyerang sudah lolos, tidak ada bek lain di antara dia dan gawang
    let covered = false;
    for (const o of this.mates(d.side)) {
      if (o === d || o.p.slot === 'GK') continue;
      if (this.fx(att, o.x) > fx + 0.5 && Math.abs(this.fy(att, o.y) - fy) < 12) covered = true;
    }
    const clear = !covered && fx > 75 && Math.abs(fy - 34) < 20;
    const a = d.p.a;
    let card: 'yellow' | 'red' | null = null;
    // v29 kartu per pelanggaran rata-rata: merah TUNE.red (0,014), kuning TUNE.card (0,073). Agresi, Dirtiness, temperamen,
    // dan Composure menggeser peluangnya; menggagalkan peluang emas di luar kotak (DOGSO) dan pelanggaran taktis
    // (menghentikan serangan yang menjanjikan) jauh lebih sering dihukum, sesuai Laws of the Game
    const rough = (0.6 + a.agg / 25) * (0.85 + a.dirt * 0.019) * (1.3 - a.tem * 0.03);
    // frustrasi memuncak pada pemain bertemperamen buruk: tindakan kasar
    const rage = d.frus > 0.75 && a.tem < 9 ? 1 + (d.frus - 0.75) * (9 - a.tem) * 0.8 : 1;
    if (clear && !box && this.rng.chance(0.2)) card = 'red';
    else if (this.rng.chance(TUNE.red * 0.55 * rough * rage)) card = 'red';
    // (v31: pengali kuning disetel ulang ke 0,75 karena foul yang tersisa lebih sering foul jelas / taktis; rata-rata per
    // foul tetap 0,073 sesuai angka Wilson)
    else if (
      this.rng.chance(
        TUNE.card * 0.75 * rough * (1.25 - a.cmp / 40) * (clear ? 5 : tactical ? 6 : fx > 60 && c.run > 0 ? 2.5 : 1) * (d.st.yellow ? 0.6 : 1),
      )
    ) {
      card = 'yellow';
    }
    // protes: pemain yang sedang frustrasi memprotes keputusan wasit dan bisa kena kartu kuning
    let dissent = false;
    if (!card && d.frus > 0.45 && a.tem < 12 && this.rng.chance((d.frus - 0.45) * (12 - a.tem) * 0.008)) {
      card = 'yellow';
      dissent = true;
    }
    this.toDead('free', att, c.x, c.y, card ? 1.6 : 0.8);
    if (card) this.book(d, card, false, dissent);
  }

  /** Benturan bisa membuat pemain cedera: pemain rawan cedera dan yang kelelahan lebih sering */
  private knock(b: Body, k: number) {
    if (!b.on || b.hurt >= 0) return;
    // kiper hanya bisa cedera kalau ada kiper cadangan yang bisa masuk
    if (b.p.slot === 'GK' && !this.reserveFor(b)) return;
    if (!this.rng.chance(TUNE.injury * k * b.p.a.inj * (b.energy < 0.6 ? 1.5 : 1))) return;
    b.hurt = this.t;
    b.st.injured = 1;
    b.vx = b.vy = 0;
    if (this.owner === b) this.owner = null;
    this.log('injury', b.side, b.p.name);
    this.refresh();
  }

  /** Cadangan yang masuk menggantikan pemain ini: seposisi dulu, kiper hanya diganti kiper */
  private reserveFor(out: Body): Body | undefined {
    if (this.subs[out.side] >= this.maxSubs()) return undefined;
    const pool = this.reserves.filter((r) => r.side === out.side && r.st.on < 0 && !this.inSub(r));
    const group = slotGroup(out.p.slot);
    const same = pool.find((r) => slotGroup(r.p.slot) === group);
    if (out.p.slot === 'GK') return same;
    return same ?? pool.find((r) => r.p.slot !== 'GK');
  }

  /** Pergantian pemain: diputuskan sekarang, dilakukan saat bola mati berikutnya */
  private substitute(out: Body, sub: Body) {
    this.subs[out.side]++;
    this.pendingSubs.push({ out, sub, at: this.t });
    if (this.restart) this.runSubs();
  }

  /** Pemain sedang menunggu / dalam proses pergantian */
  private inSub(b: Body): boolean {
    const has = (q: { out: Body; sub: Body }) => q.out === b || q.sub === b;
    return this.pendingSubs.some(has) || this.subbing.some(has);
  }

  /**
   * Bola mati: pergantian yang tertunda dilakukan, seperti di laga sungguhan:
   * 1. pemain yang diganti berjalan keluar lewat garis samping terdekat, pengganti menunggu di pinggir
   *    lapangan dekat garis tengah;
   * 2. setelah yang keluar melewati garis, pengganti masuk dan berlari ke posisinya;
   * 3. bola mati menunggu (jam berhenti) sampai pengganti siap di posisinya.
   */
  private runSubs() {
    const list = this.pendingSubs;
    this.pendingSubs = [];
    for (const { out, sub } of list) {
      // yang mau diganti terlanjur dikartu merah: pergantian batal
      if (!out.on && out.hurt < 0 && out.st.red > 0) {
        this.subs[out.side]--;
        continue;
      }
      const min = this.clock().min;
      if (out.on) {
        out.on = false;
        out.st.off = this.t;
        out.st.offMin = min;
        // keluar lewat titik terdekat di garis samping
        out.leaving = true;
        out.tx = clamp(out.x, 3, PITCH_W - 3);
        out.ty = out.y < PITCH_H / 2 ? -1.5 : PITCH_H + 1.5;
        out.sprint = false;
      }
      // pengganti menunggu di pinggir lapangan dekat garis tengah, di depan bangku cadangan (sisi bawah layar)
      sub.on = false;
      sub.waiting = true;
      this.entering++;
      sub.st.on = this.t;
      sub.st.onMin = min;
      sub.x = PITCH_W / 2 + (out.side === 0 ? -2.5 : 2.5);
      sub.y = PITCH_H + 1.6;
      sub.tx = sub.x;
      sub.ty = sub.y;
      sub.vx = sub.vy = 0;
      // pengganti masuk daftar pemain dulu: kalau pelatih menyusun ulang tempat (takeSlot -> reshape),
      // pengganti ikut dihitung sehingga tidak ada dua pemain di tempat yang sama
      this.bodies.push(sub);
      this.takeSlot(sub, out);
      this.subbing.push({ out, sub });
      if (this.owner === out) this.owner = null;
      if (this.lastTouch === out) this.lastTouch = sub;
      this.log('sub', out.side, sub.p.name, out.p.name);
    }
    this.refresh();
  }

  /**
   * Pemain yang keluar berjalan ke luar lapangan; pengganti baru masuk setelah ia melewati garis,
   * lalu siap bermain setelah sampai di posisinya
   */
  private walkSubs() {
    for (const b of this.bodies) {
      if (b.leaving) {
        this.move(b);
        if (Math.hypot(b.x - b.tx, b.y - b.ty) < 1) b.leaving = false;
      }
    }
    if (!this.subbing.length) return;
    for (const q of this.subbing) {
      const { out, sub } = q;
      if (sub.waiting) {
        // sudah melewati garis samping tempat ia keluar
        // (sudah benar-benar di luar: pemain yang masih berlari bisa terbawa sedikit masuk lagi)
        const offPitch = !out.leaving || (out.ty < PITCH_H / 2 ? out.y < -0.5 : out.y > PITCH_H + 0.5);
        // bola sudah dimainkan lagi (wasit tidak bisa menunggu lebih lama): pengganti langsung masuk
        if (!offPitch && this.restart) continue;
        sub.waiting = false;
        sub.on = true;
        sub.entering = true;
        this.refresh();
        // posisi tujuannya baru dihitung pada langkah berikutnya
        if (this.restart) continue;
      }
      if (sub.entering) {
        sub.sprint = true;
        if (Math.hypot(sub.x - sub.tx, sub.y - sub.ty) < 2.5 || !this.restart) {
          sub.entering = false;
          this.entering--;
        }
      }
    }
    this.subbing = this.subbing.filter((q) => q.sub.waiting || q.sub.entering);
  }

  /** Pelatih mengganti pemain: kaki segar untuk yang kelelahan, penyerang tambahan kalau tertinggal */
  private nextCoach: [number, number] = [0, 0];
  private tactical: [number, number] = [0, 0];
  // --- v20 laga gugur: perpanjangan waktu & adu penalti -----------------------------------------

  /** laga gugur yang masih imbang (termasuk agregat leg sebelumnya) */
  private level(): boolean {
    if (!this.input.knockout) return false;
    const agg = this.input.agg ?? [0, 0];
    return this.score[0] + agg[0] === this.score[1] + agg[1];
  }

  /** jatah pergantian: satu tambahan di perpanjangan waktu */
  private maxSubs(): number {
    return MAX_SUBS + (this.half >= 3 ? 1 : 0);
  }

  /** peluit panjang; pemain yang bermain sampai akhir perpanjangan waktu tercatat 120 menit */
  private finish() {
    if (this.half >= 3) for (const b of this.bodies) if (b.on && b.st.on >= 0 && b.st.offMin === undefined) b.st.offMin = 120;
    this.done = true;
    this.log('full', 0);
  }

  /**
   * Adu penalti: lima penendang tiap tim (yang paling tenang & jago penalti lebih dulu, kiper terakhir),
   * bergantian ke gawang yang sama, lalu sudden death. Tim dengan pemain lebih banyak menyamakan jumlah penendang.
   */
  private startShootout() {
    for (const b of this.bodies) if (b.on && b.st.on >= 0 && b.st.offMin === undefined) b.st.offMin = 120;
    this.half = 5;
    this.pendingSubs = [];
    this.restart = null;
    this.dead = null;
    this.pass = null;
    this.shot = null;
    this.owner = null;
    const val = (b: Body) => b.p.a.pen * 2 + b.p.a.cmp + (b.p.a.pre + b.p.a.imp) / 4 - (b.p.slot === 'GK' ? 60 : 0);
    const order = ([0, 1] as const).map((side) => [...this.onPitch[side]].sort((a, b) => val(b) - val(a))) as [Body[], Body[]];
    const n = Math.min(order[0].length, order[1].length);
    order[0] = order[0].slice(0, n);
    order[1] = order[1].slice(0, n);
    const first = this.rng.chance(0.5) ? 0 : 1;
    this.so = { order, next: [0, 0], goals: [0, 0], taken: [0, 0], turn: first, phase: 'gather', timer: 0, taker: null, out: 'goal', saved: false };
    this.log('pens', first);
    this.ball = { x: PITCH_W - 11, y: 34, z: 0, vx: 0, vy: 0, vz: 0 };
    this.inNet = false;
    for (const b of this.bodies) b.dive = 0;
  }

  private shootoutStep() {
    const so = this.so!;
    so.timer += DT;
    const spotX = PITCH_W - 11;
    const shooter = so.turn;
    const keeper = this.keeper((1 - shooter) as 0 | 1);
    const idle = this.keeper(shooter);
    // pemain menunggu di garis tengah, kiper yang tidak bertugas berdiri di tepi kotak penalti
    for (const side of [0, 1] as const) {
      let i = 0;
      for (const b of this.onPitch[side]) {
        if (b === so.taker || b === keeper) continue;
        if (b === idle) {
          b.tx = PITCH_W - 18;
          b.ty = 34 - 14;
        } else {
          b.tx = PITCH_W / 2;
          b.ty = side ? 35 + i * 1.3 : 33 - i * 1.3;
          i++;
        }
        b.sprint = false;
        this.move(b);
      }
    }
    if (keeper && so.phase !== 'fly') {
      keeper.tx = PITCH_W - 0.4;
      keeper.ty = 34;
      keeper.dive = 0;
      keeper.sprint = false;
      this.move(keeper);
    }
    this.walkSubs();
    this.moveOfficials();
    const ball = this.ball;
    if (so.phase === 'gather') {
      if (so.timer >= 3) {
        so.phase = 'walk';
        so.timer = 0;
      }
      return;
    }
    if (so.phase === 'walk') {
      const list = so.order[shooter];
      so.taker ??= list[so.next[shooter] % list.length];
      const c = so.taker;
      c.tx = spotX - 2.6;
      c.ty = 34 + (c.p.a.wf < 10 ? 1.2 : -1.2);
      c.sprint = Math.hypot(c.x - c.tx, c.y - c.ty) > 4;
      this.move(c);
      ball.x = spotX;
      ball.y = 34;
      ball.z = 0;
      ball.vx = ball.vy = ball.vz = 0;
      if (Math.hypot(c.x - c.tx, c.y - c.ty) < 0.6 && so.timer > 1) {
        so.phase = 'run';
        so.timer = 0;
      }
      return;
    }
    const c = so.taker!;
    if (so.phase === 'run') {
      c.tx = spotX - 0.4;
      c.ty = 34;
      c.sprint = false;
      this.move(c);
      if (so.timer < 0.5 || (Math.hypot(c.x - c.tx, c.y - c.ty) > 0.45 && so.timer < 2.5)) return;
      this.spotKick(c, keeper);
      so.phase = 'fly';
      so.timer = 0;
      return;
    }
    // bola melayang ke gawang, kiper terjun
    this.ballPhysics(false);
    if (keeper) {
      keeper.sprint = true;
      this.move(keeper);
      if (so.out === 'save' && !so.saved && ball.x >= keeper.x - 0.4) {
        so.saved = true;
        keeper.y += (ball.y - keeper.y) * 0.6;
        ball.vx = -Math.abs(ball.vx) * 0.25;
        ball.vy = this.rng.float(-5, 5);
        ball.vz = this.rng.float(0.5, 2.5);
      }
    }
    this.move(c);
    if (so.timer < 2) return;
    // catat hasil tendangan
    const scored = so.out === 'goal';
    if (scored) so.goals[shooter]++;
    so.taken[shooter]++;
    const e: MatchEvent = { t: this.t, min: 120, kind: 'shootout', side: shooter, name: c.p.name, scored, pens: [so.goals[0], so.goals[1]] };
    this.events.push(e);
    const [g0, g1] = so.goals;
    const [n0, n1] = so.taken;
    const decided = n0 <= 5 && n1 <= 5 && (n0 < 5 || n1 < 5) ? g0 + (5 - n0) < g1 || g1 + (5 - n1) < g0 : n0 === n1 && g0 !== g1;
    if (decided) {
      this.so = { ...so, taker: null };
      this.finish();
      return;
    }
    so.next[shooter]++;
    so.turn = (1 - shooter) as 0 | 1;
    so.taker = null;
    so.phase = 'walk';
    so.timer = 0;
    so.saved = false;
    this.inNet = false;
    ball.x = spotX;
    ball.y = 34;
    ball.z = 0;
    ball.vx = ball.vy = ball.vz = 0;
    if (keeper) keeper.dive = 0;
  }

  /**
   * Satu tendangan adu penalti: seperti penalti biasa (sisi pilihan penendang, tebakan kiper), ditambah
   * tekanan: penendang yang gugup (Pressure & Composure rendah) dan lelah lebih sering gagal, apalagi di
   * tendangan penentu (kelima dan sudden death).
   */
  private spotKick(c: Body, gk: Body | undefined) {
    const so = this.so!;
    const a = c.p.a;
    const ga = gk?.p.a;
    const decisive = so.taken[c.side] >= 4;
    const nerve = (decisive ? 0.06 : 0.025) * clamp(1.6 - (a.pre + a.cmp) / 25, 0.2, 1.4) + (1 - c.energy) * 0.05;
    const side = this.rng.chance(0.1) ? 0 : this.rng.chance(0.5) ? -1 : 1;
    const read = ga ? (ga.ant - 10) * 0.012 : 0;
    const guess = this.rng.chance(0.08) ? 0 : this.rng.chance(0.5 + (side !== 0 ? read * side : 0)) ? 1 : -1;
    const miss = clamp(0.075 + (12 - a.pen) * 0.007 - (a.cmp - 10) * 0.004 + nerve, 0.02, 0.32);
    const gkSkill = ga ? (ga.ref * 2 + ga.ono + ga.han) / 4 : 8;
    let save = 0;
    if (side !== 0 && guess === side) save = clamp(0.2 + (gkSkill - 10) * 0.02 - (a.pen - 10) * 0.02, 0.15, 0.65);
    else if (side === 0 && guess === 0) save = 0.85;
    else if (side !== 0 && guess === 0) save = 0.1;
    const r = this.rng.next();
    so.out = r < miss ? 'miss' : r < miss + (1 - miss) * save ? 'save' : 'goal';
    so.saved = false;
    const aimY = so.out === 'miss' ? 34 + (side || 1) * this.rng.float(GOAL_HALF + 0.3, GOAL_HALF + 1.5) : 34 + side * this.rng.float(1.9, 3.2);
    const h = so.out === 'miss' && this.rng.chance(0.4) ? this.rng.float(BAR + 0.2, BAR + 1.2) : this.rng.float(0.15, 1.6);
    const ball = this.ball;
    const dx = PITCH_W - ball.x;
    const dy = aimY - ball.y;
    const d = Math.hypot(dx, dy) || 1;
    const speed = 20 + a.pen * 0.4;
    const tl = d / speed;
    ball.z = 0.1;
    ball.vx = (dx / d) * speed;
    ball.vy = (dy / d) * speed;
    ball.vz = (h - ball.z + (G * tl * tl) / 2) / tl;
    if (gk) {
      gk.dive = 1.2;
      gk.tx = PITCH_W - 0.6;
      gk.ty = so.out === 'save' ? aimY : 34 + guess * 2.6;
    }
  }

  // --- v19 pelatih membaca laga: mentalitas, instruksi, dan bentuk tim di tengah laga ---------------

  /** v19 bentuk tim saat ini: nama dan tempat-tempatnya (untuk papan susunan pemain) */
  shapeOf(side: 0 | 1): { id: string; spots: Spot[] } {
    const id = this.shape[side];
    return { id, spots: SHAPES[id] ?? FORMATIONS['4-3-3'].spots };
  }

  /** catatan keputusan pelatih di daftar kejadian */
  private note(side: 0 | 1, text: string) {
    const c = this.clock();
    const e: MatchEvent = { t: this.t, min: c.min, kind: 'tactic', side, note: text };
    if (c.plus) e.plus = c.plus;
    this.events.push(e);
  }

  /** jumlah pemain tim yang diusir wasit */
  private sentOff(side: 0 | 1): number {
    let n = 0;
    for (const b of this.bodies) if (b.side === side && b.st.red > 0) n++;
    return n;
  }

  /**
   * Susun ulang tempat pemain ke bentuk tim baru: tiap tempat diisi pemain yang posisi alaminya paling dekat
   * (pemain bertahan di tempatnya kalau tempat itu masih ada). Kalau pemain lebih sedikit dari tempat
   * (kartu merah), tempat paling depan dikosongkan lebih dulu, tapi selalu tersisa satu penyerang.
   */
  private reshape(side: 0 | 1, id: string, why?: string) {
    const all = SHAPES[id];
    if (!all) return;
    const list = this.bodies.filter((b) => b.side === side && b.p.slot !== 'GK' && !b.leaving && (b.on || b.waiting || b.entering) && b.st.red === 0);
    const spots = all.filter((sp) => sp.slot !== 'GK');
    while (spots.length > list.length) {
      const fwd = spots.filter((sp) => isST(sp.slot)).length;
      let drop = -1;
      for (let i = 0; i < spots.length; i++) {
        if (isST(spots[i].slot) && fwd <= 1) continue;
        if (drop < 0 || spots[i].base[0] > spots[drop].base[0]) drop = i;
      }
      spots.splice(drop, 1);
    }
    const cost = (b: Body, sp: Spot) => {
      const h = BASE[b.home] ?? sp.base;
      return Math.hypot(h[0] - sp.base[0], (h[1] - sp.base[1]) * 1.2) - (b.p.slot === sp.slot ? 2 : 0);
    };
    const pairs: [number, number, number][] = [];
    list.forEach((b, i) => spots.forEach((sp, j) => pairs.push([cost(b, sp), i, j])));
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const at = new Array<number>(list.length).fill(-1);
    const taken = new Set<number>();
    for (const [, i, j] of pairs) {
      if (at[i] >= 0 || taken.has(j)) continue;
      at[i] = j;
      taken.add(j);
    }
    // perbaikan: tukar tempat dua pemain kalau jarak totalnya lebih kecil
    for (let pass = 0; pass < 6; pass++) {
      let better = false;
      for (let i = 0; i < list.length; i++) {
        for (let k = i + 1; k < list.length; k++) {
          if (at[i] < 0 || at[k] < 0) continue;
          const now = cost(list[i], spots[at[i]]) + cost(list[k], spots[at[k]]);
          if (cost(list[i], spots[at[k]]) + cost(list[k], spots[at[i]]) < now - 0.01) {
            [at[i], at[k]] = [at[k], at[i]];
            better = true;
          }
        }
      }
      if (!better) break;
    }
    this.shape[side] = id;
    const bases: Record<string, [number, number]> = {};
    for (const sp of all) bases[sp.slot] = sp.base;
    this.bases[side] = bases;
    list.forEach((b, i) => {
      if (at[i] >= 0) this.moveTo(b, spots[at[i]].slot);
    });
    if (why) this.note(side, why);
  }

  /** pindahkan pemain ke tempat lain; peran yang tidak cocok dengan tempat barunya diganti peran bawaan */
  private moveTo(b: Body, slot: Slot) {
    if (b.p.slot === slot) return;
    let role = b.p.role;
    let duty = b.p.duty;
    if (role && !roleFits(role, slot)) [role, duty] = defaultRole(slot);
    else if (role && duty && duty !== 'Au' && ROLE_DUTIES[role] && !ROLE_DUTIES[role].includes(duty)) duty = ROLE_DUTIES[role][0];
    const oop = slotKind(b.p.slot) === slotKind(slot) ? b.p.oop : undefined;
    b.p = { ...b.p, slot, role, duty, oop };
    b.rk = this.styleOf(b.p, b.p.duty === 'Au' ? (b.autoDuty ?? 'Su') : undefined);
  }

  /** ganti mentalitas tim (hanya tim dengan taktik pelatih) */
  private setMent(side: 0 | 1, m: number): boolean {
    const tk = this.tk[side];
    m = clamp(Math.round(m), -3, 3);
    if (!tk || m === tk.mentality) return false;
    const from = tk.mentality;
    this.tk[side] = { ...tk, mentality: m };
    this.baseK[side] = styleOfTactic(this.tk[side]!);
    this.note(side, `Mentalitas: ${mentalityLabel(from)} → ${mentalityLabel(m)}`);
    return true;
  }

  /** ubah sebagian instruksi tim */
  private setInstr(side: 0 | 1, patch: Partial<TacticK>, text: string): boolean {
    const tk = this.tk[side];
    if (!tk) return false;
    this.tk[side] = { ...tk, ...patch };
    this.baseK[side] = styleOfTactic(this.tk[side]!);
    this.note(side, text);
    return true;
  }

  /**
   * Kartu merah: pelatih langsung menyusun ulang tim (biasanya mengorbankan satu penyerang). Bek yang
   * diusir diganti bek dari bangku cadangan kalau masih ada jatah pergantian.
   */
  private redShape(red: Body) {
    const side = red.side;
    const c = this.clock();
    const n = 11 - this.sentOff(side);
    if (red.p.slot === 'GK' || n >= 11) return;
    const cur = this.shape[side];
    const back = (SHAPES[cur] ?? FORMATIONS['4-3-3'].spots).filter((sp) => isDef(sp.slot)).length;
    const d = this.score[side] - this.score[1 - side];
    const chase = d < 0 && c.min >= 55;
    const id = n <= 9 ? '4-3-1' : back >= 5 ? (chase ? '4-3-2' : '5-3-1') : back === 3 ? (chase ? '3-4-2' : '4-4-1') : chase ? '4-3-2' : '4-4-1';
    if (id !== cur) this.reshape(side, id, `Formasi diubah: ${cur} → ${id} (bermain dengan ${n} orang)`);
    else this.reshape(side, id);
    if (slotGroup(red.home) === 'DEF' && c.min < 80 && this.subs[side] < this.maxSubs() - 1) {
      const sub = this.reserves.find((r) => r.side === side && r.st.on < 0 && !this.inSub(r) && slotGroup(r.p.slot) === 'DEF');
      const out = this.onPitch[side]
        .filter((b) => slotGroup(b.p.slot) === 'ATT' && !b.p.user && !this.inSub(b))
        .sort((a, b) => this.fx(side, b.x) - this.fx(side, a.x))[0];
      if (sub && out) {
        this.tactical[side]++;
        this.substitute(out, sub);
      }
    }
  }

  /**
   * Pelatih membaca laga tiap 5 menit (mulai menit 20):
   * - mentalitas: tertinggal = makin menyerang; unggul tipis melawan tim lebih kuat = bertahan (sampai
   *   sangat bertahan di menit akhir); imbang melawan tim lebih lemah = mendorong mencari gol kemenangan.
   * - instruksi: menguasai laga tapi buntu = ubah cara menyerang sesuai kekuatan pemainnya (umpan silang,
   *   tembakan jarak jauh, tempo & umpan terobosan, atau dribel); tertinggal di menit akhir = pressing tinggi;
   *   menjaga keunggulan = garis turun & lebih rapat.
   * - formasi: mengejar ketinggalan = dua penyerang; menjaga keunggulan tipis di menit akhir = lima bek.
   * Pelatih yang berani bereaksi lebih cepat.
   */
  private coachThink() {
    const c = this.clock();
    if (c.min < 20) return;
    const per = HALF / 45;
    const q = [this.quality(0), this.quality(1)];
    for (const side of [0, 1] as const) {
      if (this.t < this.coachNext[side]) continue;
      this.coachNext[side] = this.t + 5 * per;
      const cs = this.coach[side];
      const opp = (1 - side) as 0 | 1;
      const min = c.min + (this.half >= 2 ? c.plus : 0);
      const d = this.score[side] - this.score[opp];
      const rel = clamp((q[side] - q[opp]) * TUNE.rel, -1, 1);
      const man = this.sentOff(opp) - this.sentOff(side);
      const early = cs.bold * 5;
      const tk = this.tk[side];

      // 1. mentalitas
      let want = cs.ment0;
      if (d < 0) {
        if (min >= 58 - early) want = cs.ment0 + 1;
        if (min >= 73 - early || (d <= -2 && min >= 65)) want = cs.ment0 + 2;
        if (min >= 84 && cs.bold > 0.3) want = 3;
      } else if (d > 0) {
        if (d === 1 && rel < -0.15 && min >= 68 + early) want = min >= 80 ? -2 - (cs.bold < 0 ? 1 : 0) : Math.min(cs.ment0, -1);
        else if (d === 1 && min >= 78 + early) want = cs.ment0 - 1;
        else if (d >= 2 && min >= 70) want = cs.ment0 - 1;
      } else if (rel > 0.15 && min >= 65 - early) want = cs.ment0 + 1;
      else if (rel < -0.15 && min >= 75 + early) want = cs.ment0 - 1;
      if (man < 0 && d >= 0) want -= 1;
      else if (man > 0 && d <= 0) want += 1;
      this.setMent(side, want);
      if (!tk) continue;

      // 2. instruksi
      const poss = this.possTime[side] / (this.possTime[0] + this.possTime[1] || 1);
      const stuck = d <= 0 && (rel > 0.05 || poss > 0.55) && this.xgFor[side] - cs.xgAt < (min / 90) * 1.4 * (cs.unlock ? 0.4 : 1);
      if (stuck && cs.unlock < 2 && min >= (cs.unlock ? 72 : 55) - early) this.unlock(side, cs);
      else if (d < 0 && min >= 72 - early && !cs.pressed) {
        cs.pressed = true;
        const t = this.tk[side]!;
        this.setInstr(side, { press: Math.min(2, t.press + 1), engage: Math.min(2, t.engage + 1), line: Math.min(2, t.line + 1), counterPress: true }, 'Instruksi: pressing lebih tinggi untuk merebut bola');
      } else if (d > 0 && (this.tk[side]!.mentality <= -2 || man < 0) && !cs.parked) {
        cs.parked = true;
        const t = this.tk[side]!;
        this.setInstr(
          side,
          { line: Math.max(-2, t.line - 1), engage: Math.max(-2, t.engage - 1), press: Math.max(-2, t.press - 1), tempo: Math.max(-2, t.tempo - 1), counter: true },
          'Instruksi: garis pertahanan turun, lebih rapat, ulur tempo',
        );
      }

      // 3. formasi (11 pemain)
      if (man < 0 || this.sentOff(side)) continue;
      const cur = this.shape[side];
      const spots = SHAPES[cur] ?? FORMATIONS['4-3-3'].spots;
      const strikers = spots.filter((sp) => isST(sp.slot)).length;
      const back = spots.filter((sp) => isDef(sp.slot)).length;
      if (d < 0 && min >= 66 - early && !cs.chase && (strikers < 2 || back >= 5)) {
        cs.chase = true;
        this.reshape(side, '4-4-2', `Formasi diubah: ${cur} → 4-4-2 (dua penyerang untuk mengejar gol)`);
      } else if (d === 1 && min >= 80 + early && rel < 0.1 && !cs.protect && back < 5) {
        cs.protect = true;
        const id = strikers >= 2 && back === 3 ? '5-3-2' : '5-4-1';
        this.reshape(side, id, `Formasi diubah: ${cur} → ${id} (lima bek menjaga keunggulan)`);
        // bek dari bangku cadangan masuk menggantikan penyerang yang paling lelah
        if (this.tactical[side] < TUNE.aiSubs + 1 && this.subs[side] < this.maxSubs() - 1) {
          const sub = this.reserves.find((r) => r.side === side && r.st.on < 0 && !this.inSub(r) && slotGroup(r.p.slot) === 'DEF');
          const out = this.onPitch[side].filter((b) => slotGroup(b.p.slot) === 'ATT' && !b.p.user && !this.inSub(b)).sort((a, b) => a.energy - b.energy)[0];
          if (sub && out) {
            this.tactical[side]++;
            this.substitute(out, sub);
          }
        }
      }
    }
  }

  /** instruksi pembuka kebuntuan, dipilih sesuai kekuatan pemain di lapangan */
  private unlock(side: 0 | 1, cs: Coach) {
    const on = this.onPitch[side].filter((b) => b.p.slot !== 'GK');
    const avg = (list: Body[], f: (a: EAttrs) => number) => (list.length ? list.reduce((s, b) => s + f(b.p.a), 0) / list.length : 10);
    const wide = on.filter((b) => isFB(b.p.slot) || isWing(b.p.slot) || isWideMid(b.p.slot));
    const front = on.filter((b) => isST(b.p.slot) || isWing(b.p.slot) || b.p.slot === 'AM');
    const shooters = on.filter((b) => !isDef(b.p.slot));
    const air = on.reduce((m, b) => Math.max(m, b.p.a.hea + b.p.a.jmp / 2 + (b.p.a.hgt - 180) * 0.1), 0);
    const opts: [string, number][] = [
      ['cross', avg(wide, (a) => a.cro) * 0.6 + air * 0.25],
      ['long', avg(shooters, (a) => a.lon) + 0.5],
      ['direct', avg(front, (a) => (a.pace + a.acc + a.otb) / 3)],
      ['creative', avg(front, (a) => (a.dri + a.fla) / 2)],
    ];
    let best = '';
    let bv = -Infinity;
    for (const [k, v] of opts) {
      if (cs.used.includes(k)) continue;
      const score = v + this.crng.float(-1.5, 1.5);
      if (score > bv) {
        bv = score;
        best = k;
      }
    }
    const t = this.tk[side]!;
    cs.used.push(best);
    cs.unlock++;
    cs.xgAt = this.xgFor[side];
    if (best === 'cross') this.setInstr(side, { width: Math.min(2, t.width + 1), focus: 'sayap', crosses: 'campuran', overlap: true, workIntoBox: false }, 'Instruksi: main melebar & lebih banyak umpan silang');
    else if (best === 'long') this.setInstr(side, { shootOnSight: true, workIntoBox: false }, 'Instruksi: lebih sering menembak dari luar kotak');
    else if (best === 'direct') this.setInstr(side, { tempo: Math.min(2, t.tempo + 1), directness: Math.min(2, t.directness + 1), passIntoSpace: true }, 'Instruksi: tempo lebih cepat & umpan terobosan');
    else this.setInstr(side, { creative: 1, dribble: 1 }, 'Instruksi: lebih ekspresif, berani menggiring bola');
  }

  private coachSubs() {
    if (this.half < 2 || this.half > 4 || (!this.dead && !this.restart) || this.restart?.kind === 'penalty') return;
    const c = this.clock();
    if (c.min < 55) return;
    const per = HALF / 45;
    for (const side of [0, 1] as const) {
      if (this.t < this.nextCoach[side]) continue;
      this.nextCoach[side] = this.t + 5 * per;
      // sisakan satu pergantian untuk pemain cedera
      if (this.tactical[side] >= TUNE.aiSubs + (this.half >= 3 ? 1 : 0) || this.subs[side] >= this.maxSubs() - 1) continue;
      const pool = this.reserves.filter((r) => r.side === side && r.st.on < 0 && !this.inSub(r));
      if (!pool.length) continue;
      const fieldOn = this.onPitch[side].filter((b) => b.p.slot !== 'GK' && this.t - Math.max(0, b.st.on) > 10 * per && !this.inSub(b));
      // pemain kita hanya ditarik kalau benar-benar kelelahan
      const can = fieldOn.filter((b) => !b.p.user || b.energy < TUNE.subTired - 0.12);
      let out: Body | undefined;
      let sub: Body | undefined;
      if (this.score[side] < this.score[1 - side] && c.min >= 62 && this.rng.chance(0.6)) {
        sub = pool.find((r) => slotGroup(r.p.slot) === 'ATT');
        out = can.filter((b) => slotGroup(b.p.slot) !== 'DEF').sort((a, b) => a.energy - b.energy)[0];
      }
      if (!out || !sub) {
        out = can.sort((a, b) => a.energy - b.energy)[0];
        if (!out || !(out.energy < TUNE.subTired || (c.min >= 68 && this.rng.chance(0.5)))) continue;
        const group = slotGroup(out.p.slot);
        sub = pool.find((r) => slotGroup(r.p.slot) === group) ?? pool.find((r) => r.p.slot !== 'GK');
      }
      if (!out || !sub) continue;
      this.tactical[side]++;
      this.substitute(out, sub);
    }
  }

  /** Pemain cedera diganti saat bola mati (atau setelah beberapa detik kalau bola terus hidup) */
  private replaceHurt() {
    for (const out of [...this.bodies]) {
      if (!out.on || out.hurt < 0) continue;
      if (!this.dead && !this.restart && this.t - out.hurt < 8) continue;
      out.on = false;
      out.st.off = this.t;
      out.st.offMin = this.clock().min;
      // ditandu / dipapah keluar lapangan
      out.leaving = true;
      out.tx = out.x;
      out.ty = out.y < PITCH_H / 2 ? -1.5 : PITCH_H + 1.5;
      out.sprint = false;
      if (this.owner === out) this.owner = null;
      const sub = this.reserveFor(out);
      if (sub) this.substitute(out, sub);
      this.refresh();
    }
  }


  private book(b: Body, card: 'yellow' | 'red', dive = false, dissent = false) {
    if (card === 'yellow') {
      b.st.yellow++;
      if (b.st.yellow < 2) {
        this.log('yellow', b.side, b.p.name);
        if (dive) this.events[this.events.length - 1].dive = true;
        if (dissent) this.events[this.events.length - 1].dissent = true;
        return;
      }
    }
    // kartu merah (langsung atau kuning kedua): keluar lapangan, tim main dengan 10 orang
    b.st.red++;
    const c = this.clock();
    const e: MatchEvent = { t: this.t, min: c.min, kind: 'red', side: b.side, name: b.p.name };
    if (c.plus) e.plus = c.plus;
    if (card === 'yellow') e.second = true;
    if (dive) e.dive = true;
    if (dissent) e.dissent = true;
    this.events.push(e);
    b.on = false;
    b.st.off = this.t;
    b.st.offMin = c.min;
    if (this.owner === b) this.owner = null;
    this.refresh();
    if (TUNE.coach) this.redShape(b);
  }

  // --- langkah simulasi --------------------------------------------------------------

  step() {
    if (this.done) return;
    this.taking = null;
    if (this.so) {
      this.shootoutStep();
      return;
    }
    if (this.pause > 0) {
      // selebrasi gol: pencetak lari ke bendera sudut, rekan mengerumuninya, kiper merayakan di dekat gawang;
      // tim lawan berjalan kembali. Lalu semua kembali ke posisi untuk sepak mula (jam berhenti)
      this.pause -= DT;
      this.ballPhysics(false);
      const party = this.pause > 2.5 ? this.celeb : null;
      const mates = party ? this.mates(party.side).filter((b) => b.p.slot !== 'GK' && b !== party.scorer) : [];
      for (const b of this.active()) {
        let [x, y] = this.kickoffSpot(b);
        let sprint = false;
        if (party && b.side === party.side) {
          const sc = party.scorer;
          const side = b.side;
          if (b.p.slot === 'GK') {
            // kiper merayakan di samping gawangnya
            x = this.wx(side, 2.5);
            y = this.wy(side, 34 + (this.fy(side, b.y) >= 34 ? 6.5 : -6.5));
          } else if (sc && b === sc) {
            // pencetak gol berlari ke bendera sudut terdekat
            x = this.wx(side, PITCH_W - 2.5);
            y = this.wy(side, this.fy(side, sc.y) < 34 ? 2.5 : PITCH_H - 2.5);
            sprint = Math.hypot(b.x - x, b.y - y) > 3;
          } else if (sc) {
            // rekan setim mengerumuni pencetak gol
            const i = mates.indexOf(b);
            const ang = (i / Math.max(1, mates.length)) * Math.PI * 2;
            const r = 1.3 + (i % 3) * 0.5;
            x = clamp(sc.x + Math.cos(ang) * r, 0.5, PITCH_W - 0.5);
            y = clamp(sc.y + Math.sin(ang) * r, 0.5, PITCH_H - 0.5);
            sprint = Math.hypot(b.x - x, b.y - y) > 4;
          }
        }
        b.tx = x;
        b.ty = y;
        // akhir selebrasi: yang masih jauh dari posisinya berlari kecil kembali
        b.sprint = sprint || (!party && Math.hypot(b.x - x, b.y - y) > 12);
        this.move(b);
      }
      this.walkSubs();
      if (this.pause <= 0 && this.kickoffAfter !== null) {
        // pemain berjalan kembali ke posisinya; sepak mula menunggu sampai semua siap
        this.kickoff(this.kickoffAfter, false);
        this.kickoffAfter = null;
        this.celeb = null;
      }
      this.moveOfficials();
      return;
    }
    // jam berhenti saat bola mati besar (pelanggaran, pojok, penalti): wasit menunggu semua pemain siap
    if (!this.frozen()) {
      this.t += DT;
      this.possTime[this.poss] += DT;
    }
    if (this.t >= this.nextMental) {
      this.nextMental = this.t + HALF / 45;
      if (TUNE.coach) this.coachThink();
      this.mentality();
      this.mind();
    }

    // pergantian pemain kita: diputuskan pada menitnya, dilakukan saat bola mati berikutnya
    for (const sub of this.bench) {
      const team = sub.side === 0 ? this.input.home : this.input.away;
      if (sub.on || sub.st.on >= 0 || !team.sub || this.t < team.sub.at || this.inSub(sub)) continue;
      const out =
        this.bodies.find((b) => b.on && b.side === sub.side && b.p.slot === team.sub!.slot && !this.inSub(b)) ??
        // pemain di slot itu dikartu merah: pelatih menarik pemain lain
        this.bodies.find((b) => b.on && b.side === sub.side && b.p.slot !== 'GK' && slotGroup(b.p.slot) === slotGroup(team.sub!.slot) && !this.inSub(b));
      if (!out) continue;
      sub.p.num = out.p.num;
      this.substitute(out, sub);
    }
    // v18: bola lama tidak mati (jarang ada pelanggaran / bola keluar): pergantian tetap dilakukan
    if (this.pendingSubs.length && (this.restart || this.t - this.pendingSubs[0].at > TUNE.subWait)) this.runSubs();
    this.replaceHurt();

    this.coachSubs();

    const per = HALF / 45;
    if (this.half === 1 && this.t >= HALF) {
      if (this.added[0] < 0) {
        this.added[0] = this.addedTime(1);
        this.events.push({ t: this.t, min: 45, kind: 'added', side: 0, plus: this.added[0] });
      }
      if (this.t >= HALF + this.added[0] * per) {
        // jeda turun minum: sebagian tenaga pulih
        for (const b of this.bodies) {
          b.tire *= 0.8;
          b.energy = Math.min(1 - b.tire, b.energy + 0.1);
        }
        this.half = 2;
        this.log('half', 0);
        this.kickoff(1);
        return;
      }
    }
    if (this.half === 2) {
      const t2 = this.t - HALF - this.added[0] * per;
      if (t2 >= HALF && this.added[1] < 0) {
        this.added[1] = this.addedTime(2);
        this.events.push({ t: this.t, min: 90, kind: 'added', side: 0, plus: this.added[1] });
      }
      if (this.added[1] >= 0 && t2 >= HALF + this.added[1] * per) {
        if (this.level()) {
          // v20 laga gugur masih imbang: perpanjangan waktu (jeda singkat, sedikit tenaga pulih)
          for (const b of this.bodies) {
            b.tire *= 0.92;
            b.energy = Math.min(1 - b.tire, b.energy + 0.04);
          }
          this.half = 3;
          this.etStart[0] = this.t;
          this.log('extra', 0);
          this.kickoff(0);
          return;
        }
        this.finish();
        return;
      }
    }
    if (this.half === 3 || this.half === 4) {
      const h = this.half;
      const t3 = this.t - this.etStart[h - 3];
      if (t3 >= ET_HALF && this.added[h - 1] < 0) {
        this.added[h - 1] = this.addedTime(h);
        this.events.push({ t: this.t, min: h === 3 ? 105 : 120, kind: 'added', side: 0, plus: this.added[h - 1] });
      }
      if (this.added[h - 1] >= 0 && t3 >= ET_HALF + this.added[h - 1] * per) {
        if (h === 3) {
          this.half = 4;
          this.etStart[1] = this.t;
          this.log('half', 0);
          this.kickoff(1);
        } else if (this.level()) this.startShootout();
        else this.finish();
        return;
      }
    }

    for (const b of this.active()) {
      b.cool = Math.max(0, b.cool - DT);
      b.think -= DT;
      if (b.dive > 0) b.dive -= DT;
      if (b.check > 0) {
        b.check -= DT;
        // selesai turun: jeda beberapa detik sebelum turun lagi
        if (b.check <= 0) b.check = -(5 + this.rng.float(0, 5));
      } else if (b.check < 0) b.check = Math.min(0, b.check + DT);
      // v21 penyerang yang suka turun (Complete Forward, kebiasaan "Turun menjemput bola") sesekali turun ke kaki
      else if (
        TUNE.pin > 0 && b.rk.drop > 0 && b.rk.drop - b.tdrop < 5 && b.run <= 0 && isST(b.p.slot) && this.poss === b.side && this.owner && this.owner !== b && !this.restart &&
        this.rng.chance(TUNE.checkRate * b.rk.drop * (0.5 + (b.p.a.otb + b.p.a.dec) / 40) * Math.max(0, 1 + this.opol(b)[1] * this.opol(b)[0].oChk))
      ) {
        const ofx = this.fx(b.side, this.owner.x);
        if (ofx > 15 && ofx < 72) b.check = 2 + this.rng.float(0, 1.2);
      }
      let car: Body | undefined;
      if (b.run > 0) b.run -= DT;
      else if (
        this.poss === b.side && (car = this.owner ?? (TUNE.wt > 0 ? this.focus?.b : undefined)) && car.side === b.side && b.p.slot !== 'GK' && b !== car && !(TUNE.wt > 0 && this.pass?.to === b) &&
        // (v23: Teamwork tinggi lebih sering berlari untuk membantu pembawa bola)
        this.rng.chance(
          this.runWill(b, car) * TUNE.runRate * b.rk.runs * (1 + 0.08 * (this.tk[b.side]?.mentality ?? 0)) * (this.counterPhase(b.side) ? 1.6 : 1) *
            (1 + (b.p.a.tea - 10) * wmix(TUNE.teamRun, 0)) *
            // v24 menghadapi blok yang sudah siap: menjaga struktur, lari ke belakang garis saat pembawa bola bisa mengumpan ke depan
            (1 - TUNE.runHold * this.iq[b.side] * this.shapeW[b.side] * (this.canPlayForward(car) ? 0.3 : 1)) *
            // v34 kebijakan RL: pemain yang pandai bergerak tanpa bola (Off the Ball, Decisions, Teamwork)
            Math.max(0, 1 + this.opol(b)[1] * this.opol(b)[0].oRun),
        )
      ) {
        const mid = isCentralMid(b.p.slot) && !isHold(b.p.slot);
        const fwd = isST(b.p.slot) || isWing(b.p.slot) || isWideMid(b.p.slot) || isWB(b.p.slot);
        const bfx = this.fx(b.side, this.ball.x);
        // pemain cerdas mulai lari saat masih onside
        const onside = this.fx(b.side, b.x) < this.offsideLine(b.side) || this.rng.chance(0.25 - b.p.a.dec * 0.01);
        if (onside) {
          if (fwd) b.run = isST(b.p.slot) ? 2.5 : 3.2;
          else if (mid && bfx > 55) b.run = 4.5;
          if (b.run > 0) {
            b.think = 0;
            b.runY = this.runLane(b);
            if (TUNE.wt > 0) b.lean = this.rng.normal(0, 1) * (22 - (b.p.a.otb * 2 + b.p.a.ant) / 3) * 0.09;
          }
        }
      }
    }

    const live = !this.restart && !this.dead;
    this.stepGlide();
    this.stepLineDrop();
    if (live && this.t >= this.pcNext) {
      this.pcNext = this.t + 0.5;
      this.updateControl();
    }
    this.targets(live);
    if (this.dead) {
      this.dead.t -= DT;
      if (this.dead.t <= 0) {
        const d = this.dead;
        this.dead = null;
        this.setRestart(d);
      }
    } else if (this.restart) this.doRestart();
    else if (this.owner) {
      // lawan datang menekan: pemain yang membaca situasi melepas bola lebih cepat
      const o = this.owner;
      if (o.cool > 0.1 && o.p.slot !== 'GK') {
        const [, pd] = this.nearest(this.opponents(o.side), o.x, o.y);
        if (pd < 2.2 + o.p.a.ant * 0.05) o.cool = Math.min(o.cool, 0.1);
      }
      if (o.cool <= 0) this.decide(o);
    }

    // v30 bola di luar jangkauan pembawa bola (sentuhan terlalu jauh, bola memantul): ia harus berlari ke bola dulu,
    // tidak bisa berbelok ke arah lain sambil bola ikut "menempel"
    const own = this.owner;
    let keepT: [number, number] | null = null;
    let keepS: boolean | null = null;
    if (TUNE.loose > 0 && own && own.p.slot !== 'GK' && !this.restart && !this.dead) {
      const ball = this.ball;
      const lead = this.touchV * 0.35;
      const gx = ball.x + this.touchDx * lead - own.x;
      const gy = ball.y + this.touchDy * lead - own.y;
      const gd = Math.hypot(gx, gy);
      const sp = Math.hypot(own.vx, own.vy);
      if (Math.hypot(ball.x - own.x, ball.y - own.y) > footReach(own) && gd > 0.1) {
        const tdx = own.tx - own.x;
        const tdy = own.ty - own.y;
        const td = Math.hypot(tdx, tdy);
        if (TUNE.close > 0) {
          // v31 bola masih bergulir di depan: terus berlari mengejarnya (tidak melambat dan meninggalkan bola)
          keepT = [own.tx, own.ty];
          keepS = own.sprint;
          const L = Math.max(gd, 4, Math.min(td, 6));
          own.tx = own.x + (gx / gd) * L;
          own.ty = own.y + (gy / gd) * L;
          if (this.touchV > sp + 0.3 || sp > 4) own.sprint = true;
        } else if (sp < 1.5 || td < 0.5 || Math.abs(angDiff(Math.atan2(gy, gx), Math.atan2(tdy, tdx))) > 0.5) {
          keepT = [own.tx, own.ty];
          const L = Math.max(gd, Math.min(td, 6));
          own.tx = own.x + (gx / gd) * L;
          own.ty = own.y + (gy / gd) * L;
        }
      }
    }
    for (const b of this.active()) {
      if (b.entering) b.sprint = true;
      this.move(b);
    }
    if (keepT && own) [own.tx, own.ty] = keepT;
    if (keepS !== null && own) own.sprint = keepS;
    this.bump();
    this.turnAndScan();
    this.walkSubs();

    if (this.owner) {
      const o = this.owner;
      const sp = Math.hypot(o.vx, o.vy);
      // (v28: pelan / berdiri: bola di kaki di depan badan, ikut berputar bersama badan)
      const slowFace = TUNE.look > 0 && sp < 1.5;
      const fdx = slowFace ? Math.cos(o.face) : sp > 0.3 ? o.vx / sp : this.dir(o.side);
      const fdy = slowFace ? Math.sin(o.face) : sp > 0.3 ? o.vy / sp : 0;
      if (TUNE.touch > 0) this.carry(o, sp, fdx, fdy);
      else {
        this.ball.x = o.x + fdx * 0.6;
        this.ball.y = o.y + fdy * 0.6;
      }
      if (this.owner === o) {
        this.ball.z = 0;
        this.ball.vx = this.ball.vy = this.ball.vz = 0;
        this.tackles();
      }
    } else if (!this.restart) {
      this.ballPhysics(!this.dead);
    }
    this.moveOfficials();
  }

  /**
   * v22 dribel dengan sentuhan: saat berlari, pembawa bola mendorong bola sedikit ke depan lalu mengejarnya.
   * Makin cepat larinya makin jauh dorongannya; Dribbling, Technique, dan First Touch membuat sentuhannya lebih rapat.
   * Saat pelan / berdiri bola tetap di kaki; setelah berbelok, pemain menjangkau bola dulu sebelum mendorongnya lagi.
   */
  private carry(o: Body, sp: number, fdx: number, fdy: number) {
    const ball = this.ball;
    const FOOT = 0.5;
    const toFoot = (k: number) => {
      ball.x += (o.x + fdx * FOOT - ball.x) * k;
      ball.y += (o.y + fdy * FOOT - ball.y) * k;
    };
    // v30 bola di luar jangkauan kaki tidak pernah ditarik kembali ke kaki: bola terus bergulir dan pembawa bola harus
    // mengejarnya (lihat step). Terlalu jauh, atau lawan lebih dulu sampai di bola = bola liar
    if (TUNE.loose > 0 && o.p.slot !== 'GK') {
      const dist = Math.hypot(ball.x - o.x, ball.y - o.y);
      if (dist > footReach(o)) {
        let steal = false;
        const oa = o.p.a;
        for (const q of this.opponents(o.side)) {
          if (q.p.slot === 'GK' || q.cool > (TUNE.close > 0 ? 0 : 0.5) || q.hurt >= 0 || steal) continue;
          if (Math.hypot(ball.x - q.x, ball.y - q.y) >= Math.min(dist, footReach(q))) continue;
          if (TUNE.close <= 0) {
            steal = true;
            continue;
          }
          // v31 duel menyerobot bola: Tackling, Anticipation, Agility lawan vs Dribbling, Agility, First Touch pembawa bola
          const qa = q.p.a;
          const take = qa.tck * 0.35 + qa.ant * 0.35 + qa.agi * 0.3;
          const keep = oa.dri * 0.5 + oa.agi * 0.25 + oa.ft * 0.25;
          if (this.rng.chance(duelP(take - keep, 0.5, 0.95))) steal = true;
          else q.cool = 0.4 + (20 - qa.agi) * 0.02;
        }
        const far = TUNE.close > 0 ? 2.2 + (oa.agi + oa.dri) * 0.025 : 2.4 + oa.agi * 0.02;
        if (steal || dist > far) {
          this.owner = null;
          this.lastTouch = o;
          ball.vx = this.touchDx * this.touchV;
          ball.vy = this.touchDy * this.touchV;
          this.touchV = 0;
          this.looseBy = { b: o, t: this.t };
          if (steal) o.st.lost++;
          return;
        }
        if (this.touchV > 0) {
          ball.x += this.touchDx * this.touchV * DT;
          ball.y += this.touchDy * this.touchV * DT;
          this.touchV = Math.max(0, this.touchV - TOUCH_DEC * DT);
        }
        ball.x = clamp(ball.x, 0.2, PITCH_W - 0.2);
        ball.y = clamp(ball.y, 0.2, PITCH_H - 0.2);
        return;
      }
    }
    // kiper memegang bola dengan tangan; pemain yang pelan / berdiri menjaga bola di kakinya
    if (sp < 1.5 || o.p.slot === 'GK') {
      this.touchV = 0;
      toFoot(0.4);
    } else {
      // bola masih bergulir setelah sentuhan terakhir
      if (this.touchV > 0) {
        ball.x += this.touchDx * this.touchV * DT;
        ball.y += this.touchDy * this.touchV * DT;
        this.touchV = Math.max(0, this.touchV - TOUCH_DEC * DT);
      }
      const rx = ball.x - o.x;
      const ry = ball.y - o.y;
      const dist = Math.hypot(rx, ry);
      const ahead = rx * fdx + ry * fdy;
      if (dist > 0.7 && ahead < dist * 0.7) {
        // arah lari berubah: pemain menahan dan menarik bola ke arah barunya (bukan berlari meninggalkan bola);
        // berbelok dengan bola memakan kecepatan, pemain yang lincah & jago menggiring kehilangan lebih sedikit
        // (v25: dulu bola hanya digeser 35% per langkah dan bisa tertinggal 2 m di belakang pemain)
        this.touchV = 0;
        if (TUNE.turnBall > 0) {
          toFoot(0.75);
          const a = o.p.a;
          const keep = clamp(0.62 + (a.agi + a.dri + a.tec) * 0.0055, 0.65, 0.93);
          o.vx *= keep;
          o.vy *= keep;
        } else toFoot(0.35);
      } else if (ahead <= FOOT + 0.05 || dist > 3) {
        // sampai di bola: sentuhan berikutnya
        const a = o.p.a;
        const ctrl = (a.dri * 2 + a.tec + a.ft) / 4;
        let push = clamp((0.3 + sp * 0.3) * (1.35 - ctrl / 40) * TUNE.touch, 0.2, 3.5);
        if (TUNE.close > 0) {
          // v31 kontrol rapat: penggiring bagus menyentuh bola lebih pendek, apalagi saat lawan dekat
          const [, pd] = this.nearest(this.opponents(o.side), o.x, o.y);
          const tight = pd < 4 ? clamp(0.4 + (20 - a.dri) * 0.035, 0.4, 1) : 1;
          push = clamp((0.3 + sp * 0.3) * Math.max(0.45, 1.5 - ctrl / 20) * tight * TUNE.touch, 0.15, 3.5);
        }
        this.touchV = sp + push;
        this.touchDx = fdx;
        this.touchDy = fdy;
        ball.x = o.x + fdx * FOOT;
        ball.y = o.y + fdy * FOOT;
      }
    }
    // v25 bola tidak pernah tertinggal di belakang badan pembawa bola yang berlari
    if (TUNE.turnBall > 0 && sp >= 1.5 && o.p.slot !== 'GK') {
      const back = (ball.x - o.x) * fdx + (ball.y - o.y) * fdy;
      if (back < 0.25) {
        this.touchV = 0;
        toFoot(1);
      }
    }
    ball.x = clamp(ball.x, 0.2, PITCH_W - 0.2);
    ball.y = clamp(ball.y, 0.2, PITCH_H - 0.2);
  }

  /** v23 arah ke tengah gawang lawan (radian, bingkai dunia) */
  private goalDir(b: Body): number {
    return Math.atan2(34 - b.y, this.wx(b.side, PITCH_W) - b.x);
  }

  /**
   * v23 Vision = jangkauan pandang: pemain hanya melihat rekan di depan badannya (Vision 1 sekitar 120°, 10 sekitar
   * 200°, 20 sekitar 290°). Rekan di luar pandangan hanya diketahui kalau baru saja scanning (Teamwork), atau
   * sangat dekat (terdengar memanggil). Kiper selalu melihat lapangan.
   */
  private sees(c: Body, m: Body): boolean {
    if (TUNE.fov <= 0 || c.p.slot === 'GK') return true;
    const dx = m.x - c.x;
    const dy = m.y - c.y;
    if (dx * dx + dy * dy < 25 || this.t - c.scan < TUNE.scanMem) return true;
    return Math.abs(angDiff(Math.atan2(dy, dx), c.face)) <= fovHalf(c.p.a.vis);
  }

  /**
   * v23 arah hadap badan: berlari = menghadap arah lari; diam / jogging = menghadap bola; pembawa bola yang pelan
   * berbalik menghadap gawang lawan (Agility & Technique, lebih lambat kalau ditempel lawan). Lalu scanning:
   * pemain ber-Teamwork tinggi lebih sering menoleh melihat posisi rekan.
   */
  private turnAndScan() {
    const ball = this.ball;
    const smooth = TUNE.look > 0;
    for (const b of this.active()) {
      const sp = Math.hypot(b.vx, b.vy);
      const a = b.p.a;
      const own = b === this.owner;
      let want: number;
      let rate: number;
      if (!smooth) {
        if (own) {
          want = sp > 1 ? Math.atan2(b.vy, b.vx) : this.goalDir(b);
          const [, pd] = this.nearest(this.opponents(b.side), b.x, b.y);
          rate = (2.5 + (a.agi + a.tec) * 0.1) * (pd < 2 ? 0.5 : 1);
        } else {
          want = sp > 4 ? Math.atan2(b.vy, b.vx) : Math.atan2(ball.y - b.y, ball.x - b.x);
          rate = 7;
        }
        b.face += clamp(angDiff(want, b.face), -rate * DT, rate * DT);
      } else {
        const bdx = ball.x - b.x;
        const bdy = ball.y - b.y;
        const toBall = Math.atan2(bdy, bdx);
        if (own) {
          // v28 pembawa bola: berlari = fokus ke bola di depan kakinya; pelan = membuka badan ke arah gawang lawan;
          // sedang berbalik untuk menendang ke belakang = ke arah itu
          if (this.t - b.aimAt < 0.8 && b.aimAt >= this.gotAt) want = b.aim;
          else if (sp >= 1.5) want = Math.hypot(bdx, bdy) > 0.25 ? toBall : Math.atan2(b.vy, b.vx);
          else want = sp > 0.8 ? Math.atan2(b.vy, b.vx) : this.goalDir(b);
          const [, pd] = this.nearest(this.opponents(b.side), b.x, b.y);
          rate = (2.5 + (a.agi + a.tec) * 0.1) * (pd < 2 ? 0.5 : 1);
        } else if (this.t - b.aimAt < 0.5) {
          // baru saja menendang: mata mengikuti arah tendangan
          want = b.aim;
          rate = 3.2 + a.agi * 0.12;
        } else {
          // berlari kencang = menghadap arah lari, pelan = menghadap bola, di antaranya dicampur (tidak berpindah
          // tiba-tiba); kalau keduanya berlawanan, badan berputar lewat sisi yang sudah dekat
          const wv = clamp((sp - 2.5) / 3, 0, 1);
          let d = sp > 0.1 ? angDiff(Math.atan2(b.vy, b.vx), toBall) : 0;
          if (Math.abs(d) > 2.6 && Math.sign(angDiff(b.face, toBall)) !== Math.sign(d)) d -= Math.sign(d) * 2 * Math.PI;
          want = toBall + d * wv;
          if (this.pass?.to === b) {
            // v29 bola sudah dekat (< 8 m): mata ke bola saja
            if (TUNE.focus > 0 && Math.hypot(bdx, bdy) < 8) want = toBall;
            // v23 penerima umpan yang baru scanning membuka badan setengah ke arah gawang lawan (menerima dengan kaki belakang)
            else if (this.t - b.scan < TUNE.scanMem) want += angDiff(this.goalDir(b), want) * 0.5;
          }
          rate = 3.2 + a.agi * 0.12;
        }
        // kecepatan putar terbatas, dan melambat saat mendekati arah tujuan (tidak menyentak)
        b.face += clamp(angDiff(want, b.face) * 0.55, -rate * DT, rate * DT);
      }
      // v29 fokus: pembawa bola yang sedang menggiring dan penerima umpan yang bolanya sudah dekat tidak menoleh
      let busy =
        TUNE.focus > 0 && ((own && sp >= 1.5) || (this.pass?.to === b && Math.hypot(ball.x - b.x, ball.y - b.y) < 10));
      if (TUNE.stick > 0 && !busy) {
        // v31b juga tidak menoleh saat menggiring pelan, mengejar sentuhannya sendiri yang lepas, atau di dekat bola liar
        const lb = this.looseBy;
        busy =
          (own && sp >= 0.5) ||
          (!this.owner && lb !== null && lb.b === b && this.t - lb.t < 2) ||
          (!this.owner && !this.pass && Math.hypot(ball.x - b.x, ball.y - b.y) < 4);
      }
      if (TUNE.scan > 0 && !busy && b.p.slot !== 'GK' && this.rng.chance((0.15 + a.tea * 0.045) * TUNE.scan * DT)) b.scan = this.t;
    }
  }

  /**
   * v28 hitbox: tiap pemain punya badan (radius dari tinggi badan & Strength) dan tidak bisa menembus badan lain.
   * Badan yang bertumpuk didorong terpisah, yang lebih kuat & tinggi bergeser lebih sedikit, dan kecepatan saling
   * mendekat dihentikan. Saat bola hidup rekan setim juga menjaga jarak pribadi (didorong pelan, bukan ditabrak).
   * Pemain yang terkapar cedera tidak dihitung (dilangkahi).
   */
  private bump() {
    if (TUNE.hitbox <= 0) return;
    const all = this.onPitch[2];
    const live = !this.restart && !this.dead;
    const rad = (b: Body) => clamp(0.3 + (b.p.a.hgt - 180) * 0.002 + (b.p.a.str - 10) * 0.003, 0.26, 0.4);
    const mass = (b: Body) => 1 + (b.p.a.str - 10) * 0.05 + (b.p.a.hgt - 180) * 0.01;
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      if (p.dive > 0 || p.leaving || p.entering) continue;
      for (let j = i + 1; j < all.length; j++) {
        const q = all[j];
        if (q.dive > 0 || q.leaving || q.entering) continue;
        let dx = q.x - p.x;
        let dy = q.y - p.y;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) continue;
        let d = Math.hypot(dx, dy);
        const hard = rad(p) + rad(q);
        const need = live && p.side === q.side ? Math.max(hard, TUNE.mateSpace) : hard;
        if (d >= need) continue;
        if (d < 1e-6) {
          // tepat bertumpuk: dipisah ke arah yang tetap (deterministik)
          dx = p.side === 0 ? -1 : 1;
          dy = 0;
          d = 1e-6;
        }
        const ux = dx / d;
        const uy = dy / d;
        // menembus badan: dipisah penuh; jarak pribadi rekan: didorong pelan
        const push = Math.max(0, hard - d) + (need - Math.max(d, hard)) * 0.25;
        const mp = mass(p);
        const mq = mass(q);
        const wp = mq / (mp + mq);
        const wq = mp / (mp + mq);
        p.x -= ux * push * wp;
        p.y -= uy * push * wp;
        q.x += ux * push * wq;
        q.y += uy * push * wq;
        if (d < hard) {
          const rv = (q.vx - p.vx) * ux + (q.vy - p.vy) * uy;
          if (rv < 0) {
            p.vx += ux * rv * wp;
            p.vy += uy * rv * wp;
            q.vx -= ux * rv * wq;
            q.vy -= uy * rv * wq;
          }
        }
      }
    }
  }

  /** v23 Creativity yang aktif (0..1): hanya dengan kebebasan (peran bebas, kebiasaan bergerak bebas, instruksi lebih ekspresif) */
  private creative(c: Body): number {
    if (TUNE.creK <= 0) return 0;
    const tk = this.tk[c.side];
    const free = clamp((c.rk.roam - 0.15) / 0.5 + (tk ? tk.creative * 0.25 : 0), 0, 1);
    return ((free * Math.max(0, c.p.a.cre - 8)) / 12) * TUNE.creK;
  }

  /**
   * v23 risiko percobaan kreatif: tambahan salah arah umpan (positif = lebih meleset). Consistency tinggi menurunkan
   * risikonya, bahkan membuatnya lebih akurat dari biasa (high risk high reward)
   */
  private creRisk(c: Body, cr: number): number {
    return cr * (0.55 - c.p.a.cons * 0.035);
  }

  /** v26 seberapa jauh pemain membaca permainan (0..1): atribut berpikir (5 = 0, 15 = 1) + kecerdasan timnya */
  /** v34 kebijakan RL gerak tanpa bola saat menyerang (Off the Ball, Decisions, Teamwork) */
  private opol(b: Body): [Policy, number] {
    const a = b.p.a;
    return [this.pol[b.side][policyGroup(b.p.slot)], TUNE.rl > 0 ? this.smart(b, a.otb, a.dec, a.tea) * TUNE.rl : 0];
  }

  /**
   * v38 Off the Ball = kapan berlari, bukan hanya seberapa sering: yang tinggi menunggu sampai pembawa bola mengangkat
   * kepala dan bisa mengumpan ke depan, yang rendah lari di waktu yang salah dan merusak bentuk tim
   */
  private runWill(b: Body, c: Body): number {
    const o = b.p.a.otb;
    if (TUNE.wt <= 0) return o;
    const wise = clamp((o - 4) / 13, 0, 1);
    return wmix(o, (7 + o * 0.3) * (this.canPlayForward(c) ? 0.9 + 0.7 * wise : 1 - 0.85 * wise));
  }

  /** v34 kebijakan RL bertahan pemain ini, dan seberapa besar ia memakainya (Anticipation, Positioning, Decisions) */
  private dpol(b: Body): [Policy, number] {
    const a = b.p.a;
    return [this.pol[b.side][policyGroup(b.p.slot)], TUNE.rl > 0 ? this.smart(b, a.ant, a.pos, a.dec) * TUNE.rl : 0];
  }

  private smart(c: Body, a1: number, a2: number, a3 = a2): number {
    return clamp(((a1 + a2 + a3) / 3 - 5) / 10, 0, 1) * (0.4 + 0.6 * this.iq[c.side]);
  }

  /**
   * v26 AI pemicu pressing (0..): pembawa bola membelakangi arah serangannya, bola belum terkontrol setelah diterima,
   * terjepit di garis samping, atau tekniknya lemah. Penekan yang membaca permainan (Anticipation, Decisions) langsung
   * menutup walaupun timnya sedang bertahan dalam.
   */
  private aiTrigger(b: Body, o: Body): number {
    if (TUNE.trig <= 0 || Math.hypot(b.x - o.x, b.y - o.y) > 12) return 0;
    const a = b.p.a;
    const read = clamp(((a.ant + a.dec) / 2 - 6) / 10, 0, 1) * (0.5 + 0.5 * this.iq[b.side]);
    if (read <= 0) return 0;
    let s = 0;
    if (Math.cos(angDiff(o.face, this.goalDir(o))) < -0.2) s += 0.6;
    const ball = this.ball;
    if (this.t - this.gotAt < 0.8 && Math.hypot(ball.x - o.x, ball.y - o.y) > 1.1) s += 0.5;
    if (Math.abs(this.fy(o.side, o.y) - 34) > 27) s += 0.4;
    if ((o.p.a.tec + o.p.a.ft) / 2 < 9) s += 0.2;
    return s * read * TUNE.trig;
  }

  /** v26 AI arah menekan: dari sisi dalam supaya pembawa bola di sayap terdorong ke garis samping (y dunia) */
  private aiShowWide(b: Body, o: Body): number {
    if (TUNE.trig <= 0) return 0;
    const fy = this.fy(o.side, o.y);
    if (Math.abs(fy - 34) < 8) return 0;
    const a = b.p.a;
    return Math.sign(34 - o.y) * 1.4 * clamp(((a.pos + a.dec) / 2 - 6) / 10, 0, 1) * TUNE.trig;
  }

  /**
   * v26 hilang konsentrasi sesaat (ball-watching): saat bola jauh, pembela & gelandang dengan Concentration rendah
   * (turun lagi saat lelah) kadang berhenti membaca situasi 0,8-1,8 detik. true = sedang lengah.
   */
  private lapsed(b: Body, ball: { x: number; y: number }): boolean {
    if (this.t < b.lapse) return true;
    if (TUNE.lapse <= 0 || b.p.slot === 'GK' || Math.hypot(ball.x - b.x, ball.y - b.y) < 12) return false;
    if (!this.rng.chance(Math.max(0, 15 - b.p.a.con) * wmix(0.0012, 0.002) * TUNE.lapse)) return false;
    b.lapse = this.t + this.rng.float(0.8, 1.8);
    this.lapses[b.side]++;
    return true;
  }

  /** v22 titik bola ditendang: dari bola yang sedang didribel (kalau sudah di depan kaki), bukan dari badan pemain */
  private kickFrom(c: Body): [number, number] | null {
    if (TUNE.touch <= 0 || this.owner !== c) return null;
    const ball = this.ball;
    return Math.hypot(ball.x - c.x, ball.y - c.y) > 0.75 ? [ball.x, ball.y] : null;
  }

  /** Pemain pengganti mengambil tempat, peran, dan tugas yang diminta pelatih untuk tempat itu */
  private takeSlot(sub: Body, out: Body) {
    sub.p = { ...sub.p, slot: out.p.slot, role: out.p.role ?? sub.p.role, duty: out.p.duty ?? sub.p.duty, oop: out.p.oop };
    const duty = sub.p.duty === 'Au' ? (out.autoDuty ?? 'Su') : sub.p.duty;
    if (sub.p.duty === 'Au') sub.autoDuty = duty;
    sub.rk = this.styleOf(sub.p, duty);
    // v19 pengganti dari lini lain (mis. bek masuk menggantikan penyerang): pelatih menyusun ulang tempat pemain
    if (TUNE.coach && sub.home !== 'GK' && sub.p.slot !== 'GK' && slotGroup(sub.home) !== slotGroup(sub.p.slot)) this.reshape(sub.side, this.shape[sub.side]);
  }

  /** Serangan balik: beberapa detik setelah merebut bola, tim yang diinstruksikan langsung menyerang */
  private counterPhase(side: 0 | 1): boolean {
    return !!this.tk[side]?.counter && this.t - this.wonAt[side] < 4;
  }

  /** Counter-press: beberapa detik setelah kehilangan bola, tim yang diinstruksikan langsung merebut kembali */
  private counterPressing(side: 0 | 1): boolean {
    return !!this.tk[side]?.counterPress && this.t - this.wonAt[(1 - side) as 0 | 1] < 3;
  }

  /** Jam berhenti: bola mati besar sedang disiapkan */
  frozen(): boolean {
    const r = this.restart ?? this.dead;
    // selebrasi gol dan pemain pengganti yang sedang masuk juga menghentikan jam
    return this.pause > 0 || (!!r && (FROZEN.has(r.kind) || (this.entering > 0 && !!this.restart)));
  }

  /** Wasit & asisten wasit bergerak ke posisinya (tanpa angka acak: hasil laga tidak berubah) */
  private moveOfficials() {
    const r = this.restart ?? this.dead;
    const bx = r ? r.x : this.ball.x;
    const by = r ? r.y : this.ball.y;
    for (const o of this.officials) {
      let tx: number;
      let ty: number;
      if (o.role === 'ref') {
        // diagonal kiri: dari dekat pojok kiri atas ke pojok kanan bawah, sedikit di belakang arah serangan
        const diag = 8 + ((clamp(bx, 16, 89) - 16) / 73) * 52;
        tx = bx - this.dir(this.poss) * 7;
        let off = clamp(diag - by, -12, 12);
        if (Math.abs(off) < 7) off = (off >= 0 ? 1 : -1) * 7;
        ty = by + off;
        if (r?.kind === 'corner' || r?.kind === 'penalty') {
          // bola mati di depan gawang: wasit berdiri di tepi kotak, menghadap mulut gawang
          const gx = bx < PITCH_W / 2 ? 0 : PITCH_W;
          tx = gx + (gx === 0 ? 1 : -1) * 15;
          ty = 34 + (by < 34 ? 12 : -12);
        }
        tx = clamp(tx, 6, PITCH_W - 6);
        ty = clamp(ty, 3, PITCH_H - 3);
      } else {
        // asisten wasit: sejajar bek kedua terakhir (atau bola kalau lebih dekat ke garis gawang)
        const right = o.role === 'ar1';
        const defSide = (this.dir(0) > 0) === right ? 1 : 0; // tim yang menjaga gawang di separuh ini
        const xs = this.onPitch[defSide].map((b) => b.x).sort((p, q) => (right ? q - p : p - q));
        const second = xs[1] ?? PITCH_W / 2;
        tx = right ? clamp(Math.max(second, bx), PITCH_W / 2, PITCH_W) : clamp(Math.min(second, bx), 0, PITCH_W / 2);
        ty = right ? -1.4 : PITCH_H + 1.4;
      }
      const dx = tx - o.x;
      const dy = ty - o.y;
      const d = Math.hypot(dx, dy);
      const want = d < 0.3 ? 0 : Math.min(o.role === 'ref' ? 8 : 7.5, d * 1.2 + 0.3);
      let ax = (d ? (dx / d) * want : 0) - o.vx;
      let ay = (d ? (dy / d) * want : 0) - o.vy;
      const al = Math.hypot(ax, ay);
      const lim = 6 * DT;
      if (al > lim) {
        ax *= lim / al;
        ay *= lim / al;
      }
      o.vx += ax;
      o.vy += ay;
      o.x += o.vx * DT;
      o.y += o.vy * DT;
    }
  }

  /** Jalankan sampai selesai (tanpa tampilan) */
  run(): EngineResult {
    while (!this.done) this.step();
    return this.result();
  }

  result(): EngineResult {
    const all = [...this.bodies, ...this.bench.filter((b) => !this.bodies.includes(b))];
    const ratings: Record<string, number> = {};
    const stats: Record<string, PStats> = {};
    for (const b of all) {
      if (b.st.on < 0) continue;
      stats[b.p.id] = b.st;
      ratings[b.p.id] = rate(b, this.score);
    }
    let motm = '';
    for (const id of Object.keys(ratings)) if (!motm || ratings[id] > ratings[motm]) motm = id;
    return {
      score: [...this.score] as [number, number],
      events: this.events.filter((e) => e.kind !== 'kickoff'),
      stats,
      ratings,
      motm,
      possession: possessionPct(this.possTime),
      shots: [...this.shots] as [number, number],
      onTarget: [...this.onTarget] as [number, number],
      corners: [...this.corners] as [number, number],
      added: [Math.max(0, this.added[0]), Math.max(0, this.added[1])],
      fouls: [...this.fouls] as [number, number],
      ...(this.etStart[0] > 0 ? { et: true } : {}),
      ...(this.so ? { pens: [...this.so.goals] as [number, number] } : {}),
    };
  }
}

/** Waktu menempuh jarak d dengan kecepatan awal u, percepatan acc, sampai kecepatan puncak vmax */
function runTime(d: number, u: number, vmax: number, acc: number): number {
  const dAcc = (vmax * vmax - u * u) / (2 * acc);
  return d <= dAcc ? (Math.sqrt(u * u + 2 * acc * d) - u) / acc : (vmax - u) / acc + (d - dAcc) / vmax;
}

function segDist(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const u = len2 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1) : 0;
  return Math.hypot(ax + u * dx - px, ay + u * dy - py);
}

/** Satu langkah fisika bola: gravitasi, pantulan, gesekan rumput */
export function stepBall(x: number, y: number, z: number, vx: number, vy: number, vz: number, drag = 0): [number, number, number, number, number, number] {
  x += vx * DT;
  y += vy * DT;
  if (drag > 0 && z > 0.15) {
    // v31b hambatan udara (kuadrat kecepatan)
    const k = 1 / (1 + drag * Math.hypot(vx, vy) * DT);
    vx *= k;
    vy *= k;
  }
  if (z > 0 || vz > 0) {
    z += vz * DT;
    vz -= G * DT;
    if (z <= 0) {
      z = 0;
      if (vz < -2) {
        // memantul: kehilangan banyak kecepatan di rumput (v31b: lebih banyak, bola tidak meluncur jauh setelah jatuh)
        const keep = drag > 0 ? 0.52 : 0.62;
        vz = -vz * (drag > 0 ? 0.35 : 0.4);
        vx *= keep;
        vy *= keep;
      } else vz = 0;
    }
  } else {
    const sp = Math.hypot(vx, vy);
    if (sp > 0) {
      const ns = Math.max(0, sp - (rollDec() + grassK() * sp) * DT);
      vx *= ns / sp;
      vy *= ns / sp;
    }
  }
  return [x, y, z, vx, vy, vz];
}

export interface EngineResult {
  score: [number, number];
  events: MatchEvent[];
  stats: Record<string, PStats>;
  ratings: Record<string, number>;
  motm: string;
  possession: [number, number];
  shots: [number, number];
  onTarget: [number, number];
  corners: [number, number];
  fouls: [number, number];
  /** menit tambahan babak 1 dan 2 */
  added?: [number, number];
  /** v20 laga gugur: dimainkan sampai perpanjangan waktu, dan skor adu penalti (kalau ada) */
  et?: boolean;
  pens?: [number, number];
}

/** Menit bermain dari statistik laga (jam pertandingan; laga lama memakai detik permainan) */
export function minutesPlayed(st: PStats): number {
  if (st.on < 0) return 0;
  if (st.onMin !== undefined || st.offMin !== undefined) return Math.max(0, (st.offMin ?? 90) - (st.onMin ?? 0));
  return Math.max(0, (((st.off ?? FULL) - st.on) / FULL) * 90);
}

export function possessionPct(t: [number, number]): [number, number] {
  const home = Math.round((t[0] / (t[0] + t[1] || 1)) * 100);
  return [home, 100 - home];
}

/** Rating pemain (juga dipakai untuk rating langsung selama laga di layar pertandingan) */
export function rate(b: Body, score: [number, number]): number {
  const s = b.st;
  const mins = minutesPlayed(s) / 90;
  const my = score[b.side];
  const their = score[1 - b.side];
  let r = 6.3;
  r += s.goals * 1.0 + s.assists * 0.7 + s.keyPasses * 0.15 + s.onTarget * 0.1 - (s.shots - s.onTarget) * 0.04;
  if (s.passes >= 4) r += (s.passesOk / s.passes - 0.75) * 1.6;
  r += s.tackles * 0.12 + s.interceptions * 0.1 + s.dribbles * 0.05 - s.lost * 0.06 - s.offsides * 0.05;
  r += my > their ? 0.3 : my < their ? -0.3 : 0;
  if (b.p.slot === 'GK') r += s.saves * 0.3 - s.conceded * 0.35 + (their === 0 ? 0.6 : 0);
  else if (isDef(b.p.slot)) r += (their === 0 ? 0.4 : 0) - their * 0.12;
  r -= s.yellow * 0.3 + s.fouls * 0.04;
  r = 6.5 + (r - 6.5) * (0.4 + 0.6 * Math.min(1, mins));
  r -= s.red * 2;
  return Math.round(clamp(r, 3, 10) * 10) / 10;
}

/** Jalankan pertandingan penuh tanpa tampilan */
export function playEngine(input: EngineInput): EngineResult {
  return new Match(input).run();
}

