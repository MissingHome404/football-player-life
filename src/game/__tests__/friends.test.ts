import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { initRelations, setMate } from '../sim/relations';
import { friendLevel, friendsWeek } from '../sim/friends';
import { squadOf } from '../sim/season';
import { addDays } from '../date';
import type { Career, MatchRecord, Player, World } from '../types';

const w = generateWorld({ seed: 'FRIENDS', activeLeagues: ['ENG1'] });
const clubs = w.clubs.filter((c) => c.leagueId === 'ENG1');
const club = clubs[3];

function start(seed = 'F1') {
  const roll = rollCharacter(w, { countryId: 'ENG', position: 'ST' }, seed);
  const p: Player = { ...roll.player, isYouth: false, birthDate: '2000-01-01', contract: { clubId: club.id, wagePerWeek: 20000, expires: '2030-06-30', role: 'Inti' } };
  const world: World = { ...w, players: [...w.players, p] };
  const career: Career = newCareer({ ...roll, player: p }, 0, 'friends', w.startDate);
  career.rel = initRelations(world, career, p);
  return { world, career, p };
}

const rec = (over: Partial<MatchRecord>): MatchRecord => ({ date: '2026-09-01', comp: 'Liga', season: '2026/27', team: club.name, opponent: 'X', home: true, score: [2, 0], status: 'Inti', minutes: 90, goals: 1, assists: 0, ...over });

function week(s: ReturnType<typeof start>, games: MatchRecord[], world = s.world, prevWorld = s.world) {
  const prev = structuredClone(s.career);
  s.career.week++;
  s.career.currentDate = addDays(s.career.currentDate, 7);
  const notes: string[] = [];
  friendsWeek({ world, prevWorld, career: s.career, prev, player: s.p, games, notes });
  return notes;
}

describe('teman & ruang ganti', () => {
  it('tingkat persahabatan', () => {
    expect(friendLevel(-10)).toBe('Renggang');
    expect(friendLevel(10)).toBe('Teman');
    expect(friendLevel(30)).toBe('Teman dekat');
    expect(friendLevel(50)).toBe('Sahabat');
    expect(friendLevel(80)).toBe('Seperti saudara');
  });

  it('duet dengan sahabat dihitung; 5 gol jadi berita, 10 gol jadi momen karier', () => {
    const s = start();
    const q = squadOf(s.world, club.id).find((x) => !x.isUser)!;
    setMate(s.career, q, 'sahabat', 50);
    const duo = { id: q.id, name: 'Sahabat', links: 2 };
    let notes: string[] = [];
    for (let i = 0; i < 5; i++) notes = notes.concat(week(s, [rec({ duo })]));
    const d = s.career.friends!.duos[q.id];
    expect(d.apps).toBe(5);
    expect(d.links).toBe(10);
    expect(notes.filter((n) => n.includes('Duetmu')).length).toBe(2);
    expect((s.career.news ?? []).some((n) => n.title.startsWith('Duet maut'))).toBe(true);
    expect((s.career.moments ?? []).some((m) => m.kind === 'friend' && m.title.includes('10 gol'))).toBe(true);
    // main bersama mempererat persahabatan
    expect(s.career.rel.mates.find((m) => m.playerId === q.id)!.value).toBeGreaterThan(50);
  });

  it('reuni dengan sahabat lama di kubu lawan, sekali per musim', () => {
    const s = start();
    const other = clubs[7];
    const q = squadOf(s.world, other.id)[0];
    setMate(s.career, q, 'sahabat', 40);
    const n1 = week(s, [rec({ opponent: other.name, opponentId: other.id, score: [1, 1] })]);
    expect(n1.some((n) => n.includes('Reuni'))).toBe(true);
    expect((s.career.moments ?? []).some((m) => m.key.startsWith(`reunion:${q.id}`))).toBe(true);
    const n2 = week(s, [rec({ opponent: other.name, opponentId: other.id })]);
    expect(n2.some((n) => n.includes('Reuni'))).toBe(false);
  });

  it('pemain baru datang: bisa disambut jadi sahabat baru', () => {
    let found = false;
    for (let k = 0; k < 12 && !found; k++) {
      const s = start(`NEW${k}`);
      const other = clubs[9];
      const q = squadOf(s.world, other.id).find((x) => !x.isYouth)!;
      const moved: Player = { ...q, contract: { ...q.contract!, clubId: club.id } };
      const after: World = { ...s.world, players: s.world.players.map((x) => (x.id === q.id ? moved : x)) };
      week(s, [], after, s.world);
      const msg = s.career.inbox.find((m) => m.eventId === 'newcomer_welcome');
      if (!msg) continue;
      found = true;
      expect(msg.data?.playerId).toBe(q.id);
      const r = resolveChoice(after, s.career, msg.id, 0);
      const m = r.career.rel.mates.find((x) => x.playerId === q.id);
      expect(m?.tag).toBe('sahabat');
      expect(m!.value).toBeGreaterThanOrEqual(30);
    }
    expect(found).toBe(true);
  });

  it('sahabat dekat yang pensiun mengirim pesan perpisahan', () => {
    const s = start();
    const q = squadOf(s.world, club.id).find((x) => !x.isUser)!;
    setMate(s.career, q, 'sahabat', 55);
    const prev = structuredClone(s.career);
    s.career.rel.mates = s.career.rel.mates.filter((m) => m.playerId !== q.id);
    const gone: World = { ...s.world, players: s.world.players.filter((x) => x.id !== q.id) };
    s.career.week++;
    friendsWeek({ world: gone, prevWorld: s.world, career: s.career, prev, player: s.p, games: [], notes: [] });
    expect(s.career.inbox.some((m) => m.title.includes('gantung sepatu'))).toBe(true);
    expect((s.career.moments ?? []).some((m) => m.key === `friendretire:${q.id}`)).toBe(true);
  });
});
