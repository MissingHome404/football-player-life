import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { initRelations } from '../sim/relations';
import { SURGERY_INFO, injure, recoverWeek } from '../sim/injury';
import { applyFear, hasRehab, rehabPhase, rehabWeek } from '../sim/rehab';
import { engineAttrs } from '../sim/engine';
import { addDays } from '../date';
import { Rng } from '../rng';
import type { Career, MatchRecord, Player, World } from '../types';

const w = generateWorld({ seed: 'REHAB', activeLeagues: ['ENG1'] });
const club = w.clubs.find((c) => c.leagueId === 'ENG1')!;

function start(seed: string) {
  const roll = rollCharacter(w, { countryId: 'ENG', position: 'ST' }, seed);
  const p: Player = { ...roll.player, isYouth: false, contract: { clubId: club.id, wagePerWeek: 20000, expires: '2030-06-30', role: 'Inti' } };
  const world: World = { ...w, players: [...w.players, p] };
  const career: Career = newCareer({ ...roll, player: p }, 0, 'rehab', w.startDate);
  career.rel = initRelations(world, career, p);
  return { world, career, player: p };
}

function injureUntil(career: Career, player: Player, test: (c: Career) => boolean, seed: string) {
  for (let i = 0; i < 800; i++) {
    const c = structuredClone(career);
    const p = structuredClone(player);
    injure(c, new Rng(`${seed}${i}`), 'pertandingan', [], p);
    if (test(c)) return { career: c, player: p };
  }
  throw new Error('tidak ketemu');
}

const withPlayer = (world: World, p: Player): World => ({ ...world, players: world.players.map((q) => (q.isUser ? p : q)) });

describe('cedera berat: operasi', () => {
  it('pilih operasi dulu, lalu rencana rehab; spesialis lebih cepat tapi bayar', () => {
    const s = start('R1');
    const base = injureUntil(s.career, s.player, (c) => c.injury?.severity === 'berat', 'b');
    const msg = base.career.inbox[0];
    expect(msg.eventId).toBe('injury_surgery');
    expect(msg.choices).toHaveLength(3);
    const weeks = base.career.injury!.weeks!;
    const cost = Number(msg.data!.cost);
    const c0 = structuredClone(base.career);
    c0.money = cost + 50;
    const r = resolveChoice(withPlayer(s.world, base.player), c0, msg.id, 1).career;
    expect(r.injury!.surgery).toBe('spesialis');
    expect(r.money).toBeCloseTo(50, 2);
    expect(r.injury!.weeksLeft).toBe(Math.max(2, Math.round(weeks * SURGERY_INFO.spesialis.speed)));
    // rencana rehab muncul setelahnya, tanpa pilihan dokter kedua
    const plan = r.inbox[0];
    expect(plan.eventId).toBe('injury_plan');
    expect(plan.choices).toHaveLength(3);
    // uang kurang: jatuh ke dokter klub
    const c1 = structuredClone(base.career);
    c1.money = 0;
    const r1 = resolveChoice(withPlayer(s.world, base.player), c1, msg.id, 1).career;
    expect(r1.injury!.surgery).toBe('klub');
    expect(r1.injury!.weeksLeft).toBe(weeks);
  });

  it('tanpa operasi lebih singkat, tapi bisa gagal pulih dan akhirnya dioperasi', () => {
    const s = start('R2');
    const base = injureUntil(s.career, s.player, (c) => c.injury?.severity === 'berat' && c.injury.part === 'lutut', 'k');
    const msg = base.career.inbox[0];
    const r = resolveChoice(withPlayer(s.world, base.player), structuredClone(base.career), msg.id, 2).career;
    expect(r.injury!.surgery).toBe('konservatif');
    expect(r.injury!.weeksLeft).toBeLessThan(base.career.injury!.weeks!);
    let failed = 0;
    for (let k = 0; k < 40; k++) {
      const c = structuredClone(r);
      const p = structuredClone(base.player);
      c.injury!.weeksLeft = 1;
      c.injury!.plan = 'aman';
      const rng = new Rng(`cons${k}`);
      recoverWeek(c, p, rng, []);
      expect(c.fragile?.cons).toBe(true);
      expect(c.fear?.level).toBe(3);
      for (let i = 0; i < 4 && c.fragile; i++) recoverWeek(c, p, rng, []);
      if (c.injury?.name.includes('gagal pulih')) {
        failed++;
        expect(c.injury.surgery).toBe('klub');
        expect(c.fear).toBeUndefined();
      }
    }
    expect(failed).toBeGreaterThan(2);
    expect(failed).toBeLessThan(25);
  });
});

