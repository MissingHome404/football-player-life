import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { applyCondition, conditionWeek, fatigueOf, matchLoad, potentialGuess, reportWeek, sharpOf } from '../sim/condition';
import { injuryFactor } from '../sim/injury';
import { engineAttrs } from '../sim/engine';
import { addDays } from '../date';
import type { Career, MatchRecord, Player, World } from '../types';

const w0 = generateWorld({ seed: 'COND', activeLeagues: ['ENG1'] });

function setup(): { world: World; career: Career; p: Player } {
  const roll = rollCharacter(w0, { countryId: 'ENG' }, 'C');
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career = newCareer(roll, 0, 'cond', '2026-10-05');
  const club = world.clubs.filter((c) => c.countryId === 'ENG')[5];
  const p: Player = structuredClone(roll.player);
  p.birthDate = '2004-03-01';
  p.isYouth = false;
  p.contract = { clubId: club.id, wagePerWeek: 2000, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  return { world, career, p };
}

const game = (date: string, minutes: number): MatchRecord =>
  ({ date, comp: 'Liga', team: 'X', opponent: 'Y', home: true, score: [1, 0], status: minutes ? 'Inti' : 'Cadangan', minutes, goals: 0, assists: 0 }) as unknown as MatchRecord;

describe('kondisi laga', () => {
  it('ketajaman naik dengan menit bermain dan turun kalau tidak main (lebih cepat saat cedera)', () => {
    const { world, career, p } = setup();
    const notes: string[] = [];
    career.sharpness = 50;
    const g = game(career.currentDate, 90);
    career.matches.unshift(g);
    conditionWeek({ world, career, player: p, games: [g], notes });
    expect(sharpOf(career)).toBeGreaterThan(60);

    const idle = structuredClone(career);
    idle.currentDate = addDays(idle.currentDate, 7);
    conditionWeek({ world, career: idle, player: p, games: [], notes });
    expect(sharpOf(idle)).toBeLessThan(sharpOf(career));

    const hurt = structuredClone(career);
    hurt.currentDate = addDays(hurt.currentDate, 7);
    hurt.injury = { name: 'Cedera', part: 'paha', weeksLeft: 3, severity: 'sedang' } as unknown as Career['injury'];
    conditionWeek({ world, career: hurt, player: p, games: [], notes });
    expect(sharpOf(hurt)).toBeLessThan(sharpOf(idle));
  });

  it('jadwal padat menumpuk kelelahan dan menaikkan risiko cedera', () => {
    const { career } = setup();
    const base = injuryFactor(career);
    for (let i = 0; i < 7; i++) career.matches.unshift(game(addDays(career.currentDate, -i * 3), 90));
    expect(matchLoad(career)).toBeGreaterThan(5);
    expect(fatigueOf(career)).toBeGreaterThan(0);
    expect(injuryFactor(career)).toBeGreaterThan(base);
    // laga lebih dari 3 minggu lalu tidak dihitung
    const old = setup().career;
    old.matches.unshift(game(addDays(old.currentDate, -30), 90));
    expect(matchLoad(old)).toBe(0);
  });

  it('ketajaman 75 netral; pemain karatan salah ambil keputusan dan sentuhan pertama buruk', () => {
    const { career, p } = setup();
    const a = engineAttrs(p);
    const n = { ...a };
    career.sharpness = 75;
    applyCondition(n, career);
    expect(n.dec).toBeCloseTo(a.dec);
    expect(n.ft).toBeCloseTo(a.ft);
    const r = { ...a };
    career.sharpness = 20;
    applyCondition(r, career);
    expect(r.dec).toBeLessThan(a.dec - 1);
    expect(r.ft).toBeLessThan(a.ft - 1);
  });
});

describe('laporan bulanan pelatih', () => {
  it('dibuat di minggu pertama bulan baru, sekali per bulan', () => {
    const { world, career, p } = setup();
    const notes: string[] = [];
    reportWeek({ world, career, player: p, notes });
    expect(career.reportMonth).toBe('2026-10');
    expect(career.coachReports ?? []).toHaveLength(0);
    career.trainingLog = [
      { date: '2026-10-26', rating: 7.4, ca: p.ca },
      { date: '2026-10-19', rating: 7.0, ca: p.ca - 1 },
      { date: '2026-09-28', rating: 6.8, ca: p.ca - 2 },
    ];
    career.monthAttrs = { Finishing: 1.2, Passing: 0.6 };
    career.matches.unshift(game('2026-10-20', 90));
    career.currentDate = '2026-11-02';
    reportWeek({ world, career, player: p, notes });
    expect(career.coachReports).toHaveLength(1);
    const r = career.coachReports![0];
    expect(r.month).toBe('2026-10');
    expect(r.train).toBeCloseTo(7.2);
    expect(r.ca).toEqual([p.ca - 2, p.ca]);
    expect(r.attrs[0]).toEqual(['Finishing', 1]);
    expect(r.apps).toBe(1);
    expect(r.advice.length).toBeGreaterThan(0);
    expect(career.monthAttrs).toEqual({});
    expect(career.inbox[0].title).toContain('Oktober 2026');
    // minggu berikutnya di bulan yang sama: tidak ada laporan baru
    career.currentDate = '2026-11-09';
    reportWeek({ world, career, player: p, notes });
    expect(career.coachReports).toHaveLength(1);
  });

  it('perkiraan potensi makin sempit dengan latihan yang lebih bagus', () => {
    const { career, p } = setup();
    const bad = potentialGuess(career, p, 1, 's');
    const good = potentialGuess({ ...career, plan: { ...career.plan, coaches: { teknik: 3, fisik: 0, mental: 0, psikolog: 0 } } }, p, 5, 's');
    expect(good[1] - good[0]).toBeLessThan(bad[1] - bad[0]);
    expect(bad[0]).toBeGreaterThanOrEqual(p.ca);
  });
});
