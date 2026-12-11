import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { PRE_DAYS, preseasonOf, preseasonWeek } from '../sim/preseason';
import { syncClub } from '../sim/relations';
import { addDays } from '../date';
import { Rng } from '../rng';
import type { Career, Player, World } from '../types';

const w0 = generateWorld({ seed: 'PRESEASON', activeLeagues: ['ENG1'] });

function setup(clubIdx: number): { world: World; career: Career; p: Player; first: string } {
  const roll = rollCharacter(w0, { countryId: 'ENG' }, 'P');
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const club = world.clubs.filter((c) => c.countryId === 'ENG' && c.leagueId === 'ENG1').sort((a, b) => b.reputation - a.reputation)[clubIdx];
  const first = world.seasons[club.leagueId].startDate;
  const career = newCareer(roll, 0, 'pre', addDays(first, -PRE_DAYS + 2));
  const p: Player = structuredClone(roll.player);
  p.isYouth = false;
  p.contract = { clubId: club.id, wagePerWeek: 5000, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  syncClub(world, career, p, new Rng('s'));
  return { world, career, p, first };
}

function runPreseason(world: World, career: Career, p: Player, first: string) {
  const games = [];
  for (let d = career.currentDate; d <= addDays(first, 7); d = addDays(d, 7)) {
    career.currentDate = d;
    games.push(...preseasonWeek({ world, career, player: p, to: addDays(d, 7), notes: [] }));
  }
  return games;
}

describe('pra-musim', () => {
  it('jendela pra-musim dihitung dari laga liga pertama', () => {
    const { world, p, first } = setup(10);
    expect(preseasonOf(world, p, addDays(first, -10))).not.toBeNull();
    expect(preseasonOf(world, p, addDays(first, -PRE_DAYS - 7))).toBeNull();
    expect(preseasonOf(world, p, first)).toBeNull();
  });

  it('kamp dengan pilihan fokus, laga uji coba tercatat dengan menit & rating, lalu pra-musim selesai', () => {
    const { world, career, p, first } = setup(10);
    const games = runPreseason(world, career, p, first);
    const camp = career.inbox.find((m) => m.eventId === 'pre_camp');
    expect(camp?.choices).toHaveLength(3);
    expect(games.length).toBeGreaterThanOrEqual(3);
    expect(games.every((g) => g.comp === 'Uji coba' && g.minutes > 0 && g.rating !== undefined)).toBe(true);
    expect(career.matches.filter((m) => m.comp === 'Uji coba').length).toBe(games.length);
    expect(career.preseason?.done).toBe(true);
    const fit = career.fitness;
    career.fitness = Math.min(fit, 80);
    const r = resolveChoice(world, career, camp!.id, 0);
    expect(r.career.fitness).toBeGreaterThan(career.fitness);
  });

  it('klub besar menjalani tur ke luar negeri dengan lawan klub asing', () => {
    const { world, career, p, first } = setup(0);
    const games = runPreseason(world, career, p, first);
    expect(career.preseason?.tour).toBeTruthy();
    expect(career.inbox.some((m) => m.eventId === 'pre_tour')).toBe(true);
    expect(games.some((g) => g.stage?.startsWith('Tur '))).toBe(true);
    expect(career.moments?.some((m) => m.kind === 'tour')).toBe(true);
  });
});