describe('dokter kedua, fase rehab, rasa takut', () => {
  it('pendapat dokter kedua mengubah perkiraan lalu memberi pilihan rencana lagi', () => {
    const s = start('R3');
    const base = injureUntil(s.career, s.player, (c) => c.injury?.severity === 'sedang' && c.injury.weeks! >= 4, 's');
    const msg = base.career.inbox[0];
    expect(msg.choices).toHaveLength(4);
    const outcomes = new Set<string>();
    for (let k = 0; k < 30; k++) {
      const c = structuredClone(base.career);
      c.money = 100_000;
      c.characterSeed = `seed${k}`;
      const r = resolveChoice(withPlayer(s.world, base.player), c, msg.id, 3).career;
      expect(r.injury!.second).toBe(true);
      expect(r.money).toBeLessThan(100_000);
      expect(r.inbox[0].eventId).toBe('injury_plan');
      expect(r.inbox[0].choices).toHaveLength(3);
      const d = r.injury!.weeksLeft - base.career.injury!.weeksLeft;
      outcomes.add(d < 0 ? 'lebih ringan' : d > 0 ? 'lebih parah' : 'sama');
    }
    expect(outcomes.size).toBeGreaterThanOrEqual(2);
  });

  it('rehab punya fase; rasa takut menurunkan keberanian dan hilang setelah beberapa laga', () => {
    const s = start('R4');
    const c = s.career;
    c.injury = { name: 'Cedera lutut ringan', weeksLeft: 10, weeks: 10, part: 'lutut', severity: 'sedang', plan: 'aman' };
    expect(hasRehab(c.injury)).toBe(true);
    expect(rehabPhase(c.injury).idx).toBe(0);
    const phases = new Set<number>();
    const notes: string[] = [];
    for (let i = 0; i < 30 && c.injury; i++) {
      const prev = structuredClone(c);
      c.week++;
      c.currentDate = addDays(c.currentDate, 7);
      recoverWeek(c, s.player, new Rng(`r${i}`), notes);
      rehabWeek({ career: c, prev, player: s.player, notes });
      if (c.injury) phases.add(rehabPhase(c.injury).idx);
    }
    expect(c.injury).toBeNull();
    expect(phases.size).toBeGreaterThanOrEqual(3);
    expect(notes.some((n) => n.includes('fase baru'))).toBe(true);
    // comeback: rasa takut level 2 (cedera 8+ minggu)
    expect(c.fear?.level).toBe(2);
    expect(c.inbox.some((m) => m.eventId === 'comeback_fear')).toBe(true);
    const a = engineAttrs(s.player);
    const bra = a.bra;
    applyFear(a, c);
    expect(a.bra).toBeLessThan(bra);
    // tiap laga mengurangi rasa takut
    const rec = (date: string): MatchRecord => ({ date, comp: 'Liga', season: '2026/27', team: club.name, opponent: 'X', home: true, score: [1, 0], status: 'Inti', minutes: 90, goals: 0, assists: 0 });
    for (let i = 0; i < 6 && c.fear; i++) {
      const prev = structuredClone(c);
      c.week++;
      c.currentDate = addDays(c.currentDate, 7);
      c.matches.unshift(rec(addDays(c.currentDate, -2)));
      rehabWeek({ career: c, prev, player: s.player, notes });
    }
    expect(c.fear).toBeUndefined();
    expect(notes.some((n) => n.includes('bermain lepas'))).toBe(true);
  });
});
