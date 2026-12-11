import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { initRelations } from '../sim/relations';
import { applyMind, mindWeek } from '../sim/mind';
import { engineAttrs } from '../sim/engine';
import { addDays } from '../date';
import type { Career, MatchRecord, World } from '../types';

const w0 = generateWorld({ seed: 'MND', activeLeagues: ['IDN1'] });
const club = w0.clubs.find((c) => c.realRef === 'Persib')!;

function start(seed: string) {
  const roll = rollCharacter(w0, { countryId: 'IDN', position: 'MC' }, seed);
  const p = roll.player;
  p.isYouth = false;
  p.contract = { clubId: club.id, wagePerWeek: 500, expires: '2029-06-30', role: 'Rotasi' };
  const world: World = { ...w0, players: [...w0.players, p] };
  const career: Career = newCareer(roll, 0, 'test', w0.startDate);
  career.teamLabel = club.name;
  career.history = [{ clubId: club.id, team: club.name, from: w0.startDate, kind: 'Senior' }];
  career.rel = initRelations(world, career, p);
  return { world, career, p };
}

const game = (date: string, rating: number, extra: Partial<MatchRecord> = {}): MatchRecord =>
  ({ date, comp: 'Liga', season: '2026/27', team: club.name, opponent: 'X', home: true, score: [1, 0], status: 'Inti', minutes: 90, goals: 0, assists: 0, rating, ...extra }) as MatchRecord;

describe('kondisi mental', () => {
  it('kepercayaan diri naik setelah performa bagus dan memengaruhi atribut di lapangan', () => {
    const { world, career, p } = start('MND-A');
    career.matches = [0, 1, 2, 3, 4].map((i) => game(addDays(career.currentDate, -7 * i - 1), 7.9));
    for (let i = 0; i < 6; i++) mindWeek({ world, career, player: p, notes: [] });
    expect(career.mind!.confidence).toBeGreaterThan(62);
    const hi = engineAttrs(p);
    applyMind(hi, career);
    const lo = engineAttrs(p);
    applyMind(lo, { ...career, mind: { confidence: 10, stressWeeks: 0 } });
    expect(hi.cmp).toBeGreaterThan(lo.cmp);
    expect(hi.fin).toBeGreaterThan(lo.fin);
  });

  it('stres tinggi berminggu-minggu memulai cerita burnout; pulih = Pressure naik', () => {
    let { world, career, p } = start('MND-B');
    p.personality.Pressure = 10;
    career.stress = 85;
    for (let i = 0; i < 3; i++) {
      career.week++;
      mindWeek({ world, career, player: p, notes: [] });
    }
    const msg = career.inbox.find((m) => m.eventId === 'arc_burnout_1')!;
    expect(msg).toBeDefined();
    expect(career.mind!.arc?.id).toBe('burnout');
    ({ world, career } = resolveChoice(world, career, msg.id, 0));
    expect(career.mind!.arc?.step).toBe(3);
    // 4 minggu kemudian, stres sudah turun
    p = world.players.find((x) => x.isUser)!;
    career.currentDate = addDays(career.currentDate, 28);
    career.week += 4;
    career.stress = 40;
    mindWeek({ world, career, player: p, notes: [] });
    const end = career.inbox.find((m) => m.eventId === 'arc_burnout_3')!;
    expect(end).toBeDefined();
    ({ world, career } = resolveChoice(world, career, end.id, 0));
    p = world.players.find((x) => x.isUser)!;
    expect(p.personality.Pressure).toBe(11);
    expect(career.mind!.growth?.[0]).toMatchObject({ attr: 'Pressure', d: 1 });
    const notes: string[] = [];
    career.week++;
    mindWeek({ world, career, player: p, notes });
    expect(career.mind!.arc).toBeUndefined();
    expect(notes.some((x) => x.includes('selesai'))).toBe(true);
  });

  it('kartu merah + temperamen rendah memulai cerita emosi', () => {
    const { world, career, p } = start('MND-C');
    p.personality.Temperament = 6;
    career.matches = [game(addDays(career.currentDate, -2), 5.5, { card: 'R' })];
    let started = false;
    for (let i = 0; i < 6 && !started; i++) {
      career.week = i;
      mindWeek({ world, career, player: p, notes: [] });
      started = career.mind?.arc?.id === 'emosi';
    }
    expect(started).toBe(true);
    expect(career.inbox.some((m) => m.eventId === 'arc_emosi_1')).toBe(true);
  });
});
