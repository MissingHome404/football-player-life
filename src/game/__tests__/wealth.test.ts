import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { applyLife, lifeCosts } from '../sim/life';
import { familyWeek } from '../sim/family';
import { heirChild, heirGap, heirKind } from '../sim/dynasty';
import { homePrice, homeValue, netWorth, parentsHomePrice, stockValue, wealthWeek } from '../sim/wealth';
import { econOf } from '../sim/economy';
import { addDays } from '../date';
import type { Career, Player, World } from '../types';

const w = generateWorld({ seed: 'WEALTH', activeLeagues: ['ENG1'] });
const club = w.clubs.find((c) => c.leagueId === 'ENG1')!;

function start(seed = 'W') {
  const roll = rollCharacter(w, { countryId: 'ENG', position: 'ST' }, seed);
  const p: Player = { ...roll.player, isYouth: false, birthDate: '2003-01-01', contract: { clubId: club.id, wagePerWeek: 30000, expires: '2032-06-30', role: 'Inti' } };
  const world: World = { ...w, players: [...w.players, p] };
  const career: Career = newCareer({ ...roll, player: p }, 0, 'wealth', w.startDate);
  return { world, career, p, econ: econOf(p.nationalityId) };
}

describe('rumah, investasi, bisnis', () => {
  it('membeli rumah menghapus sewa (tinggal perawatan) dan bisa dijual lagi', () => {
    const s = start();
    s.career.money = 5_000_000;
    const rent = lifeCosts({ ...s.career, life: { ...s.career.life, house: 'rumah' } }, s.econ);
    const price = homePrice('rumah', s.econ);
    let r = applyLife(s.world, s.career, { op: 'buyHome', id: 'rumah' });
    expect(r.career.life.home?.id).toBe('rumah');
    expect(r.career.life.house).toBe('rumah');
    expect(r.career.money).toBeCloseTo(5_000_000 - price, 0);
    const own = lifeCosts(r.career, s.econ);
    expect(JSON.stringify(own)).not.toBe(JSON.stringify(rent));
    expect((r.career.moments ?? []).some((m) => m.title.startsWith('Membeli rumah pertama'))).toBe(true);
    // net worth ikut menghitung rumah
    expect(netWorth(r.career)).toBeGreaterThan(r.career.money + r.career.life.savings);
    const before = r.career.money;
    r = applyLife(r.world, r.career, { op: 'sellHome' });
    expect(r.career.life.home).toBeUndefined();
    expect(r.career.money).toBeCloseTo(before + homeValue({ ...s.career.life, home: { id: 'rumah', price, bought: '', idx: 100 } }) * 0.97, -1);
  });

  it('uang kurang: tidak bisa membeli rumah atau rumah orang tua', () => {
    const s = start();
    s.career.money = 1000;
    const r = applyLife(s.world, s.career, { op: 'buyHome', id: 'mewah' });
    expect(r.career.life.home).toBeUndefined();
    const r2 = applyLife(s.world, s.career, { op: 'parentsHome' });
    expect(r2.career.life.parentsHome).toBeUndefined();
    s.career.money = parentsHomePrice(s.econ) + 10;
    const sup = s.career.family.support;
    const r3 = applyLife(s.world, s.career, { op: 'parentsHome' });
    expect(r3.career.life.parentsHome).toBe(s.career.currentDate);
    expect(r3.career.family.support).toBeGreaterThan(sup);
  });

  it('reksa dana mengikuti indeks pasar; pasar bergerak tiap minggu dan riwayatnya 52 minggu', () => {
    const s = start();
    s.career.money = 200_000;
    let r = applyLife(s.world, s.career, { op: 'invest', amount: 100_000 });
    const c = r.career;
    expect(c.life.invest?.cost).toBe(100_000);
    expect(stockValue(c.life)).toBeCloseTo(99_500, 0); // biaya 0,5%
    const notes: string[] = [];
    let date = c.currentDate;
    for (let i = 0; i < 260; i++) {
      date = addDays(date, 7);
      c.currentDate = date;
      wealthWeek(c, 0, notes);
    }
    expect(c.life.market!.hist!.length).toBe(52);
    expect(c.life.market!.stock).toBeGreaterThan(30);
    expect(c.life.market!.prop).toBeGreaterThan(90);
    const v = stockValue(c.life);
    expect(v).toBeCloseTo((c.life.invest!.units * c.life.market!.stock), 3);
    r = applyLife(r.world, c, { op: 'divest', amount: v / 2 });
    expect(stockValue(r.career.life)).toBeCloseTo(v / 2, -1);
    r = applyLife(r.world, r.career, { op: 'divest', amount: Infinity });
    expect(r.career.life.invest).toBeUndefined();
  });

  it('bisnis: modal keluar, dividen masuk selama sehat, bisa dijual atau bangkrut', () => {
    const s = start();
    s.career.money = 1_000_000;
    const r = applyLife(s.world, s.career, { op: 'biz', kind: 'kafe', name: 'Kafe Tes' });
    const c = r.career;
    expect(c.life.biz?.name).toBe('Kafe Tes');
    expect(c.money).toBeLessThan(1_000_000);
    const notes: string[] = [];
    for (let i = 0; i < 156 && !c.life.biz!.closed; i++) {
      c.currentDate = addDays(c.currentDate, 7);
      wealthWeek(c, 0, notes);
    }
    const b = c.life.biz!;
    expect((b.earned ?? 0) > 0 || !!b.closed).toBe(true);
    if (!b.closed) {
      const r2 = applyLife(r.world, c, { op: 'bizClose' });
      expect(r2.career.life.biz?.closed).toBeTruthy();
    }
  });
});

describe('keluarga', () => {
  it('menikah: kabar kehamilan, kelahiran, anak laki-laki jadi pewaris', () => {
    const s = start('FAM');
    const c = s.career;
    c.rel.partner = { name: 'Emma', since: '2020-01-01', value: 70, stage: 'menikah', stageSince: '2021-01-01' };
    const notes: string[] = [];
    let births = 0;
    for (let i = 0; i < 1200 && (c.life.children ?? []).length < 3; i++) {
      c.currentDate = addDays(c.currentDate, 7);
      c.week++;
      const had = (c.life.children ?? []).length;
      familyWeek({ world: s.world, career: c, player: s.p, notes });
      if ((c.life.children ?? []).length > had) births++;
    }
    expect(births).toBe(3);
    const kids = c.life.children!;
    // jeda minimal antar anak
    for (let i = 1; i < kids.length; i++) expect(kids[i].born > addDays(kids[i - 1].born, 7 * 59)).toBe(true);
    const msg = c.inbox.find((m) => m.eventId === 'baby')!;
    expect(msg.choices?.length).toBe(3);
    const res = resolveChoice(s.world, c, msg.id, 0);
    expect(res.career.inbox.find((m) => m.id === msg.id)?.chosen).toBe(0);
    expect(heirKind(c)).toBe('anak');
    const son = heirChild(c);
    if (son) {
      c.retired = { date: addDays(son.born, 365 * 6 + 2), age: 35 } as Career['retired'];
      expect(heirGap(c)).toBe(9);
    }
  });
});
