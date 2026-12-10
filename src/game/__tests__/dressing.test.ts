import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { advanceWeek, newCareer, resolveChoice } from '../sim/week';
import { initRelations } from '../sim/relations';
import { dressingWeek, hierarchy, myArmband, talkOptions, talkToManager } from '../sim/dressing';
import { addDays } from '../date';
import type { Career, MatchRecord, World } from '../types';

const w0 = generateWorld({ seed: 'DRS', activeLeagues: ['IDN1'] });
const club = w0.clubs.find((c) => c.realRef === 'Persib')!;

function start(seed: string, o: { leader: boolean; ca?: number; role?: 'Inti' | 'Pelapis' }) {
  const roll = rollCharacter(w0, { countryId: 'IDN', position: 'MC' }, seed);
  const p = roll.player;
  p.isYouth = false;
  const lvl = Math.round((o.ca ?? 140) / 9.5);
  for (const g of [p.technical, p.mental, p.physical] as Record<string, number>[]) for (const k of Object.keys(g)) g[k] = lvl;
  p.ca = o.ca ?? 140;
  p.contract = { clubId: club.id, wagePerWeek: 800, expires: '2029-06-30', role: o.role ?? 'Inti' };
  if (o.leader) {
    p.mental.Leadership = 20;
    p.personality.Professionalism = 18;
    p.reputation.home = 70;
    p.birthDate = `${Number(w0.startDate.slice(0, 4)) - 30}-03-01`;
  }
  const world: World = { ...w0, players: [...w0.players, p] };
  const career: Career = newCareer(roll, 0, 'test', w0.startDate);
  career.teamLabel = club.name;
  career.history = [{ clubId: club.id, team: club.name, from: w0.startDate, kind: 'Senior' }];
  career.joined = o.leader ? addDays(w0.startDate, -3 * 365) : w0.startDate;
  career.rel = initRelations(world, career, p);
  return { world, career, p };
}

function games(n: number, status: MatchRecord['status'], from: string): MatchRecord[] {
  return Array.from({ length: n }, (_, i) => ({
    date: addDays(from, 7 * (n - i)),
    comp: 'Liga',
    season: '2026/27',
    team: club.name,
    opponent: 'Lawan',
    home: true,
    score: [1, 1],
    status,
    minutes: status === 'Inti' ? 90 : 0,
    goals: 0,
    assists: 0,
  })) as MatchRecord[];
}

describe('ruang ganti: hierarki, kapten, dan obrolan dengan manajer', () => {
  it('veteran berpengaruh ada di puncak hierarki dan ditunjuk jadi kapten', () => {
    let { world, career } = start('DRS-A', { leader: true });
    const list = hierarchy(world, career, club.id);
    expect(list.length).toBeGreaterThan(15);
    const me = list.findIndex((x) => x.player.isUser);
    expect(me).toBeLessThanOrEqual(2);
    ({ world, career } = advanceWeek(world, career));
    expect(career.captaincy?.clubId).toBe(club.id);
    const p = world.players.find((x) => x.isUser)!;
    expect(myArmband(career, p)).toBe('C');
    expect(career.inbox.some((m) => m.title.startsWith('Kamu kapten'))).toBe(true);
  });

  it('pemain muda biasa tidak jadi kapten, dan tidak bisa minta ban kapten', () => {
    let { world, career } = start('DRS-B', { leader: false, ca: 90, role: 'Pelapis' });
    ({ world, career } = advanceWeek(world, career));
    const p = world.players.find((x) => x.isUser)!;
    expect(career.captaincy).toBeDefined();
    expect(myArmband(career, p)).toBeNull();
    const opt = talkOptions(world, career, p).find((o) => o.id === 'kapten')!;
    expect(opt.ok).toBe(false);
  });

  it('obrolan: pendapat manajer, satu obrolan per minggu', () => {
    const { world, career } = start('DRS-C', { leader: false });
    const r = talkToManager(world, career, 'saran');
    expect(r.text).toMatch(/Kekuatanmu/);
    expect(r.career.talkLog?.[0].topic).toBe('saran');
    const again = talkToManager(r.world, r.career, 'menit');
    expect(again.career).toBe(r.career);
    expect(again.text).toMatch(/minggu ini/);
  });

  it('minta status: dengan performa bagus status bisa naik, dan tidak bisa diminta lagi segera', () => {
    let promoted = 0;
    for (let i = 0; i < 12; i++) {
      const { world, career } = start(`DRS-S${i}`, { leader: false, role: 'Pelapis' });
      const s = world.seasons[club.leagueId];
      career.matches = games(10, 'Inti', addDays(career.currentDate, -80)).map((m) => ({ ...m, season: s.label, rating: 7.6 }));
      career.rel.manager!.value = 40;
      const r = talkToManager(world, career, 'status');
      if (r.world.players.find((x) => x.isUser)!.contract!.role === 'Rotasi') promoted++;
      expect(talkOptions(r.world, r.career, r.world.players.find((x) => x.isUser)!).find((o) => o.id === 'status')!.ok).toBe(false);
    }
    expect(promoted).toBeGreaterThan(5);
  });

  it('janji manajer ditagih: kalau tidak ditepati muncul pesan dengan pilihan', () => {
    const { world, career, p } = start('DRS-D', { leader: false });
    const from = addDays(career.currentDate, -50);
    career.mgrPromise = { kind: 'starts', date: from, until: career.currentDate, clubId: club.id, label: 'Jadi starter di setidaknya separuh laga liga' };
    career.matches = games(6, 'Cadangan', from);
    const notes: string[] = [];
    dressingWeek({ world, career, player: p, notes });
    expect(career.mgrPromise).toBeUndefined();
    const msg = career.inbox.find((m) => m.eventId === 'mgr_promise_broken')!;
    expect(msg.choices?.length).toBe(4);
    const stress = career.stress;
    const r = resolveChoice(world, career, msg.id, 3);
    expect(r.career.stress).toBeGreaterThan(stress);
  });

  it('kapten yang jarang jadi starter kehilangan ban kaptennya', () => {
    let { world, career } = start('DRS-E', { leader: true });
    ({ world, career } = advanceWeek(world, career));
    const p = world.players.find((x) => x.isUser)!;
    expect(myArmband(career, p)).toBe('C');
    career.captaincy!.since = addDays(career.currentDate, -70);
    career.matches = games(8, 'Cadangan', career.captaincy!.since);
    dressingWeek({ world, career, player: p, notes: [] });
    expect(myArmband(career, p)).toBeNull();
    expect(career.inbox.some((m) => m.title === 'Ban kapten dicopot')).toBe(true);
  });
});
