// Tipe data inti game. Skala atribut, CA/PA, personality, dan hidden attributes
// sengaja dibuat sama dengan Football Manager (1-20, CA/PA 1-200) supaya ekspor
// ke FM tidak butuh konversi.

import type {
  TechnicalAttr,
  MentalAttr,
  PhysicalAttr,
  GoalkeepingAttr,
  PersonalityAttr,
  HiddenAttr,
  Position,
} from './data/attributes';
import type { Origin, FamilyWealth } from './gen/character';
import type { EngineInput } from './sim/engine';

export type Confederation = 'UEFA' | 'AFC' | 'CONMEBOL' | 'CAF' | 'CONCACAF';

export interface Country {
  id: string; // kode 3 huruf, mis. IDN
  name: string; // nama dalam bahasa Indonesia
  confederation: Confederation;
  nameStyle: string; // kunci pool nama
  footballRep: number; // 1-100, kekuatan sepak bola negara
}

export interface League {
  id: string;
  countryId: string;
  name: string; // nama fiktif
  division: number; // 1 = divisi teratas
  reputation: number; // 1-100
  seasonStartMonth: number; // 1-12
  foreignShare: number; // 0-1, perkiraan porsi pemain asing di skuad senior
  promoted: number;
  relegated: number;
  active: boolean; // dipilih user: disimulasikan penuh atau versi ringan
}

export type BadgeShape = 'shield' | 'round' | 'classic' | 'diamond';

export interface Club {
  id: string;
  name: string;
  realRef: string; // catatan internal: klub asli yang direferensikan, tidak ditampilkan
  leagueId: string;
  countryId: string;
  city: string;
  colors: [string, string];
  badge: { shape: BadgeShape; initials: string };
  reputation: number; // 1-100
  stadiumCapacity: number;
  facilities: { training: number; youth: number }; // bintang 1-5
  finances: { balance: number; wageBudget: number }; // dalam EUR
  fanBase: number; // perkiraan jumlah fans
  playingStyle: PlayingStyle;
  managerId: string;
  /** v0.62 tanggal manajer sekarang mulai (save lama: tidak ada) */
  managerSince?: string;
}

export type PlayingStyle =
  | 'Possession'
  | 'Gegenpress'
  | 'Counter'
  | 'Direct'
  | 'Wing Play'
  | 'Defensive';

export interface Person {
  id: string;
  firstName: string;
  lastName: string; // boleh kosong untuk nama tunggal (umum di Indonesia/Brasil)
  nationalityId: string;
  birthDate: string; // YYYY-MM-DD
}

export type SquadRole = 'Inti' | 'Rotasi' | 'Pelapis' | 'Pemain muda';

export interface Contract {
  clubId: string;
  wagePerWeek: number; // EUR
  expires: string; // YYYY-MM-DD
  role: SquadRole;
  /** v0.60 klausul pelepasan (EUR): klub yang sanggup membayar tidak bisa ditolak */
  releaseClause?: number;
  /** bonus performa (EUR, sebelum pajak); kontrak lama tidak punya */
  bonus?: ContractBonus;
  /** v0.60 kenaikan gaji tiap awal musim (1 Juli), mis. 0.05 = 5% */
  raise?: number;
  /** tahun kenaikan gaji terakhir */
  raised?: number;
  /** v0.60 bonus loyalitas (EUR): cair kalau kontrak dijalani sampai habis atau diperpanjang */
  loyalty?: number;
}

/** Bonus performa di kontrak: per laga, per gol/assist/clean sheet, per trofi */
export interface ContractBonus {
  /** dimainkan (starter atau masuk dari bangku) */
  app: number;
  /** di bangku cadangan tapi tidak dimainkan */
  unused: number;
  goal: number;
  assist: number;
  /** clean sheet (kiper & bek, minimal 60 menit) */
  cs: number;
  /** juara liga, piala, atau kompetisi benua bersama klub ini */
  trophy: number;
}

export interface Player extends Person {
  positions: Partial<Record<Position, number>>; // keakraban posisi 1-20
  mainPosition: Position;
  heightCm: number;
  weightKg: number;
  leftFoot: number; // 1-20
  rightFoot: number; // 1-20
  technical: Record<TechnicalAttr, number>;
  mental: Record<MentalAttr, number>;
  physical: Record<PhysicalAttr, number>;
  goalkeeping: Record<GoalkeepingAttr, number>;
  personality: Record<PersonalityAttr, number>;
  hidden: Record<HiddenAttr, number>;
  ca: number; // 1-200, tersembunyi
  pa: number; // 1-200, tersembunyi
  reputation: { home: number; world: number }; // 1-100
  contract: Contract | null;
  isYouth: boolean; // skuad U19/akademi
  preferredRole: string; // id peran favorit (lihat data/roles.ts)
  isUser?: boolean;
}

export type StaffRole = 'Manager' | 'Agent' | 'Coach';

export interface Staff extends Person {
  role: StaffRole;
  clubId: string | null;
  reputation: number; // 1-100
  manManagement: number; // 1-20
  workingWithYoungsters: number; // 1-20
  tacticalKnowledge: number; // 1-20
  preferredStyle: PlayingStyle;
}

