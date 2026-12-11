import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { initRelations } from '../sim/relations';
import { chantAt, clubRun, fanMood, fansWeek, shirtTable, ultrasName } from '../sim/fans';
import { addDays } from '../date';
import type { Career, LeagueSeason, Player, World } from '../types';

const w0 = generateWorld({ seed: 'FANS', activeLeagues: ['ENG1'] });
const eng = w0.clubs.filter((c) => c.countryId === 'ENG').sort((a, b) => a.reputation - b.reputation);

function setup(seed = 'F') {
  const roll = rollCharacter(w0, { countryId: 'ENG', position: 'ST' }, seed);
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career: Career = newCareer(roll, 0, 'fans', '2026-09-02');
  const club = eng[Math.floor(eng.length / 2)];
  const p: Player = structuredClone(roll.player);
  p.birthDate = '2002-03-01';
  p.ca = 140;
  p.isYouth = false;
  p.reputation = { home: 40, world: 15 };
  p.contract = { clubId: club.id, wagePerWeek: 9000, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  career.rel = initRelations(world, career, p);
  career.teamLabel = club.name;
  return { world, career, p, club };
}

/** jalankan fansWeek beberapa minggu (tanpa laga) */
function weeks(s: ReturnType<typeof setup>, n: number, stop?: (c: Career) => boolean) {
  for (let i = 0; i < n; i++) {
    const prev = structuredClone(s.career);
    s.career.week++;
    s.career.currentDate = addDays(s.career.currentDate, 7);
    fansWeek({ world: s.world, prev, career: s.career, player: s.p, games: [], notes: [] });
    if (stop?.(s.career)) return;
  }
}

describe('fans & suporter', () => {
  it('nama ultras tetap per klub dan label suasana fans', () => {
    expect(ultrasName(eng[0])).toBe(ultrasName(eng[0]));
    expect(ultrasName(eng[0])).toContain(eng[0].city);
    expect(fanMood(70)).toBe('Memujamu');
    expect(fanMood(-60)).toBe('Memusuhi');
  });

  it('fans favorit menciptakan lagu; fans lama yang marah mengubahnya jadi ejekan', () => {
    const s = setup();
    s.career.rel.fans[s.club.id] = 50;
    s.career.standing = { [s.club.id]: 2 };
    weeks(s, 30, (c) => !!c.fanbase?.chants[s.club.id]);
    const ch = chantAt(s.career, s.club.id)!;
    expect(ch.text.length).toBeGreaterThan(10);
    const msg = s.career.inbox.find((m) => m.eventId === 'fan_chant')!;
    expect((s.career.moments ?? []).some((m) => m.key === `chant:${s.club.id}`)).toBe(true);
    const r = resolveChoice(s.world, s.career, msg.id, 0);
    expect(r.career.rel.fans[s.club.id]).toBeGreaterThan(50);
    // pindah klub, fans lama marah
    const s2 = { ...s, career: r.career };
    const other = eng[eng.length - 2];
    s2.career.rel.fans[s.club.id] = -30;
    s2.career.rel.clubId = other.id;
    s2.p.contract = { ...s2.p.contract!, clubId: other.id };
    weeks(s2, 1);
    expect(s2.career.fanbase!.chants[s.club.id].sour).toBe(true);
    expect(chantAt(s2.career, s.club.id)).toBeUndefined();
  });

  it('klub penggemar resmi: pilih nama, anggota bertambah', () => {
    const s = setup('FC');
    s.career.social = { followers: 60000, peak: 60000, image: 60, posts: [], deals: [], scandals: 0 };
    weeks(s, 30, (c) => c.inbox.some((m) => m.eventId === 'fanclub_found'));
    const msg = s.career.inbox.find((m) => m.eventId === 'fanclub_found')!;
    expect(msg.choices).toHaveLength(3);
    const r = resolveChoice(s.world, s.career, msg.id, 1);
    const names = String(msg.data!.names).split('|');
    expect(r.career.fanbase!.club!.name).toBe(names[1]);
    const before = r.career.fanbase!.club!.members;
    const s2 = { ...s, career: r.career };
    weeks(s2, 10);
    expect(s2.career.fanbase!.club!.members).toBeGreaterThan(before);
  });

  it('penjualan jersey dihitung tiap awal bulan, bintang klub ada di puncak', () => {
    const s = setup('SH');
    s.p.ca = 190;
    s.career.social = { followers: 900000, peak: 900000, image: 70, posts: [], deals: [], scandals: 0 };
    const t = shirtTable(s.world, s.career, s.p, s.club);
    expect(t.rank).toBe(1);
    expect(t.of).toBeGreaterThan(15);
    expect(t.me!.sold).toBeGreaterThan(1000);
    s.career.currentDate = '2026-09-27';
    weeks(s, 1);
    expect(s.career.fanbase!.shirts!.rank).toBe(1);
    expect((s.career.news ?? []).some((n) => n.title.includes('paling laris'))).toBe(true);
  });

  it('ultras: hasil klub terakhir dan protes saat mereka membencimu', () => {
    const season: LeagueSeason = {
      leagueId: 'X',
      year: 2026,
      label: '2026/27',
      startDate: '2026-08-01',
      clubs: ['a', 'b'],
      rounds: [[[0, 1]], [[1, 0]], [[0, 1]]],
      results: [[[2, 0]], [[1, 1]], [[0, 3]]],
    };
    expect(clubRun(season, 'a')).toEqual(['K', 'S', 'M']);
    expect(clubRun(season, 'b')).toEqual(['M', 'S', 'K']);
    const s = setup('UL');
    s.career.rel.fans[s.club.id] = -45;
    weeks(s, 30, (c) => c.inbox.some((m) => m.eventId === 'ultras_personal'));
    const msg = s.career.inbox.find((m) => m.eventId === 'ultras_personal')!;
    expect(msg.title).toContain(ultrasName(s.club));
    const r = resolveChoice(s.world, s.career, msg.id, 0);
    expect(r.career.rel.fans[s.club.id]).toBeGreaterThan(-45);
  });
});
