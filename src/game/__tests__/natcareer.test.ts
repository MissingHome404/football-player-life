import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { emptyNational, initIntl, nationalSquad } from '../sim/national';
import { natCareerWeek, retireIntl } from '../sim/natcareer';
import { computeCA } from '../gen/player';
import { Rng } from '../rng';
import type { Career, MatchRecord, Player, Tournament, World } from '../types';

const w0 = generateWorld({ seed: 'NATC', activeLeagues: ['ENG1'] });

function setup(boost = 8): { world: World; career: Career; p: Player } {
  let roll = rollCharacter(w0, { countryId: 'ENG' }, 'N');
  for (let k = 0; roll.player.mainPosition === 'GK'; k++) roll = rollCharacter(w0, { countryId: 'ENG' }, `N${k}`);
  let world: World = { ...w0, players: [...w0.players, roll.player], intl: initIntl('2026-09-01') };
  const career = newCareer(roll, 0, 'natc', '2026-09-01');
  const p: Player = structuredClone(roll.player);
  p.isYouth = false;
  p.birthDate = '1994-03-01';
  for (const g of ['technical', 'mental', 'physical'] as const) for (const k of Object.keys(p[g])) (p[g] as Record<string, number>)[k] = Math.min(20, (p[g] as Record<string, number>)[k] + boost);
  p.ca = computeCA(p as never);
  p.contract = { clubId: world.clubs[0].id, wagePerWeek: 9000, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  career.intl = emptyNational();
  return { world, career, p };
}

const natGame = (o: Partial<MatchRecord>): MatchRecord =>
  ({ date: '2026-09-05', comp: 'Timnas', season: '2026', team: 'Inggris', opponent: 'Polandia', home: true, score: [2, 0], status: 'Inti', minutes: 90, goals: 0, assists: 0, rating: 7, ...o }) as MatchRecord;

/** satu minggu: prev = awal minggu, career = akhir minggu */
function week(career: Career, mut: (c: Career) => void): { prev: Career; career: Career } {
  const prev = structuredClone(career);
  const next = structuredClone(career);
  next.currentDate = '2026-09-08';
  next.week++;
  mut(next);
  return { prev, career: next };
}

describe('karier timnas', () => {
  it('pelatih timnas dibuat, kepercayaannya naik setelah laga bagus, debut dirayakan', () => {
    const { world, career: c0, p } = setup();
    const { prev, career } = week(c0, (c) => {
      c.intl!.caps = 1;
      c.intl!.goals = 1;
      c.matches.unshift(natGame({ goals: 1, rating: 8.2, motm: true }));
    });
    natCareerWeek({ world, prev, career, player: p, notes: [] });
    expect(career.intl!.coach?.name).toBeTruthy();
    expect(career.intl!.coach!.trust).toBeGreaterThan(5);
    const debut = career.inbox.find((m) => m.eventId === 'nat_debut');
    expect(debut?.choices).toHaveLength(3);
    const r = resolveChoice(world, career, debut!.id, 0);
    expect(r.career.family.support).toBeGreaterThan(career.family.support);
  });

  it('langganan timnas yang dicoret dapat pesan berpilihan, kritik di media merusak kepercayaan', () => {
    const { world, career: c0, p } = setup(0);
    c0.intl = { ...emptyNational(), caps: 6, called: 'senior', calledFor: 'win-2026-09' };
    c0.intl.coach = { name: 'Pelatih', nat: 'ENG', since: '2025-01-01', trust: 0, country: 'ENG' };
    const { prev, career } = week(c0, (c) => {
      c.intl!.called = null;
      c.intl!.calledFor = 'win-2026-10';
    });
    natCareerWeek({ world, prev, career, player: p, notes: [] });
    const msg = career.inbox.find((m) => m.eventId === 'nat_dropped');
    expect(msg).toBeDefined();
    expect(String(msg!.data!.reason).length).toBeGreaterThan(5);
    const r = resolveChoice(world, career, msg!.id, 2);
    expect(r.career.intl!.coach!.trust).toBeLessThan(0);
  });

  it('pemain senior berpengalaman bisa jadi kapten; pensiun timnas berarti tidak dipanggil lagi', () => {
    const { world, career: c0, p } = setup(10);
    p.mental.Leadership = 20;
    p.reputation = { home: 80, world: 70 };
    c0.intl = { ...emptyNational(), caps: 60, goals: 20, called: 'senior', calledFor: 'win-2026-09' };
    c0.intl.coach = { name: 'Pelatih', nat: 'ENG', since: '2025-01-01', trust: 30, country: 'ENG' };
    const { prev, career } = week(c0, () => {});
    const w = replacePlayer(world, p);
    natCareerWeek({ world: w, prev, career, player: p, notes: [] });
    expect(career.intl!.captain).toBe('captain');
    expect(career.moments?.some((m) => m.kind === 'natCaptain')).toBe(true);
    expect(nationalSquad(w, 'ENG', 'senior', career.currentDate, p, career).some((q) => q.id === p.id)).toBe(true);
    retireIntl(career, p, new Rng('r'));
    expect(career.intl!.retired).toBe(career.currentDate);
    expect(nationalSquad(w, 'ENG', 'senior', career.currentDate, p, career).some((q) => q.id === p.id)).toBe(false);
    expect(career.moments?.some((m) => m.kind === 'intlRetire')).toBe(true);
  });

  it('pelatih bisa dipecat setelah negaramu gagal lolos turnamen', () => {
    const { world, career: c0, p } = setup();
    c0.intl!.coach = { name: 'Pelatih Lama', nat: 'ENG', since: '2024-01-01', trust: 20, country: 'ENG' };
    let sacked = false;
    for (let i = 0; i < 12 && !sacked; i++) {
      const t = { id: `euro-test-${i}`, name: 'Euro 2028', teams: ['FRA', 'ESP'], champion: undefined } as unknown as Tournament;
      const wi: World = { ...world, intl: { ...world.intl!, tournament: t } };
      const { prev, career } = week(c0, (c) => (c.week += i));
      natCareerWeek({ world: wi, prev, career, player: p, notes: [] });
      expect(career.intl!.seenT).toBe(t.id);
      if (career.intl!.coach!.name !== 'Pelatih Lama') {
        sacked = true;
        expect(career.inbox.some((m) => m.title.startsWith('Pelatih baru'))).toBe(true);
      }
    }
    expect(sacked).toBe(true);
  });
});