export interface World {
  seed: string;
  version: number;
  startDate: string;
  countries: Country[];
  leagues: League[];
  clubs: Club[];
  players: Player[];
  staff: Staff[];
  seasons: Record<string, LeagueSeason>; // musim berjalan / berikutnya per liga
  honours: Honour[]; // juara liga tiap musim
  /** sepak bola internasional: kualifikasi & turnamen (dibuat saat pertama dibutuhkan) */
  intl?: IntlState;
  /** piala domestik musim berjalan per liga (dibuat saat pertama dibutuhkan) */
  cups?: Record<string, Cup>;
  /** juara piala domestik tiap musim */
  cupHonours?: CupHonour[];
  /** klasemen akhir musim terakhir yang selesai per liga (urutan id klub), untuk jatah kompetisi benua */
  finalTables?: Record<string, { season: string; order: string[] }>;
  /** kompetisi antarklub benua edisi berjalan, per id kompetisi */
  continental?: Record<string, ContComp>;
  /** juara kompetisi antarklub benua */
  contHonours?: CupHonour[];
  /** statistik musim berjalan semua pemain per liga (untuk penghargaan & rekor) */
  ledger?: Record<string, SeasonLedger>;
  records?: WorldRecords;
  tallies?: Tallies;
  /** penghargaan individu terbaru (semua liga + dunia), terbaru di depan */
  awards?: AwardEntry[];
  /** kandidat penghargaan dunia dari musim terakhir tiap liga */
  candidates?: Record<string, Candidate[]>;
  /** peringkat penghargaan dunia terakhir */
  worldAward?: { year: string; top: Candidate[]; young: Candidate[] };
  /** nama kompetisi yang diganti pemain lewat editor nama (id benua mis. EU1, atau `cup:<liga>`) */
  compNames?: Record<string, string>;
  /** nama bawaan game sebelum diganti lewat editor nama, per `<jenis>:<id>`, untuk dikembalikan */
  originalNames?: Record<string, string>;
  /** v0.58 bursa transfer dunia: perpindahan pemain AI (terbaru di depan) */
  transfers?: WorldTransfer[];
  /** v0.62 kabar dunia: pergantian manajer, klub diambil alih, krisis, legenda pensiun */
  history?: WorldEvent[];
}

/** v0.58 satu perpindahan pemain AI antarklub */
/** v0.62 kejadian di dunia game */
export interface WorldEvent {
  date: string;
  kind: 'sack' | 'poach' | 'takeover' | 'crisis' | 'retire';
  text: string;
  clubId?: string;
}

export interface WorldTransfer {
  date: string;
  playerId: string;
  name: string;
  age: number;
  pos: Position;
  fromId: string;
  toId: string;
  /** perkiraan biaya (EUR) */
  fee: number;
  ca: number;
}

/** [main, gol, assist, total rating, id klub, clean sheet] */
export type LedgerRow = [number, number, number, number, string, number];
export interface SeasonLedger {
  season: string;
  rows: Record<string, LedgerRow>;
  /** dimulai di tengah musim (awal game): tidak dipakai untuk penghargaan */
  partial?: boolean;
}

export interface RecordEntry {
  name: string;
  playerId?: string;
  value: number;
  year: string;
}
export interface WorldRecords {
  seasonGoals: Record<string, RecordEntry>; // per liga: gol liga terbanyak dalam semusim
  youngest: Record<string, RecordEntry>; // per liga: pencetak gol termuda (nilai = umur dalam hari)
  clubGoals: Record<string, RecordEntry>; // per klub: gol liga terbanyak sepanjang masa
  natGoals: Record<string, RecordEntry>; // per negara
  natCaps: Record<string, RecordEntry>;
}
export interface Tallies {
  club: Record<string, number>; // "klub|pemain" -> gol liga
  natGoals: Record<string, number>;
  natCaps: Record<string, number>;
}

export type AwardKind = 'pots' | 'top' | 'assist' | 'gk' | 'young' | 'world' | 'worldYoung';
export interface AwardEntry {
  kind: AwardKind;
  scope: string; // id liga atau 'world'
  season: string;
  playerId: string;
  name: string;
  clubId?: string;
  value?: string;
}
export interface Candidate {
  playerId: string;
  name: string;
  clubId?: string;
  leagueId?: string;
  apps: number;
  goals: number;
  assists: number;
  avg: number;
  score: number;
}

/** Baris klasemen kualifikasi timnas */
export interface IntlRow {
  p: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
}

/** Laga timnas (kualifikasi atau turnamen) */
export interface IntlFixture {
  date: string;
  stage: string; // 'A'..'H' = grup, 'R16' | 'QF' | 'SF' | 'F'
  home: string; // id negara
  away: string;
  score?: [number, number];
  pens?: [number, number];
  /** v20 imbang setelah 90 menit: skor termasuk perpanjangan waktu */
  aet?: boolean;
}

export type TournamentKind = 'world' | 'euro' | 'asia';
export interface Tournament {
  id: string; // mis. 'world-2030'
  kind: TournamentKind;
  name: string; // mis. 'Piala Dunia 2030'
  year: number;
  teams: string[];
  groups: string[][];
  fixtures: IntlFixture[];
  champion?: string;
  runnerUp?: string;
}

