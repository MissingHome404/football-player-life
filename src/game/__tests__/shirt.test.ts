import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { ICONIC, PREF, myShirt, shirtWeek, squadNumbers } from '../sim/shirt';
import { backfillMoments, momentsWeek } from '../sim/moments';
import { computeCA } from '../gen/player';
import type { Career, MatchRecord, Player, World } from '../types';

const w0 = generateWorld({ seed: 'SHIRT', activeLeagues: ['ENG1'] });

function setup(boost = 0): { world: World; career: Career; p: Player } {
  let roll = rollCharacter(w0, { countryId: 'ENG' }, 'S');
  for (let k = 0; roll.player.mainPosition !== 'ST'; k++) roll = rollCharacter(w0, { countryId: 'ENG' }, `S${k}`);
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career = newCareer(roll, 0, 'shirt', '2026-07-06');
  const club = world.clubs.filter((c) => c.countryId === 'ENG')[3];
  const p: Player = structuredClone(roll.player);
  p.isYouth = false;
  for (const g of ['technical', 'mental', 'physical'] as const) for (const k of Object.keys(p[g])) (p[g] as Record<string, number>)[k] = Math.min(20, (p[g] as Record<string, number>)[k] + boost);
  p.ca = computeCA(p as never);
  p.reputation = { home: 40, world: 10 };
  p.contract = { clubId: club.id, wagePerWeek: 2000, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  return { world, career, p };
}

const game = (o: Partial<MatchRecord>): MatchRecord =>
  ({ date: '2026-08-15', comp: 'Liga', season: '2026/27', team: 'Kita', opponent: 'Lawan', home: true, score: [2, 1], status: 'Inti', minutes: 90, goals: 0, assists: 0, rating: 7, ...o }) as MatchRecord;

describe('nomor punggung', () => {
  it('pemain terbaik mengambil nomor favorit posisinya, nomor unik, nomor yang dipesan dihormati', () => {
    const club = w0.clubs.filter((c) => c.countryId === 'ENG')[0];
    const squad = w0.players.filter((q) => q.contract?.clubId === club.id && !q.isYouth);
    const nums = squadNumbers(squad);
    expect(new Set(nums.values()).size).toBe(nums.size);
    const bestSt = squad.filter((q) => q.mainPosition === 'ST').sort((a, b) => b.ca + b.reputation.home * 0.15 - (a.ca + a.reputation.home * 0.15))[0];
    if (bestSt) expect(nums.get(bestSt.id)).toBe(PREF.ST[0]);
    const anyone = squad[squad.length - 1];
    const res = squadNumbers(squad, { id: anyone.id, number: 9 });
    expect(res.get(anyone.id)).toBe(9);
    expect([...res].filter(([, n]) => n === 9)).toHaveLength(1);
  });

  it('memilih nomor saat bergabung, tercatat di linimasa, dan kembali ke nomor lama di klub lama', () => {
    const { world, career, p } = setup();
    shirtWeek({ world, career, player: p, notes: [] });
    const msg = career.inbox[0];
    expect(msg.eventId).toBe('shirt_pick');
    expect(msg.choices!.length).toBeGreaterThanOrEqual(2);
    const nums = msg.choices!.map((c) => Number(c.label.replace(/\D/g, '')));
    expect(new Set(nums).size).toBe(nums.length);
    const r = resolveChoice(world, career, msg.id, 1);
    const me = r.world.players.find((q) => q.id === p.id)!;
    expect(myShirt(r.career, me)).toBe(nums[1]);
    expect(r.career.moments?.some((m) => m.kind === 'shirt')).toBe(true);
    // pesan tidak dibuat lagi selama masih di klub yang sama
    const before = r.career.inbox.length;
    shirtWeek({ world: r.world, career: r.career, player: me, notes: [] });
    expect(r.career.inbox.length).toBe(before);
    // dipinjamkan lalu kembali: nomor lama otomatis dikembalikan
    const loanClub = world.clubs.filter((c) => c.countryId === 'ENG')[10];
    r.career.shirts!.unshift({ clubId: loanClub.id, team: loanClub.name, number: 30, from: '2027-01-01' });
    const notes: string[] = [];
    shirtWeek({ world: r.world, career: r.career, player: me, notes });
    expect(myShirt(r.career, me)).toBe(nums[1]);
    expect(notes.join(' ')).toContain(`nomor ${nums[1]}`);
  });

  it('klub menawarkan nomor ikonik saat kamu jadi pemain terbaik di posisimu', () => {
    const { world, career, p } = setup(10);
    career.shirts = [{ clubId: p.contract!.clubId, team: 'Klub', number: 27, from: '2026-01-01' }];
    career.currentDate = '2026-08-10';
    career.week = 30;
    let msg;
    for (let i = 0; i < 30 && !msg; i++) {
      career.week++;
      shirtWeek({ world, career, player: p, notes: [] });
      msg = career.inbox.find((m) => m.eventId === 'shirt_upgrade');
      if (!msg) delete career.cooldowns.shirt_upgrade;
    }
    expect(msg).toBeDefined();
    expect(ICONIC.has(Number(msg!.data!.number))).toBe(true);
    const r = resolveChoice(world, career, msg!.id, 0);
    expect(myShirt(r.career, r.world.players.find((q) => q.id === p.id)!)).toBe(Number(msg!.data!.number));
  });
});

describe('momen karier', () => {
  it('mengisi save lama dari riwayat lalu mencatat debut, gol pertama, dan hattrick', () => {
    const { world, career, p } = setup();
    backfillMoments(career, p);
    expect(career.moments!.length).toBeGreaterThan(0);
    const prev = structuredClone(career);
    const g = game({ goals: 3, opponent: 'Rival FC' });
    career.matches.unshift(g);
    career.stats.push({ season: '2026/27', team: 'Kita', comp: 'Liga', apps: 1, starts: 1, minutes: 90, goals: 3, assists: 0, cleanSheets: 0, ratingSum: 8, motm: 0 });
    momentsWeek({ world, prev, career, player: p, games: [g] });
    const kinds = career.moments!.map((m) => m.kind);
    expect(kinds).toContain('debut');
    expect(kinds).toContain('goal');
    expect(kinds).toContain('hattrick');
    // tidak dobel saat minggu yang sama diproses lagi
    const n = career.moments!.length;
    momentsWeek({ world, prev: structuredClone(career), career, player: p, games: [g] });
    expect(career.moments!.length).toBe(n);
  });
});
