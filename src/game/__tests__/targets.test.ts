import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { advanceWeek, newCareer, pendingChoices, resolveChoice } from '../sim/week';
import { initRelations } from '../sim/relations';
import { makeTargets, targetMet } from '../sim/targets';
import type { Career, World } from '../types';

const w0 = generateWorld({ seed: 'TGT', activeLeagues: ['IDN1'] });

function start(seed: string, ca: number, role: 'Inti' | 'Pelapis') {
  const roll = rollCharacter(w0, { countryId: 'IDN', position: 'ST' }, seed);
  const club = w0.clubs.find((c) => c.realRef === 'Persib')!;
  const p = roll.player;
  p.isYouth = false;
  const lvl = Math.round(ca / 9.5);
  for (const g of [p.technical, p.mental, p.physical] as Record<string, number>[]) for (const k of Object.keys(g)) g[k] = lvl;
  p.ca = ca;
  p.contract = { clubId: club.id, wagePerWeek: 800, expires: '2029-06-30', role };
  const world: World = { ...w0, players: [...w0.players, p] };
  const career: Career = newCareer(roll, 0, 'test', w0.startDate);
  career.teamLabel = club.name;
  career.history = [{ clubId: club.id, team: club.name, from: w0.startDate, kind: 'Senior' }];
  career.rel = initRelations(world, career, p);
  return { world, career };
}

describe('target musim dari manajer', () => {
  it('target sesuai posisi & peran: striker inti dapat target gol, pelapis lebih sedikit laga', () => {
    const a = start('TGT-A', 140, 'Inti');
    const b = start('TGT-B', 140, 'Pelapis');
    const s = w0.seasons.IDN1;
    const ta = makeTargets(a.world, a.career, a.world.players.find((p) => p.isUser)!, s, 1)!;
    const tb = makeTargets(b.world, b.career, b.world.players.find((p) => p.isUser)!, s, 1)!;
    expect(ta.items.map((x) => x.kind)).toEqual(expect.arrayContaining(['apps', 'goals', 'rating', 'finish']));
    const apps = (t: typeof ta) => t.items.find((x) => x.kind === 'apps')!.value;
    expect(apps(ta)).toBeGreaterThan(apps(tb) * 2);
    // setengah musim = target lebih kecil
    const half = makeTargets(a.world, a.career, a.world.players.find((p) => p.isUser)!, s, 0.5)!;
    expect(apps(half)).toBeLessThan(apps(ta));
  });

  it('target diberikan sebelum musim, dievaluasi di paruh musim, dan dinilai di akhir musim', async () => {
    let { world, career } = start('TGT-C', 150, 'Inti');
    let set = false;
    let mid = false;
    for (let i = 0; i < 45 && !career.targets?.final; i++) {
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      for (const m of pendingChoices(career)) ({ world, career } = resolveChoice(world, career, m.id, 0));
      ({ world, career } = advanceWeek(world, career));
      if (career.targets) set = true;
      if (career.targets?.mid) mid = true;
    }
    expect(set).toBe(true);
    expect(mid).toBe(true);
    const t = career.targets!;
    expect(t.final).toBeDefined();
    expect(career.inbox.some((m) => m.id.startsWith('targets-end-'))).toBe(true);
    // pemain sekuat ini di tim kuat memenuhi sebagian besar target
    expect(t.final!.met).toBeGreaterThanOrEqual(2);
    expect(t.items.filter((x) => x.kind !== 'finish').some((x) => targetMet(world, career, t, x))).toBe(true);
  }, 120000);
});
