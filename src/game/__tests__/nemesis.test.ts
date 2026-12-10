import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { advanceWeek, newCareer } from '../sim/week';
import { initRelations } from '../sim/relations';
import { nemesisWeek, pickNemesis } from '../sim/nemesis';
import { logMoves, marketNews } from '../sim/market';
import { groupOf } from '../sim/match';
import { ageOn } from '../gen/player';
import { shortName } from '../gen/names';
import type { Career, MatchRecord, World } from '../types';

const w0 = generateWorld({ seed: 'NEM', activeLeagues: ['IDN1'] });
const club = w0.clubs.find((c) => c.realRef === 'Persib')!;

function start(seed: string) {
  const roll = rollCharacter(w0, { countryId: 'IDN', position: 'ST' }, seed);
  const p = roll.player;
  p.isYouth = false;
  p.birthDate = `${Number(w0.startDate.slice(0, 4)) - 20}-02-01`;
  p.contract = { clubId: club.id, wagePerWeek: 500, expires: '2029-06-30', role: 'Rotasi' };
  const world: World = { ...w0, players: [...w0.players, p] };
  const career: Career = newCareer(roll, 0, 'test', w0.startDate);
  career.teamLabel = club.name;
  career.history = [{ clubId: club.id, team: club.name, from: w0.startDate, kind: 'Senior' }];
  career.rel = initRelations(world, career, p);
  return { world, career, p };
}

describe('rival seumur hidup', () => {
  it('rival seangkatan, posisi sama, beda klub; dibuat saat minggu pertama di tim senior', () => {
    const s0 = start('NEM-A');
    const p = s0.p;
    let { world, career } = s0;
    const q = pickNemesis(world, career, p)!;
    expect(q).toBeTruthy();
    expect(groupOf(q.mainPosition)).toBe(groupOf(p.mainPosition));
    expect(Math.abs(ageOn(q.birthDate, career.currentDate) - ageOn(p.birthDate, career.currentDate))).toBeLessThanOrEqual(1);
    expect(q.contract!.clubId).not.toBe(club.id);
    ({ world, career } = advanceWeek(world, career));
    expect(career.nemesis?.playerId).toBe(q.id);
    expect(career.inbox.some((m) => m.id === `nemesis-${q.id}`)).toBe(true);
    expect(career.news?.some((n) => n.title.includes('rivalitas'))).toBe(true);
  });

  it('duel antarklub dicatat: hasil, gol kamu dan gol si rival', () => {
    const { world, career, p } = start('NEM-B');
    const notes: string[] = [];
    nemesisWeek({ world, career, player: p, games: [], seasons: world.seasons, finished: [], notes });
    const n = career.nemesis!;
    const q = world.players.find((x) => x.id === n.playerId)!;
    const opp = world.clubs.find((c) => c.id === n.clubId)!;
    const game = {
      date: career.currentDate,
      comp: 'Liga',
      season: world.seasons.IDN1.label,
      team: club.name,
      opponent: opp.name,
      opponentId: opp.id,
      home: true,
      score: [2, 1],
      status: 'Inti',
      minutes: 90,
      goals: 1,
      assists: 0,
      scorers: [
        [10, 0, shortName(p)],
        [50, 1, shortName(q)],
        [80, 0, 'Lain'],
      ],
    } as MatchRecord;
    nemesisWeek({ world, career, player: p, games: [game], seasons: world.seasons, finished: [], notes });
    expect(n.h2h).toEqual([1, 0, 0]);
    expect(n.goals).toEqual([1, 1]);
    expect(career.news?.[0].title).toMatch(/menangi duel/);
  });
});

describe('bursa transfer dunia', () => {
  it('perpindahan pemain AI dicatat dan jadi berita kalau klubmu membeli', () => {
    const { world, career, p } = start('MKT-A');
    const other = world.clubs.find((c) => c.leagueId === 'IDN1' && c.id !== club.id)!;
    const mover = world.players.find((q) => !q.isUser && !q.isYouth && q.contract?.clubId === other.id && groupOf(q.mainPosition) === 'ATT')!;
    const after: World = {
      ...world,
      players: world.players.map((q) => (q.id === mover.id ? { ...q, contract: { ...q.contract!, clubId: club.id } } : q)),
    };
    const logged = logMoves(world, after, career.currentDate);
    expect(logged.transfers?.[0]).toMatchObject({ playerId: mover.id, fromId: other.id, toId: club.id });
    expect(logged.transfers![0].fee).toBeGreaterThan(0);
    const notes: string[] = [];
    marketNews({ world: logged, career, player: p, notes });
    expect(career.news?.some((n) => n.title.includes(`datangkan ${logged.transfers![0].name}`))).toBe(true);
    // pemain seposisi = saingan baru
    expect(notes.some((x) => x.includes('saingan baru'))).toBe(true);
  });
});