export interface IntlState {
  /** tahun turnamen yang sedang diperebutkan lewat kualifikasi */
  cycle: number;
  table: Record<string, IntlRow>;
  tournament?: Tournament; // turnamen berjalan / terakhir
  history: { id: string; name: string; champion: string; runnerUp: string }[];
}

/** Satu musim liga: jadwal kandang-tandang dan hasilnya */
export interface LeagueSeason {
  leagueId: string;
  year: number; // tahun mulai
  label: string; // "2026/27" atau "2027"
  startDate: string; // tanggal pekan 1
  clubs: string[]; // id klub; jadwal memakai indeks array ini
  rounds: [number, number][][]; // per pekan: [kandang, tandang]
  results: ([number, number] | null)[][];
}

/** Satu laga piala: skor [kandang, tandang], adu penalti kalau imbang */
export interface CupTie {
  home: string;
  away: string;
  score?: [number, number];
  pens?: [number, number];
  /** v20 skor termasuk perpanjangan waktu */
  aet?: boolean;
}
export interface CupRound {
  name: string;
  date: string;
  ties: CupTie[];
  /** klub yang langsung lolos ke babak berikutnya (hanya babak pertama) */
  byes?: string[];
}
/** Piala domestik satu negara satu musim (sistem gugur, semua klub divisi 1) */
export interface Cup {
  id: string;
  leagueId: string;
  name: string;
  season: string;
  rounds: CupRound[];
  winner?: string;
  runnerUp?: string;
}
/** Satu grup kompetisi benua: 4 klub, 6 matchday (kandang-tandang) */
export interface ContGroup {
  name: string;
  clubs: string[];
  /** per matchday: laga [kandang, tandang] dengan skor */
  fixtures: CupTie[][];
}
/** Laga gugur: dua leg (leg 1 di kandang `home`), final satu laga. Skor tiap leg [home, away]. */
export interface ContTie {
  home: string;
  away: string;
  legs: ([number, number] | null)[];
  pens?: [number, number];
  /** v20 leg terakhir dilanjutkan perpanjangan waktu */
  aet?: boolean;
}
export interface ContRound {
  name: string;
  dates: string[];
  ties: ContTie[];
}
/** Satu edisi kompetisi antarklub benua */
export interface ContComp {
  id: string;
  comp: string;
  name: string;
  season: string;
  year: number;
  groupDates: string[];
  groups: ContGroup[];
  ko: ContRound[];
  winner?: string;
  runnerUp?: string;
}
export interface CupHonour {
  leagueId: string;
  name: string;
  season: string;
  winnerId: string;
  runnerUpId: string;
}

export interface Honour {
  leagueId: string;
  season: string;
  championId: string;
  runnerUpId: string;
}

export type Competition = 'Liga' | 'Piala' | 'Kontinental' | 'U19' | 'Amatir' | 'Timnas' | 'Timnas U20' | 'Uji coba';
export type MatchStatus = 'Inti' | 'Cadangan' | 'Tidak masuk skuad' | 'Cedera' | 'Skorsing';

/** Satu pertandingan pemain kita */
export interface MatchRecord {
  date: string;
  comp: Competition;
  season: string;
  team: string;
  opponent: string;
  opponentId?: string;
  home: boolean;
  score: [number, number]; // [tim kita, lawan]
  status: MatchStatus;
  minutes: number;
  rating?: number;
  goals: number;
  assists: number;
  cleanSheet?: boolean;
  motm?: boolean;
  /** dari match engine: [menit, 0 = tim kita / 1 = lawan, nama pencetak] */
  scorers?: [number, 0 | 1, string][];
  /** v0.70 main bersama sahabat (relasi 40+) di starting XI: gol hasil kombinasi kalian */
  duo?: { id: string; name: string; links: number };
  shots?: [number, number];
  possession?: [number, number];
  /** laga timnas: babak/kompetisi, mis. "Kualifikasi Piala Asia 2028" atau "Piala Dunia 2030 · Grup B" */
  stage?: string;
  pens?: [number, number];
  /** v20 laga gugur yang dilanjutkan perpanjangan waktu (skor termasuk perpanjangan waktu) */
  aet?: boolean;
  /** kartu: kuning, merah langsung, atau merah karena dua kuning */
  card?: 'Y' | 'R' | 'YR';
  /** cedera di laga ini */
  injured?: boolean;
  /** intensitas taktik tim kita di laga ini (0..1) */
  intensity?: number;
  /** v0.55 stadion, jumlah penonton, dan nama derby kalau laga rivalitas */
  venue?: string;
  crowd?: number;
  derby?: string;
}

/** Statistik pemain kita per musim, tim, dan kompetisi */
export interface SeasonStat {
  season: string;
  team: string;
  clubId?: string;
  comp: Competition;
  apps: number;
  starts: number;
  minutes: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  ratingSum: number;
  motm: number;
  /** kartu kuning (tidak termasuk kuning kedua yang jadi merah) dan kartu merah */
  yellow?: number;
  red?: number;
}

