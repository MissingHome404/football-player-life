// Hari pertandingan: rivalitas klub (derby), nama stadion, jumlah penonton, dan laga besar yang
// akan datang (untuk berita preview & konferensi pers pra-laga). Rivalitas diambil dari pasangan klub
// asli yang dirujuk klub fiktif (realRef, tidak pernah ditampilkan); yang tampil hanya nama fiktifnya.

import type { Club, Competition, Player, World } from '../types';
import { Rng, clamp } from '../rng';
import { addDays } from '../date';
import { countryName } from './national';
import { lastPlayedRound, roundDate, standings } from './season';
import { nextCupTie } from './cup';
import { nextContGame } from './continental';

/** [klub asli A, klub asli B, nama derby]. Nama derby fiktif/umum (kota atau wilayah). */
const PAIRS: [string, string, string][] = [
  // Inggris
  ['Liverpool', 'Everton', 'Derby Mersey'],
  ['Manchester United', 'Manchester City', 'Derby Manchester'],
  ['Manchester United', 'Liverpool', 'Laga Klasik Barat Laut'],
  ['Arsenal', 'Tottenham Hotspur', 'Derby London Utara'],
  ['Chelsea', 'Arsenal', 'Derby London'],
  ['Chelsea', 'Tottenham Hotspur', 'Derby London'],
  ['Newcastle United', 'Sunderland', 'Derby Timur Laut'],
  ['West Ham United', 'Tottenham Hotspur', 'Derby London'],
  ['Crystal Palace', 'Brighton', 'Derby Selatan'],
  ['Aston Villa', 'Wolverhampton', 'Derby Midlands'],
  ['Leeds United', 'Manchester United', 'Laga Klasik Pennines'],
  // Italia
  ['Inter', 'AC Milan', 'Derby Milano'],
  ['Roma', 'Lazio', 'Derby Roma'],
  ['Juventus', 'Torino', 'Derby Torino'],
  ['Juventus', 'Inter', 'Laga Klasik Italia'],
  ['Juventus', 'AC Milan', 'Laga Besar Italia'],
  ['Napoli', 'Roma', 'Derby Selatan'],
  ['Fiorentina', 'Juventus', 'Laga Panas Firenze'],
  // Spanyol
  ['Real Madrid', 'Barcelona', 'Laga Klasik Spanyol'],
  ['Real Madrid', 'Atlético Madrid', 'Derby Madrid'],
  ['Real Betis', 'Sevilla', 'Derby Sevilla'],
  ['Athletic Club', 'Real Sociedad', 'Derby Basque'],
  ['Barcelona', 'Espanyol', 'Derby Barcelona'],
  ['Valencia', 'Levante', 'Derby Valencia'],
  ['Valencia', 'Villarreal', 'Derby Valencia Raya'],
  // Jerman
  ['Borussia Dortmund', 'Bayern München', 'Laga Klasik Jerman'],
  ['Hamburger SV', 'St. Pauli', 'Derby Hamburg'],
  ['1. FC Köln', 'Borussia Mönchengladbach', 'Derby Rhein'],
  ['Bayer Leverkusen', '1. FC Köln', 'Derby Rhein'],
  ['Werder Bremen', 'Hamburger SV', 'Derby Utara'],
  // Prancis
  ['Paris Saint-Germain', 'Marseille', 'Laga Klasik Prancis'],
  ['Lille', 'Lens', 'Derby Utara'],
  ['Nice', 'Monaco', 'Derby Riviera'],
  ['Lyon', 'Marseille', 'Laga Besar Prancis'],
  ['Rennes', 'Nantes', 'Derby Barat'],
  // Portugal
  ['Benfica', 'Sporting CP', 'Derby Lisboa'],
  ['Benfica', 'FC Porto', 'Laga Klasik Portugal'],
  ['FC Porto', 'Sporting CP', 'Laga Besar Portugal'],
  ['Braga', 'Vitória SC', 'Derby Minho'],
  // Belanda
  ['Ajax', 'Feyenoord', 'Laga Klasik Belanda'],
  ['Ajax', 'PSV', 'Laga Besar Belanda'],
  ['Feyenoord', 'Sparta Rotterdam', 'Derby Rotterdam'],
  // Belgia
  ['Club Brugge', 'Anderlecht', 'Laga Klasik Belgia'],
  ['Club Brugge', 'Cercle Brugge', 'Derby Brugge'],
  ['Anderlecht', 'Union Saint-Gilloise', 'Derby Brussel'],
  ['Standard Liège', 'Anderlecht', 'Laga Panas Wallonia'],
  // Turki
  ['Galatasaray', 'Fenerbahçe', 'Derby Antarbenua'],
  ['Beşiktaş', 'Galatasaray', 'Derby Istanbul'],
  ['Beşiktaş', 'Fenerbahçe', 'Derby Istanbul'],
  ['Trabzonspor', 'Fenerbahçe', 'Laga Panas Laut Hitam'],
  // Ceko, Yunani, Polandia, Denmark, Norwegia, Siprus
  ['Slavia Praha', 'Sparta Praha', 'Derby Praha'],
  ['Olympiacos', 'Panathinaikos', 'Derby Abadi'],
  ['PAOK', 'Aris', 'Derby Thessaloniki'],
  ['AEK Athens', 'Olympiacos', 'Laga Panas Athena'],
  ['Legia Warszawa', 'Lech Poznań', 'Laga Klasik Polandia'],
  ['FC København', 'Brøndby', 'Derby Kopenhagen'],
  ['Rosenborg', 'Molde', 'Laga Klasik Norwegia'],
  ['Brann', 'Viking', 'Derby Pantai Barat'],
  ['APOEL', 'Omonia', 'Derby Nikosia'],
  // Asia
  ['Al-Hilal', 'Al-Nassr', 'Derby Riyadh'],
  ['Al-Ittihad', 'Al-Ahli', 'Derby Jeddah'],
  ['Al-Hilal', 'Al-Ittihad', 'Laga Klasik Saudi'],
  ['Gamba Osaka', 'Cerezo Osaka', 'Derby Osaka'],
  ['Urawa Reds', 'Kashima Antlers', 'Laga Klasik Jepang'],
  ['FC Tokyo', 'Tokyo Verdy', 'Derby Tokyo'],
  ['Ulsan HD', 'Pohang Steelers', 'Derby Pantai Timur'],
  ['Jeonbuk Hyundai Motors', 'Ulsan HD', 'Laga Klasik Korea'],
  ['Shabab Al Ahli', 'Al Wasl', 'Derby Dubai'],
  ['Al Ain', 'Al Wahda', 'Laga Panas Emirat'],
  ['Persepolis', 'Esteghlal', 'Derby Teheran'],
  ['Sepahan', 'Zob Ahan', 'Derby Isfahan'],
  ['Al Sadd', 'Al Rayyan', 'Laga Klasik Qatar'],
  ['Buriram United', 'Muangthong United', 'Laga Klasik Thailand'],
  ['Port FC', 'Bangkok United', 'Derby Bangkok'],
  ['Melbourne City', 'Melbourne Victory', 'Derby Melbourne'],
  ['Sydney FC', 'Western Sydney Wanderers', 'Derby Sydney'],
  ['Pakhtakor', 'Bunyodkor', 'Derby Tashkent'],
  ['Selangor FC', 'Kuala Lumpur City', 'Derby Lembah Klang'],
  // Indonesia
  ['Persib', 'Persija', 'Laga Klasik Indonesia'],
  ['Persebaya', 'Arema', 'Derby Jawa Timur'],
  ['PSIM Yogyakarta', 'Persis Solo', 'Derby Mataram'],
  ['Persija', 'Persebaya', 'Laga Besar Indonesia'],
  ['Persita', 'Dewa United', 'Derby Tangerang'],
  ['Persik', 'Arema', 'Derby Jawa Timur'],
  ['Persebaya', 'Persik', 'Derby Jawa Timur'],
  ['PSM Makassar', 'Borneo FC', 'Laga Panas Timur'],
];

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const PAIR_NAME = new Map(PAIRS.map(([a, b, n]) => [pairKey(a, b), n]));

