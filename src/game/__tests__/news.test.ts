import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { advanceWeek, newCareer, pendingChoices, resolveChoice } from '../sim/week';
import { initRelations } from '../sim/relations';
import { NEWS_LIMIT, unreadNews } from '../sim/news';
import { EVENT_BY_ID, makeCtx } from '../sim/events';
import { Rng } from '../rng';
import type { Career, World } from '../types';

const w0 = generateWorld({ seed: 'NEWS', activeLeagues: ['IDN1'] });

/** Pemain senior di klub divisi 1 supaya langsung main di liga */
function start(seed: string) {
  const roll = rollCharacter(w0, { countryId: 'IDN', position: 'ST' }, seed);
  const club = w0.clubs.find((c) => c.leagueId === 'IDN1')!;
  const p = roll.player;
  p.isYouth = false;
  for (const g of [p.technical, p.mental, p.physical] as Record<string, number>[]) for (const k of Object.keys(g)) g[k] = 15;
  p.ca = 140;
  p.contract = { clubId: club.id, wagePerWeek: 800, expires: '2029-06-30', role: 'Inti' };
  const world: World = { ...w0, players: [...w0.players, p] };
  const career: Career = newCareer(roll, 0, 'test', w0.startDate);
  career.teamLabel = club.name;
  career.history = [{ clubId: club.id, team: club.name, from: w0.startDate, kind: 'Senior' }];
  career.rel = initRelations(world, career, p);
  return { world, career };
}

describe('berita & komentar netizen', () => {
  it('laga, liga, dan pencapaian masuk berita; laga tentangmu punya komentar netizen', () => {
    let { world, career } = start('NEWS-A');
    for (let i = 0; i < 14; i++) {
      for (const m of pendingChoices(career)) ({ world, career } = resolveChoice(world, career, m.id, i % 3));
      ({ world, career } = advanceWeek(world, career));
    }
    const news = career.news ?? [];
    expect(news.length).toBeGreaterThan(10);
    expect(news.length).toBeLessThanOrEqual(NEWS_LIMIT);
    const match = news.filter((n) => n.kind === 'match');
    expect(match.length).toBeGreaterThan(3);
    expect(match.every((n) => n.me && (n.fans?.length ?? 0) >= 1)).toBe(true);
    expect(news.some((n) => n.kind === 'league')).toBe(true);
    expect(news.some((n) => n.kind === 'milestone' && n.title.includes('Debut'))).toBe(true);
    // terbaru di depan
    expect(news[0].date >= news[news.length - 1].date).toBe(true);
    expect(unreadNews(career)).toBe(news.length);
    expect(unreadNews({ ...career, newsSeen: career.currentDate })).toBe(0);
  });

  it('deterministik untuk save yang sama', () => {
    const run = () => {
      let { world, career } = start('NEWS-B');
      for (let i = 0; i < 6; i++) {
        for (const m of pendingChoices(career)) ({ world, career } = resolveChoice(world, career, m.id, 0));
        ({ world, career } = advanceWeek(world, career));
      }
      return career.news!.map((n) => n.title + n.body + (n.fans ?? []).map((f) => f.user + f.text).join());
    };
    expect(run()).toEqual(run());
  });

  it('event cerita baru terdaftar dan bisa dijawab', () => {
    for (const id of ['press_rumour', 'young_fan', 'netizen_storm', 'mate_trouble', 'charity_visit']) expect(EVENT_BY_ID[id]).toBeDefined();
    const { world, career } = start('NEWS-C');
    const msg = { id: 'x', date: career.currentDate, ...EVENT_BY_ID.charity_visit.create(ctxOf(world, career)) };
    career.inbox.unshift(msg);
    const before = career.news?.length ?? 0;
    const r = resolveChoice(world, career, 'x', 0);
    expect(r.career.inbox.find((m) => m.id === 'x')!.result).toBeTruthy();
    expect(r.career.news!.length).toBe(before + 1);
  });
});

function ctxOf(world: World, career: Career) {
  return makeCtx(world, career, world.players.find((p) => p.isUser)!, new Rng('ctx'));
}