/** Karier pemain kita (data yang nanti disimpan di save) */
export interface Career {
  /** Laga terakhir yang dimainkan match engine, untuk ditonton (ulang) */
  /** input match engine laga terakhir (v = versi engine; replay hanya bila versinya sama) */
  lastSim?: { date: string; input: EngineInput; v?: number };
  saveId: string; // id slot save di browser
  characterSeed: string;
  rerolls: number;
  playerId: string;
  origin: Origin;
  family: { wealth: FamilyWealth; support: number };
  money: number; // EUR
  stress: number; // 0-100
  teamLabel: string; // tim tempat main sekarang (bisa tim amatir)
  scoutPA: [number, number];
  currentDate: string;
  week: number; // jumlah minggu yang sudah dijalani
  fitness: number; // kebugaran 0-100
  /** v0.61 ketajaman laga 0-100 (save lama: 60) */
  sharpness?: number;
  /** v0.61 perubahan atribut dari latihan bulan ini (untuk laporan pelatih) */
  monthAttrs?: Record<string, number>;
  /** bulan yang sedang berjalan untuk laporan pelatih, YYYY-MM */
  reportMonth?: string;
  coachReports?: CoachReport[];
  /** v0.63 gaya jawaban wawancara setelah laga */
  mediaStyle?: { humble: number; bold: number; quiet: number; heart: number };
  /** v0.64 nomor punggung per klub (terbaru di depan; [0] = klub sekarang bila clubId sama) */
  shirts?: ShirtSpell[];
  /** v0.64 momen penting karier untuk linimasa (terbaru di depan) */
  moments?: Moment[];
  /** v0.66 pra-musim klubmu: kamp, tur, jadwal laga uji coba */
  preseason?: PreseasonState;
  /** v0.67 status tertinggi yang sudah dicapai per klub (0 pendatang baru .. 4 legenda klub) */
  standing?: Record<string, number>;
  /** v0.67 laga testimonial yang dijadwalkan / sudah dimainkan */
  testimonial?: { clubId: string; date: string; opp: string; played: boolean; revenue?: number };
  /** klub yang sudah menggelar testimonial untukmu */
  testimonials?: string[];
  injury: Injury | null;
  /** riwayat cedera (terbaru di depan) */
  injuries?: InjuryRecord[];
  /** media sosial & sponsor (dibuat saat pertama dibutuhkan) */
  social?: Social;
  /** generasi keluarga: 1 = pemain pertama; pendahulu dari yang tertua */
  dynasty?: { generation: number; ancestors: DynastyMember[] };
  /** masa rawan setelah kembali dari cedera: sisa minggu, pengali risiko cedera, bagian tubuh */
  fragile?: { weeks: number; factor: number; part: InjuryPart; /** v0.69 cedera berat tanpa operasi: bisa gagal pulih */ cons?: boolean };
  /** v0.69 trauma setelah cedera panjang: ragu dalam duel, hilang setelah beberapa laga */
  fear?: { level: number; left: number; part: InjuryPart; since: string; psych?: boolean };
  /** v0.71 minggu terakhir bursa transfer: berapa tawaran, dan apakah kamu pindah */
  deadline?: { until: string; offers: number; moved: boolean };
  /** v0.71 mencium logo klub saat presentasi */
  badgeKiss?: { clubId: string; date: string };
  /** v0.72 fans & suporter: lagu dari tribun, spanduk, klub penggemar, penjualan jersey */
  fanbase?: FanBase;
  /** v0.70 duet dengan sahabat dan kejadian persahabatan yang sudah terjadi */
  friends?: { duos: Record<string, { name: string; apps: number; links: number }>; seen: string[] };
  /** sisa laga skorsing: klub (liga/U19/amatir) dan timnas */
  ban?: { club: number; nat: number };
  plan: WeekPlan;
  progress: Record<string, number>; // akumulasi latihan per atribut (naik 1 saat >= 1)
  inbox: Message[];
  lastReport: WeekReport | null;
  cooldowns: Record<string, number>; // eventId -> minggu terakhir muncul
  matches: MatchRecord[]; // pertandingan terakhir (terbaru di depan)
  stats: SeasonStat[]; // statistik semua musim
  agent: Agent | null;
  offers: Offer[]; // tawaran klub yang masih berlaku
  loan: Loan | null; // sedang dipinjamkan
  history: ClubSpell[]; // riwayat klub
  listed: boolean; // minta dijual
  wantsLoan: boolean; // minta dipinjamkan
  joined: string; // tanggal bergabung dengan klub sekarang
  renewalNoted?: string; // tanggal habis kontrak yang sudah diberi tahu "tidak diperpanjang"
  signed?: string; // tanggal terakhir tanda tangan kontrak (pindah, bebas transfer, perpanjangan)
  rel: Relations;
  life: Life;
  /** karier timnas (dibuat saat pertama dibutuhkan) */
  intl?: NationalCareer;
  /** penghargaan individu yang kamu menangkan */
  awards?: { id: string; name: string; season: string; detail?: string }[];
  /** trofi tim (juara liga, turnamen timnas) */
  trophies?: { id: string; name: string; season: string; team: string }[];
  /** lencana (special abilities) yang sudah terbuka */
  badges?: string[];
  /** jenis gol dari match engine: dari luar kotak, bola mati, sundulan */
  feats?: { long: number; set: number; head: number };
  /** CA tertinggi sepanjang karier */
  peakCA?: number;
  /** pemahaman taktik pelatih 0..1 per "klub:pelatih" atau "nat:negara" (lihat understanding.ts) */
  tacticFam?: Record<string, number>;
  /** karier sudah selesai */
  retired?: Retirement;
  /** riwayat bonus (+) dan denda (-) terbaru, bersih setelah pajak/agent */
  bonusLog?: BonusEntry[];
  /** editor in-game pernah dipakai di karier ini */
  edited?: boolean;
  /** nilai latihan mingguan (terbaru di depan, maks. 26 minggu) */
  trainingLog?: TrainingLogEntry[];
  /** perubahan atribut terakhir (naik/turun) untuk panah di latihan individu: atribut -> {d, date} */
  attrTrend?: Record<string, { d: number; date: string }>;
  /** berita media tentangmu, klubmu, dan liga (terbaru di depan, lihat sim/news.ts) */
  news?: NewsItem[];
  /** tanggal berita terakhir yang sudah dibuka di halaman Berita */
  newsSeen?: string;
  /** v0.55 laga besar terakhir yang sudah diberi preview (`tanggal:idLawan`) */
  bigSeen?: string;
  /** v0.55 sikap di konferensi pers pra-laga, ditagih setelah laganya */
  promise?: { date: string; oppId: string; stance: 'tenang' | 'janji' | 'panas'; label: string };
  /** v0.55 prediksi posisi akhir klubmu per `liga:musim` (dari berita awal musim) */
  seasonPred?: Record<string, number>;
  /** v0.56 target musim dari manajer (musim berjalan atau yang terakhir dinilai) */
  targets?: SeasonTargets;
  /** v0.56 hasil target musim sebelumnya (terbaru di depan) */
  targetHistory?: { season: string; clubId: string; met: number; total: number; grade: string }[];
  /** v0.57 kapten & wakil kapten klubmu (dipilih manajer tiap musim / saat manajer baru) */
  captaincy?: { clubId: string; season: string; managerId: string; captainId: string; viceId?: string; since: string };
  /** v0.57 janji manajer dari obrolan empat mata, ditagih pada `until` */
  mgrPromise?: { kind: 'starts' | 'apps'; date: string; until: string; clubId: string; label: string };
  /** v0.57 obrolan terakhir dengan manajer (terbaru di depan) */
  talkLog?: { date: string; topic: string; text: string; tone: 1 | 0 | -1 }[];
  /** v0.58 musim liga terakhir yang sudah diberi rumor transfer */
  rumorSeason?: string;
  /** v0.58 rival seumur hidup: pemain seangkatan yang terus dibandingkan denganmu */
  nemesis?: Nemesis;
  /** v0.59 kondisi mental: kepercayaan diri dan cerita kepribadian */
  mind?: Mind;
}

