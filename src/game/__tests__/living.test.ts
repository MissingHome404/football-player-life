import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer } from '../sim/week';
import { playWeek, replacePlayer, standings } from '../sim/season';
import { livingWeek, replaceManager, seasonTurnover } from '../sim/living';
import { addDays } from '../date';
import { Rng } from '../rng';
import type { Career, Player, World } from '../types';

const w0 = generateWorld({ seed: 'LIVING', activeLeagues: ['ENG1'] });

function setup(): { world: World; career: Career; p: Player } {
  const roll = rollCharacter(w0, { countryId: 'ENG' }, 'L');
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career = newCareer(roll, 0, 'living', w0.startDate);
  const club = world.clubs.filter((c) => c.countryId === 'ENG').sort((a, b) => b.reputation - a.reputation)[0];
  const p: Player = structuredClone(roll.player);
  p.isYouth = false;
  p.contract = { clubId: club.id, wagePerWeek: 2000, expires: '2030-06-30', role: 'Rotasi' };
  world = replacePlayer(world, p);
  career.rel.clubId = club.id;
  return { world, career, p };
}

describe('dunia yang hidup', () => {
  it('ganti manajer: manajer lama menganggur, klub punya manajer baru', () => {
    const { world } = setup();
    const club = world.clubs[3];
    const r = replaceManager(world, club, new Rng('m'), '2026-10-01', 't');
    const c2 = r.world.clubs.find((c) => c.id === club.id)!;
    expect(c2.managerId).toBe(r.fresh.id);
    expect(c2.managerSince).toBe('2026-10-01');
    expect(r.world.staff.find((s) => s.id === club.managerId)!.clubId).toBeNull();
    expect(r.world.staff.find((s) => s.id === r.fresh.id)!.clubId).toBe(club.id);
    // data lama tidak berubah
    expect(world.clubs.find((c) => c.id === club.id)!.managerId).toBe(club.managerId);
  });

  it('di tengah musim manajer klub papan bawah bisa dipecat (bukan klubmu)', () => {
    const { world: start, career, p } = setup();
    let world = start;
    let date = world.startDate;
    for (let i = 0; i < 40; i++) {
      const to = addDays(date, 7);
      world = { ...world, seasons: playWeek(world, date, to, new Rng(`pw${i}`)).seasons };
      date = to;
      const s = world.seasons.ENG1;
      if ((standings(s)[0]?.p ?? 0) >= s.rounds.length / 2) break;
    }
    const bottom = new Set(Object.values(world.seasons).flatMap((x) => standings(x).slice(-3).map((r) => r.clubId)));
    let sacked: World | null = null;
    for (let i = 0; i < 80 && !sacked; i++) {
      const c = structuredClone(career);
      c.currentDate = addDays(date, i);
      const w = livingWeek({ world, career: c, player: p, notes: [] });
      if (w !== world && (w.history ?? []).some((e) => e.kind === 'sack')) sacked = w;
    }
    expect(sacked).not.toBeNull();
    const ev = sacked!.history!.find((e) => e.kind === 'sack')!;
    expect(bottom.has(ev.clubId!)).toBe(true);
    expect(ev.clubId).not.toBe(p.contract!.clubId);
  });

  it('pergantian musim: legenda pensiun jadi berita, klub kadang diambil alih', () => {
    const { world, career, p } = setup();
    const club = world.clubs.find((c) => c.leagueId === 'ENG1' && c.id !== p.contract!.clubId)!;
    const legend: Player = structuredClone(world.players.find((q) => q.contract?.clubId === club.id && !q.isYouth)!);
    legend.birthDate = '1990-01-01';
    legend.ca = 165;
    const before = replacePlayer(world, legend);
    const after: World = { ...before, players: before.players.filter((q) => q.id !== legend.id) };
    let takeover = false;
    for (let i = 0; i < 12; i++) {
      const c = structuredClone(career);
      c.currentDate = addDays('2027-06-01', i);
      const w = seasonTurnover({ before, after, finished: ['ENG1'], career: c, player: p, notes: [] });
      if (i === 0) {
        expect(w.history!.some((e) => e.kind === 'retire' && e.text.includes(legend.lastName || legend.firstName))).toBe(true);
        expect(c.news!.some((n) => n.title.includes('gantung sepatu'))).toBe(true);
      }
      const ev = (w.history ?? []).find((e) => e.kind === 'takeover');
      if (ev) {
        takeover = true;
        const was = before.clubs.find((x) => x.id === ev.clubId)!;
        const now = w.clubs.find((x) => x.id === ev.clubId)!;
        expect(now.reputation).toBeGreaterThan(was.reputation);
        expect(now.finances.wageBudget).toBeGreaterThan(was.finances.wageBudget);
      }
    }
    expect(takeover).toBe(true);
  });
});
