import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { legendWeek, standingOf } from '../sim/legend';
import { syncClub } from '../sim/relations';
import { addDays } from '../date';
import { Rng } from '../rng';
import type { Career, Club, Player, World } from '../types';

const w0 = generateWorld({ seed: 'LEGEND', activeLeagues: ['ENG1'] });

function setup(): { world: World; career: Career; p: Player; club: Club } {
  const roll = rollCharacter(w0, { countryId: 'ENG' }, 'L');
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const club = world.clubs.filter((c) => c.countryId === 'ENG')[5];
  const career = newCareer(roll, 0, 'legend', '2034-03-02');
  const p: Player = structuredClone(roll.player);
  p.isYouth = false;
  p.mainPosition = 'ST';
  p.birthDate = '2001-01-01';
  p.contract = { clubId: club.id, wagePerWeek: 20000, expires: '2036-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  syncClub(world, career, p, new Rng('s'));
  career.history.push({ clubId: club.id, team: club.name, from: '2025-07-01', kind: 'Senior' });
  return { world, career, p, club };
}

function seasons(career: Career, club: Club, n: number, apps = 34, goals = 12) {
  for (let i = 0; i < n; i++) {
    const season = `${2025 + i}/${String(26 + i).padStart(2, '0')}`;
    career.stats.push({ season, team: club.name, clubId: club.id, comp: 'Liga', apps, starts: apps, minutes: apps * 85, goals, assists: 5, cleanSheets: 0, ratingSum: apps * 7, motm: 2 });
  }
}

describe('status di klub & legenda', () => {
  it('status naik dari pendatang baru sampai legenda klub', () => {
    const { career, p, club } = setup();
    expect(standingOf(career, p, club).level).toBe(0);
    seasons(career, club, 1);
    expect(standingOf(career, p, club).level).toBe(1);
    seasons(career, club, 2);
    expect(standingOf(career, p, club).level).toBe(2);
    seasons(career, club, 6);
    career.trophies = [{ id: 'ENG1', name: 'Premier Division', season: '2030/31', team: club.name }];
    expect(standingOf(career, p, club).level).toBe(4);
  });

  it('naik status & laga ke-100 tercatat sebagai momen, testimonial ditawarkan setelah 8 musim', () => {
    const { world, career, p, club } = setup();
    seasons(career, club, 2, 49, 10);
    const prev = structuredClone(career);
    seasons(career, club, 7, 34, 12);
    legendWeek({ world, prev, career, player: p, notes: [] });
    expect(career.standing?.[club.id]).toBe(4);
    expect(career.inbox.some((m) => m.title.includes('legenda'))).toBe(true);
    expect(career.moments?.some((m) => m.key === `clubapps:${club.id}:300`)).toBe(true);
    const offer = career.inbox.find((m) => m.eventId === 'testimonial');
    expect(offer?.choices).toHaveLength(3);

    // pilih lawan -> laga dijadwalkan -> dimainkan -> pilih ke mana uangnya
    const r = resolveChoice(world, career, offer!.id, 2);
    expect(r.career.testimonial?.played).toBe(false);
    const k = r.career;
    k.currentDate = addDays(k.testimonial!.date, 3);
    legendWeek({ world: r.world, prev: structuredClone(k), career: k, player: p, notes: [] });
    expect(k.testimonial?.played).toBe(true);
    expect(k.matches[0].stage).toBe('Laga testimonial');
    const money = k.inbox.find((m) => m.eventId === 'testimonial_money');
    expect(Number(money!.data!.revenue)).toBeGreaterThan(0);
    const before = k.money;
    const r2 = resolveChoice(r.world, k, money!.id, 2);
    expect(r2.career.money).toBeGreaterThan(before);
    // tidak ditawarkan lagi di klub yang sama
    legendWeek({ world: r2.world, prev: structuredClone(r2.career), career: r2.career, player: p, notes: [] });
    expect(r2.career.inbox.filter((m) => m.eventId === 'testimonial')).toHaveLength(1);
  });
});