export interface Mind {
  /** kepercayaan diri 0-100 (50 = netral) */
  confidence: number;
  /** minggu berturut-turut dengan stres >= 75 */
  stressWeeks: number;
  /** cerita bersambung yang sedang berjalan */
  arc?: MindArc;
  /** cerita baru paling cepat mulai tanggal ini */
  arcCooldown?: string;
  /** cerita yang sudah selesai (`id` atau `id:klub`), tidak diulang */
  arcsDone?: string[];
  /** perubahan kepribadian dari cerita (terbaru di depan) */
  growth?: { date: string; attr: string; d: number; why: string }[];
}
export interface MindArc {
  id: string;
  /** tahap berikutnya (0 = selesai) */
  step: number;
  /** tanggal tahap berikutnya muncul */
  due: string;
  since: string;
  data?: { clubId?: string; playerId?: string; ca?: number };
}

export interface Nemesis {
  playerId: string;
  name: string;
  since: string;
  /** klub si rival saat terakhir dicek */
  clubId?: string;
  /** duel antarklub: [menang, imbang, kalah] dari sisimu */
  h2h: [number, number, number];
  /** gol di duel: [kamu, dia] */
  goals: [number, number];
  /** musim yang dimenangkan di perbandingan akhir musim: [kamu, dia] */
  seasons: [number, number];
  /** musim terakhir yang sudah dibandingkan */
  lastSeason?: string;
  /** perbandingan musim terakhir */
  last?: { season: string; me: NemesisLine; him: NemesisLine; winner: 0 | 1 };
  /** si rival pensiun / hilang dari dunia */
  ended?: string;
}
export interface NemesisLine {
  apps: number;
  goals: number;
  assists: number;
  rating: number;
  team: string;
}

export type TargetKind = 'apps' | 'goals' | 'assists' | 'cs' | 'rating' | 'finish' | 'discipline';
export interface SeasonTarget {
  kind: TargetKind;
  /** angka target (posisi akhir untuk 'finish', batas kartu merah untuk 'discipline') */
  value: number;
  label: string;
}
export interface SeasonTargets {
  season: string;
  leagueId: string;
  clubId: string;
  /** tanggal target diberikan */
  set: string;
  /** status skuad saat target diberikan */
  role: SquadRole;
  items: SeasonTarget[];
  /** evaluasi paruh musim sudah diberikan */
  mid?: boolean;
  /** hasil penilaian akhir musim */
  final?: { met: number; total: number; grade: string; finish: number };
}