export interface Rivalry {
  name: string;
  /** 1 = rivalitas klasik, 0.7 = derby sekota biasa */
  heat: number;
}

/** Rivalitas dua klub, atau null kalau laga biasa */
export function rivalry(a: Club, b: Club): Rivalry | null {
  if (a.id === b.id) return null;
  const named = PAIR_NAME.get(pairKey(a.realRef, b.realRef));
  if (named) return { name: named, heat: 1 };
  if (a.city && a.city === b.city && a.countryId === b.countryId) return { name: `Derby ${a.city}`, heat: 0.7 };
  return null;
}

/** Semua rival sebuah klub di dunia game (liga mana pun), yang klasik dulu */
export function rivalsOf(world: World, club: Club): { club: Club; rivalry: Rivalry }[] {
  return world.clubs
    .map((c) => ({ club: c, rivalry: rivalry(club, c) }))
    .filter((x): x is { club: Club; rivalry: Rivalry } => !!x.rivalry)
    .sort((x, y) => y.rivalry.heat - x.rivalry.heat || y.club.reputation - x.club.reputation);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Nama stadion fiktif sebuah klub (tetap sama selamanya) */
export function stadiumName(world: World, club: Club): string {
  const shared = world.clubs.some((c) => c.id !== club.id && c.city === club.city && c.countryId === club.countryId);
  const h = hash(club.id);
  if (shared) {
    const word = club.name.split(' ').filter((w) => w.length > 2 && w !== club.city).pop() ?? club.name;
    return [`Stadion ${club.name}`, `Arena ${word} ${club.city}`, `Stadion ${word}`][h % 3];
  }
  return [`Stadion ${club.city}`, `${club.city} Arena`, `Stadion Utama ${club.city}`, `Stadion Kota ${club.city}`][h % 4];
}

/** Stadion & penonton sebuah laga klub. `neutral` = final di stadion nasional. */
export function matchVenue(
  world: World,
  home: Club,
  away: Club,
  o: { date: string; comp: Competition; stakes?: number; neutral?: boolean },
): { venue: string; crowd: number; derby?: string } {
  const rng = new Rng(`crowd:${o.date}:${home.id}:${away.id}`);
  const r = rivalry(home, away);
  if (o.comp === 'U19') {
    return { venue: `Lapangan latihan ${home.name}`, crowd: Math.round(rng.float(150, 900) * (r ? 2 : 1)), ...(r ? { derby: r.name } : {}) };
  }
  const venue = o.neutral ? `Stadion Nasional ${countryName(home.countryId)}` : stadiumName(world, home);
  const cap = o.neutral ? Math.max(40000, home.stadiumCapacity) : home.stadiumCapacity;
  const stakes = o.stakes ?? 0.35;
  const fill = clamp(0.38 + home.reputation / 220 + away.reputation / 600 + (r ? 0.25 * r.heat : 0) + (stakes - 0.35) * 0.5 + rng.normal(0, 0.06), 0.15, 1);
  return { venue, crowd: Math.round(cap * fill), ...(r ? { derby: r.name } : {}) };
}

export interface BigMatch {
  date: string;
  oppId: string;
  home: boolean;
  comp: Competition;
  /** alasan laga ini besar, mis. "Derby Bandung" / "Final Piala Indonesia" / "Laga papan atas" */
  label: string;
  derby?: string;
}

/**
 * Laga besar klubmu dalam 7 hari ke depan (setelah `from`), kalau ada: derby, semifinal/final,
 * laga papan atas, perebutan gelar, atau laga hidup-mati di zona degradasi.
 */
export function bigMatchAhead(world: World, p: Player, from: string, extra?: { clubId: string; label: string }): BigMatch | null {
  if (!p.contract || p.isYouth) return null;
  const club = world.clubs.find((c) => c.id === p.contract!.clubId);
  if (!club) return null;
  const to = addDays(from, 7);
  const found: BigMatch[] = [];
  const opp = (id: string) => world.clubs.find((c) => c.id === id);
  // Liga
  const s = world.seasons[club.leagueId];
  const league = world.leagues.find((l) => l.id === club.leagueId);
  if (s && league) {
    const me = s.clubs.indexOf(club.id);
    for (let r = 0; r < s.rounds.length; r++) {
      const d = roundDate(s, r);
      if (d <= from || d > to || s.results[r].every((x) => x)) continue;
      const f = s.rounds[r].find(([h, a]) => h === me || a === me);
      if (!f) continue;
      const home = f[0] === me;
      const oppId = s.clubs[home ? f[1] : f[0]];
      const o = opp(oppId);
      if (!o) continue;
      const rv = rivalry(club, o);
      const played = lastPlayedRound(s) + 1;
      const table = standings(s);
      const pos = (id: string) => table.findIndex((x) => x.clubId === id) + 1;
      const pts = (id: string) => table.find((x) => x.clubId === id)?.pts ?? 0;
      const late = r >= s.rounds.length * 0.75;
      const zone = table.length - league.relegated;
      let label: string | null = rv ? rv.name : extra?.clubId === oppId ? extra.label : null;
      if (!label && played >= 6) {
        const a = pos(club.id);
        const b = pos(oppId);
        if (late && a <= 2 && b <= 2) label = 'Laga penentu gelar';
        else if (a <= 3 && b <= 3) label = 'Laga papan atas';
        else if (late && league.relegated && a > zone - 2 && b > zone - 2 && Math.abs(pts(club.id) - pts(oppId)) <= 4) label = 'Laga hidup-mati di zona degradasi';
      }
      if (label) found.push({ date: d, oppId, home, comp: 'Liga', label, ...(rv ? { derby: rv.name } : {}) });
    }
  }
  // Piala domestik: semifinal & final, atau derby
  const cup = nextCupTie(world, club.id);
  if (cup?.tie && cup.round.date > from && cup.round.date <= to && !cup.tie.score) {
    const oppId = cup.tie.home === club.id ? cup.tie.away : cup.tie.home;
    const o = opp(oppId);
    const rv = o ? rivalry(club, o) : null;
    const big = /semifinal|final/i.test(cup.round.name);
    const duel = extra?.clubId === oppId ? extra.label : null;
    if (o && (big || rv || duel))
      found.push({ date: cup.round.date, oppId, home: cup.tie.home === club.id, comp: 'Piala', label: big ? `${cup.round.name} ${cup.cup.name}` : (rv?.name ?? duel!), ...(rv ? { derby: rv.name } : {}) });
  }
  // Kompetisi benua: fase gugur
  const cont = nextContGame(world, club.id);
  if (cont && cont.date > from && cont.date <= to && !/matchday/.test(cont.stage)) {
    found.push({ date: cont.date, oppId: cont.opp, home: cont.home, comp: 'Kontinental', label: `${cont.stage} ${cont.comp.name}` });
  }
  found.sort((a, b) => a.date.localeCompare(b.date));
  return found[0] ?? null;
}

/** Janji di konferensi pers pra-laga, ditagih setelah laganya */
export type PressStance = 'tenang' | 'janji' | 'panas';
export const PRESS_STANCE_LABEL: Record<PressStance, string> = { tenang: 'Hormati lawan', janji: 'Janji menang', panas: 'Panas-panasi lawan' };

/** Label laga besar terakhir yang sudah dipromosikan, supaya preview tidak dobel */
export const bigKey = (b: BigMatch) => `${b.date}:${b.oppId}`;
