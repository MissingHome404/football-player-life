import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { advanceWeek, newCareer, pendingChoices, resolveChoice } from '../sim/week';
import { initRelations } from '../sim/relations';
import { bigMatchAhead, matchVenue, rivalry, rivalsOf, stadiumName } from '../sim/rivals';
import { roundDate } from '../sim/season';
import { addDays } from '../date';
import type { Career, World } from '../types';

const w0 = generateWorld({ seed: 'RIV', activeLeagues: ['IDN1', 'ENG1'] });
const byRef = (ref: string) => w0.clubs.find((c) => c.realRef === ref)!;

describe('hari pertandingan & derby', () => {
  it('rivalitas klasik, derby sekota, dan laga biasa', () => {
    expect(rivalry(byRef('Persib'), byRef('Persija'))?.name).toBe('Laga Klasik Indonesia');
    expect(rivalry(byRef('Liverpool'), byRef('Everton'))?.heat).toBe(1);
    // Persita & Dewa United sama-sama dari Tangerang
    expect(rivalry(byRef('Persita'), byRef('Dewa United'))).not.toBeNull();
    expect(rivalry(byRef('Persib'), byRef('PSBS Biak'))).toBeNull();
    expect(rivalsOf(w0, byRef('Manchester United')).map((r) => r.club.realRef)).toContain('Manchester City');
    // nama stadion tetap & dua klub sekota tidak berbagi nama
    expect(stadiumName(w0, byRef('Liverpool'))).not.toBe(stadiumName(w0, byRef('Everton')));
  });

  it('penonton tidak melebihi kapasitas, derby lebih penuh dari laga biasa', () => {
    const h = byRef('Persib');
    let derby = 0;
    let normal = 0;
    for (let i = 0; i < 30; i++) {
      const date = addDays('2026-08-01', i * 7);
      const a = matchVenue(w0, h, byRef('Persija'), { date, comp: 'Liga' });
      const b = matchVenue(w0, h, byRef('PSBS Biak'), { date, comp: 'Liga' });
      expect(a.crowd).toBeLessThanOrEqual(h.stadiumCapacity);
      expect(a.derby).toBe('Laga Klasik Indonesia');
      expect(b.derby).toBeUndefined();
      derby += a.crowd;
      normal += b.crowd;
    }
    expect(derby).toBeGreaterThan(normal * 1.15);
  });

  it('derby minggu depan terdeteksi sebagai laga besar', () => {
    const club = byRef('Persib');
    const s = w0.seasons[club.leagueId];
    const me = s.clubs.indexOf(club.id);
    const foe = s.clubs.indexOf(byRef('Persija').id);
    const r = s.rounds.findIndex((rd) => rd.some(([h, a]) => (h === me && a === foe) || (h === foe && a === me)));
    const p = { ...w0.players.find((q) => q.contract?.clubId === club.id && !q.isYouth)! };
    const big = bigMatchAhead(w0, p, addDays(roundDate(s, r), -3));
    expect(big?.label).toBe('Laga Klasik Indonesia');
    expect(big?.derby).toBe('Laga Klasik Indonesia');
  });

  it('konferensi pers jelang laga besar muncul dan janjinya ditagih', () => {
    const roll = rollCharacter(w0, { countryId: 'IDN', position: 'ST' }, 'RIV-A');
    const club = byRef('Persib');
    const p = roll.player;
    p.isYouth = false;
    p.reputation.home = 40;
    for (const g of [p.technical, p.mental, p.physical] as Record<string, number>[]) for (const k of Object.keys(g)) g[k] = 15;
    p.contract = { clubId: club.id, wagePerWeek: 800, expires: '2029-06-30', role: 'Inti' };
    let world: World = { ...w0, players: [...w0.players, p] };
    let career: Career = newCareer(roll, 0, 'test', w0.startDate);
    career.teamLabel = club.name;
    career.history = [{ clubId: club.id, team: club.name, from: w0.startDate, kind: 'Senior' }];
    career.rel = initRelations(world, career, p);
    let press = 0;
    let resolved = false;
    for (let i = 0; i < 30 && !resolved; i++) {
      for (const m of pendingChoices(career)) {
        if (m.eventId === 'prematch_press') press++;
        ({ world, career } = resolveChoice(world, career, m.id, m.eventId === 'prematch_press' ? 1 : 0));
      }
      const had = !!career.promise;
      ({ world, career } = advanceWeek(world, career));
      if (had && !career.promise) resolved = true;
    }
    expect(press).toBeGreaterThan(0);
    expect(resolved).toBe(true);
    expect((career.news ?? []).some((n) => n.title.startsWith('Preview'))).toBe(true);
    expect((career.news ?? []).some((n) => n.title.startsWith('Prediksi'))).toBe(true);
    const league = career.matches.find((m) => m.comp === 'Liga');
    expect(league?.venue).toBeTruthy();
    expect(league?.crowd).toBeGreaterThan(0);
  });
});