export type NewsKind = 'match' | 'league' | 'transfer' | 'injury' | 'milestone' | 'gossip' | 'intl' | 'award' | 'world';
/** Komentar netizen di bawah berita */
export interface FanComment {
  user: string;
  text: string;
  likes: number;
  /** 1 positif, 0 netral, -1 negatif */
  mood: 1 | 0 | -1;
}
export interface NewsItem {
  id: string;
  date: string;
  kind: NewsKind;
  /** nama media fiktif */
  source: string;
  title: string;
  body: string;
  /** berita tentang pemain kita */
  me?: boolean;
  tone?: 1 | 0 | -1;
  fans?: FanComment[];
}

/** v0.61 laporan bulanan pelatih */
export interface CoachReport {
  /** bulan yang dilaporkan, YYYY-MM */
  month: string;
  date: string;
  coach: string;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  /** rata-rata nilai latihan */
  train: number | null;
  /** CA awal & akhir bulan */
  ca: [number, number];
  /** perubahan atribut terbesar */
  attrs: [string, number][];
  apps: number;
  minutes: number;
  rating: number | null;
  sharp: number;
  fitness: number;
  load: number;
  strengths: string[];
  weaknesses: string[];
  /** perkiraan potensi (skala CA) */
  potential: [number, number];
  advice: string[];
}

export interface TrainingLogEntry {
  date: string;
  /** nilai latihan 1-10 */
  rating: number;
  /** CA setelah minggu ini */
  ca: number;
}

export interface BonusEntry {
  date: string;
  label: string;
  amount: number;
}

export type RetireReason = 'pilihan' | 'cedera' | 'usia';
export interface LegacyPart {
  label: string;
  detail: string;
  points: number;
}
export interface Legacy {
  total: number;
  tier: string;
  hallOfFame: boolean;
  parts: LegacyPart[];
}
/** Ringkasan satu karier yang sudah selesai (untuk Hall of Fame lintas save) */
export interface HofEntry {
  id: string;
  saveId: string;
  name: string;
  countryId: string;
  position: string;
  born: string;
  retiredOn: string;
  age: number;
  reason: RetireReason;
  years: string;
  clubs: string[];
  apps: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  avg: number;
  caps: number;
  natGoals: number;
  trophies: number;
  awards: number;
  peakCA: number;
  legacy: number;
  tier: string;
  hallOfFame: boolean;
}
export interface Retirement {
  date: string;
  age: number;
  reason: RetireReason;
  legacy: Legacy;
  entry: HofEntry;
}

export type NatTeam = 'senior' | 'u20';
export interface NationalCareer {
  caps: number;
  goals: number;
  u20Caps: number;
  u20Goals: number;
  debut?: string;
  /** skuad terakhir yang memanggilmu dan untuk acara apa (id jeda internasional / turnamen) */
  called: NatTeam | null;
  calledFor?: string;
  tournaments: { id: string; name: string; stage: string; apps: number; goals: number }[];
  /** v0.65 pelatih timnas negaramu dan kepercayaannya padamu (-50..50) */
  coach?: { name: string; nat: string; since: string; trust: number; country: string };
  /** v0.65 ban kapten timnas */
  captain?: 'captain' | 'vice';
  /** nama kapten timnas bila bukan kamu */
  captainName?: string;
  /** kunci pemilihan kapten terakhir (`pelatihSejak:siklus`) */
  captainKey?: string;
  /** turnamen terakhir yang sudah diproses (pelatih dipecat, tawaran pensiun) */
  seenT?: string;
  /** tanggal pensiun dari timnas */
  retired?: string;
}

/** Kehidupan dan barang milik pemain (lihat sim/life.ts) */
export interface Life {
  house: 'ortu' | 'kos' | 'apartemen' | 'rumah' | 'mewah';
  houseSince: string;
  shockUntil?: string; // stres karena turun gaya hidup
  owned: string[];
  boots: string;
  car: string | null;
  wear: string[];
  subs: Partial<Record<'suplemen' | 'gizi' | 'fisio', CoachLevel>>;
  savings: number;
  /** perubahan atribut dari barang yang sedang dipakai: id barang -> atribut -> selisih */
  mods?: Record<string, Record<string, number>>;
  /** v0.68 rumah milik sendiri (bukan sewa); nilai = price x indeks properti / idx */
  home?: { id: 'apartemen' | 'rumah' | 'mewah' | 'kos' | 'ortu'; price: number; bought: string; idx: number };
  /** tanggal membelikan rumah untuk orang tua */
  parentsHome?: string;
  /** reksa dana saham: unit x indeks saham */
  invest?: { units: number; cost: number };
  /** bisnis sampingan */
  biz?: { kind: string; name: string; invested: number; value: number; since: string; earned?: number; closed?: string };
  /** indeks pasar (saham, properti) dan riwayat saham 52 minggu */
  market?: { stock: number; prop: number; hist?: number[] };
  /** anak-anak */
  children?: { name: string; born: string; sex: 'L' | 'P' }[];
  /** perkiraan tanggal lahir anak berikutnya */
  expecting?: string;
}

