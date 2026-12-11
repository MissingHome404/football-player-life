import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { interviewWeek, mediaPersona, pickInterview } from '../sim/interview';
import { syncClub } from '../sim/relations';
import { Rng } from '../rng';
import type { Career, MatchRecord, Player, World } from '../types';

const w0 = generateWorld({ seed: 'INTERVIEW', activeLeagues: ['ENG1'] });

function setup(rep = 40): { world: World; career: Career; p: Player } {
  const roll = rollCharacter(w0, { countryId: 'ENG' }, 'I');
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career = newCareer(roll, 0, 'interview', '2026-10-05');
  const club = world.clubs.filter((c) => c.countryId === 'ENG')[4];
  const p: Player = structuredClone(roll.player);
  p.isYouth = false;
  p.reputation = { home: rep, world: 5 };
  p.contract = { clubId: club.id, wagePerWeek: 2000, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  syncClub(world, career, p, new Rng('s'));
  career.rel.manager!.value = 20;
  return { world, career, p };
}

const game = (o: Partial<MatchRecord>): MatchRecord =>
  ({ date: '2026-10-04', comp: 'Liga', season: '2026/27', team: 'Kita', opponent: 'Lawan', home: true, score: [2, 1], status: 'Inti', minutes: 90, goals: 0, assists: 0, rating: 7, ...o }) as MatchRecord;

describe('wawancara setelah laga', () => {
  it('memilih laga paling menonjol: kartu merah > hattrick > derby > pahlawan > malam buruk', () => {
    const { career, p } = setup();
    expect(pickInterview(career, p, [game({ goals: 3 }), game({ card: 'R', score: [0, 1] })])!.kind).toBe('red');
    expect(pickInterview(career, p, [game({ goals: 3 })])!.kind).toBe('hero');
    expect(pickInterview(career, p, [game({ derby: 'Derby Kota', score: [1, 0] })])!.kind).toBe('derbyWin');
    expect(pickInterview(career, p, [game({ motm: true, rating: 8.4 })])!.kind).toBe('hero');
    expect(pickInterview(career, p, [game({ score: [0, 3], rating: 5.4 })])!.kind).toBe('bad');
    expect(pickInterview(career, p, [game({ rating: 6.9 })])).toBeNull();
    // pemain yang belum dikenal hanya diwawancarai untuk laga besar
    const unknown = setup(5);
    expect(pickInterview(unknown.career, unknown.p, [game({ motm: true, rating: 8.4 })])).toBeNull();
    expect(pickInterview(unknown.career, unknown.p, [game({ derby: 'Derby Kota', score: [0, 2] })])!.kind).toBe('derbyLoss');
  });

  it('jeda dua minggu untuk wawancara biasa, laga besar tetap diwawancarai', () => {
    const { career, p } = setup();
    career.cooldowns.postmatch = career.week;
    expect(pickInterview(career, p, [game({ motm: true, rating: 8.5 })])).toBeNull();
    expect(pickInterview(career, p, [game({ derby: 'Derby Kota', score: [1, 0] })])).not.toBeNull();
  });

  it('jawaban jadi berita dan mengubah hubungan; gaya bicara membentuk persona', () => {
    const { world, career, p } = setup();
    interviewWeek({ world, career, player: p, games: [game({ goals: 2, motm: true, rating: 8.6 })] });
    const msg = career.inbox[0];
    expect(msg.eventId).toBe('postmatch');
    expect(msg.choices).toHaveLength(3);
    const conf = career.mind?.confidence ?? 50;
    const mgr = career.rel.manager!.value;
    const r = resolveChoice(world, career, msg.id, 1);
    expect(r.career.mediaStyle!.bold).toBe(1);
    expect(r.career.mind!.confidence).toBeGreaterThan(conf);
    expect(r.career.rel.manager!.value).toBeLessThan(mgr);
    expect(r.career.news![0].title).toContain('level yang berbeda');

    // kritik pelatih setelah malam buruk: manajer marah besar
    const c2 = structuredClone(r.career);
    c2.week += 3;
    interviewWeek({ world, career: c2, player: p, games: [game({ date: '2026-10-11', score: [0, 2], rating: 5.2 })] });
    const m2 = c2.inbox[0];
    const before = c2.rel.manager!.value;
    const r2 = resolveChoice(world, c2, m2.id, 1);
    expect(r2.career.rel.manager!.value).toBeLessThanOrEqual(before - 9);

    const s = { humble: 0, bold: 3, quiet: 1, heart: 0 };
    expect(mediaPersona({ ...career, mediaStyle: s })).toBe('Blak-blakan');
  });
});