/** Relasi bernilai -100 sampai 100 */
export type MateTag = 'sahabat' | 'mentor' | 'rival';
export interface Mate {
  playerId: string;
  name: string;
  tag: MateTag;
  value: number;
  clubId?: string; // klub si rekan saat terakhir dicek
}
export interface Partner {
  name: string;
  since: string;
  value: number;
  stage: 'pacaran' | 'tunangan' | 'menikah';
  stageSince: string;
}
export interface Relations {
  clubId?: string; // klub yang dipakai untuk manajer dan rekan setim di bawah
  manager: { staffId: string; value: number; since: string } | null;
  fans: Record<string, number>; // per klub
  media: number;
  partner: Partner | null;
  mates: Mate[];
}

export type AgentTier = 'lokal' | 'regional' | 'super';
/** v0.60 gaya kerja agent */
export type AgentStyle = 'negosiator' | 'rakus' | 'setia' | 'agresif';
export interface Agent {
  tier: AgentTier;
  name: string;
  fee: number; // potongan dari gaji dan bonus, 0-1
  since: string;
  /** v0.60; save lama: diturunkan dari nama */
  style?: AgentStyle;
  /** kemampuan negosiasi 1-20 */
  skill?: number;
  /** hubunganmu dengan agent 0-100 (rendah: dia bisa mundur) */
  trust?: number;
}

/** v0.60 klausul tambahan di tawaran kontrak */
export interface OfferClauses {
  release?: number;
  raise?: number;
  loyalty?: number;
}

/** v0.60 jalannya negosiasi satu tawaran */
export interface Negotiation {
  /** ronde yang sudah dipakai (maks 3) */
  round: number;
  /** kesabaran klub 0-100; habis = klub mundur */
  patience: number;
  /** ruang tawar klub tersisa (dalam persen gaji awal) */
  flex: number;
  /** gaji awal sebelum negosiasi */
  base: number;
  log: { by: 'kamu' | 'klub' | 'agent'; text: string }[];
  /** klub bilang ini tawaran final */
  final?: boolean;
  /** permintaan yang sudah dikabulkan (tidak bisa diminta dua kali) */
  got?: string[];
}

export type OfferType = 'transfer' | 'bebas' | 'pinjaman' | 'perpanjangan';
export interface Offer {
  id: string;
  clubId: string;
  type: OfferType;
  date: string;
  expires: string; // tawaran berlaku sampai tanggal ini
  wage: number; // per minggu
  years: number; // durasi kontrak (0 = pinjaman sampai akhir musim)
  until?: string; // pinjaman: tanggal kembali
  role: SquadRole; // janji menit bermain
  signOn: number; // bonus tanda tangan
  bonus?: ContractBonus;
  fee: number; // biaya transfer yang dibayar klub (info)
  /** save lama: negosiasi satu kali sudah dipakai */
  negotiated?: boolean;
  /** v0.60 */
  nego?: Negotiation;
  clauses?: OfferClauses;
  /** klausul pelepasan klub lama yang dibayar klub ini */
  viaClause?: boolean;
  /** v0.71 tawaran panik di hari terakhir bursa transfer */
  late?: boolean;
}

export interface Loan {
  parentClubId: string;
  parentContract: Contract;
  until: string;
}

/** v0.66 pra-musim satu musim di satu klub */
export interface PreseasonState {
  season: string;
  clubId: string;
  /** tanggal laga liga pertama */
  first: string;
  camp: string;
  tour?: string;
  fixtures: { date: string; opp: string; oppId?: string; home: boolean; abroad?: boolean }[];
  done?: boolean;
}

/** v0.64 nomor punggung yang kamu pakai di satu klub */
export interface ShirtSpell {
  clubId: string;
  team: string;
  number: number;
  from: string;
}

export type MomentKind =
  | 'start'
  | 'academy'
  | 'club'
  | 'loan'
  | 'debut'
  | 'goal'
  | 'apps'
  | 'goals'
  | 'hattrick'
  | 'derby'
  | 'best'
  | 'trophy'
  | 'award'
  | 'cap'
  | 'intlGoal'
  | 'caps'
  | 'captain'
  | 'shirt'
  | 'injury'
  | 'comeback'
  | 'season'
  | 'tour'
  | 'legend'
  | 'family'
  | 'friend'
  | 'fans'
  | 'natCaptain'
  | 'intlRetire'
  | 'retire';

/** v0.64 satu momen di linimasa karier */
export interface Moment {
  key: string;
  date: string;
  kind: MomentKind;
  title: string;
  text?: string;
  team?: string;
  /** angka pendukung (mis. rating untuk "malam terbaik") */
  val?: number;
}

/** v0.72 basis fans pemain kita */
export interface FanBase {
  /** lagu dari tribun per klub (sour = liriknya diganti jadi ejekan setelah kamu pergi) */
  chants: Record<string, { text: string; since: string; sour?: boolean }>;
  /** klub penggemar resmi */
  club?: { name: string; founded: string; members: number; chapters: string[] };
  /** penjualan jersey musim ini di klub sekarang */
  shirts?: { season: string; clubId: string; sold: number; rank: number; of: number; league: number; leagueOf: number; top: [string, number][] };
  /** spanduk di tribun (terbaru di depan, maks 12) */
  banners: { date: string; text: string; mood: 1 | -1; clubId: string }[];
  /** minggu spanduk / protes terakhir */
  lastBanner?: number;
  lastProtest?: number;
  seen: string[];
}

export interface ClubSpell {
  clubId?: string;
  team: string;
  from: string;
  to?: string;
  kind: 'Amatir' | 'Akademi' | 'Senior' | 'Pinjaman';
}

export type TrainingFocus = 'seimbang' | 'teknik' | 'mental' | 'fisik' | 'peran' | 'taktik' | 'istirahat';
export type Intensity = 'ringan' | 'normal' | 'berat';
export type Activity = 'rumah' | 'keluarga' | 'nongkrong' | 'kencan' | 'pesta' | 'video' | 'kerja';
export type CoachKind = 'teknik' | 'fisik' | 'mental' | 'psikolog';
/** 0 tidak ada, 1 amatir, 2 profesional, 3 world class (save lama: true = profesional) */
export type CoachLevel = 0 | 1 | 2 | 3;

export interface WeekPlan {
  focus: TrainingFocus;
  intensity: Intensity;
  activity: Activity;
  coaches: Record<CoachKind, CoachLevel>;
  /** peran latihan individu (harus peran dari posisi utama / posisi yang sedang dilatih) */
  trainRole?: string | null;
  /** latihan individu: satu atribut fokus tambahan */
  extraFocus?: string | null;
  /** latihan individu: kembangkan kaki lemah */
  weakFoot?: boolean;
  /** posisi baru yang sedang dipelajari (keakraban naik tiap minggu latihan) */
  learnPos?: Position | null;
  /** jenis postingan media sosial minggu ini */
  post?: PostType;
}

export type PostType = 'tidak' | 'latihan' | 'pribadi' | 'fans' | 'provokatif';
export interface SocialPost {
  date: string;
  type: PostType;
  text: string;
  likes: number;
  viral?: boolean;
}
export interface SponsorDeal {
  brand: string;
  category: string;
  /** bayaran per minggu (EUR) */
  weekly: number;
  until: string;
  /** 0 lokal, 1 nasional, 2 global */
  tier: number;
}
/** Pendahulu di keluarga (generasi berikutnya) */
export interface DynastyMember {
  name: string;
  years: string;
  legacy: number;
  tier: string;
  position: string;
  relation: 'orang tua' | 'paman';
  peakFollowers?: number;
}
/** Media sosial dan sponsor pemain kita */
export interface Social {
  followers: number;
  peak: number;
  /** citra di mata publik 0-100 (sponsor menghindari citra buruk) */
  image: number;
  posts: SocialPost[];
  deals: SponsorDeal[];
  scandals: number;
}

export type InjuryPart =
  | 'paha'
  | 'pergelangan kaki'
  | 'punggung'
  | 'hamstring'
  | 'betis'
  | 'pangkal paha'
  | 'lutut'
  | 'kaki';
/** Rencana pemulihan: sesuai jadwal, dipaksakan lebih cepat, atau fisioterapi intensif */
export type InjuryPlan = 'aman' | 'cepat' | 'fisio';

export interface Injury {
  name: string;
  weeksLeft: number;
  /** perkiraan awal lama absen (minggu) */
  weeks?: number;
  part?: InjuryPart;
  severity?: 'ringan' | 'sedang' | 'berat';
  plan?: InjuryPlan;
  /** v0.69 penanganan cedera berat */
  surgery?: InjurySurgery;
  /** sudah minta pendapat dokter kedua */
  second?: boolean;
  /** kemunduran selama rehab */
  setbacks?: number;
  /** fase rehab terakhir yang diberitakan */
  phase?: number;
  /** kejadian rehab yang sudah muncul */
  seen?: string[];
}
export type InjurySurgery = 'klub' | 'spesialis' | 'konservatif';

/** Riwayat cedera pemain kita */
export interface InjuryRecord {
  name: string;
  part: InjuryPart;
  date: string;
  weeks: number;
  where: 'latihan' | 'pertandingan';
  severity: 'ringan' | 'sedang' | 'berat';
}

export interface MessageChoice {
  label: string;
  hint?: string; // perkiraan efek
}

export interface Message {
  id: string;
  date: string;
  from: string;
  title: string;
  body: string;
  eventId?: string;
  data?: Record<string, string | number>; // konteks event (mis. id klub)
  choices?: MessageChoice[];
  chosen?: number; // pilihan yang diambil
  result?: string; // teks hasil setelah memilih
}

export interface WeekReport {
  date: string;
  attrChanges: Record<string, number>;
  caBefore: number;
  caAfter: number;
  moneyDelta: number;
  stressDelta: number;
  fitness: number;
  notes: string[];
}
