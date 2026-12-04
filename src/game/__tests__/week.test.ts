import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { advanceWeek, newCareer, pendingChoices, resolveChoice } from '../sim/week';
import { ALL_VISIBLE } from '../data/attributes';
import { initRelations } from '../sim/relations';
import { getAttr } from '../sim/training';
import type { Career, Intensity, World } from '../types';

const w0 = generateWorld({ seed: 'WEEK', activeLeagues: ['IDN1', 'ENG1'] });

function start(seed: string, countryId = 'IDN') {
  const roll = rollCharacter(w0, { countryId }, seed);
  const world: World = { ...w0, players: [...w0.players, roll.player] };
  const career = newCareer(roll, 0, 'test', w0.startDate);
  career.rel = initRelations(world, career, roll.player);
  return { world, career };
}

function run(world: World, career: Career, weeks: number) {
  for (let i = 0; i < weeks; i++) {
    for (const m of pendingChoices(career)) ({ world, career } = resolveChoice(world, career, m.id, 0));
    ({ world, career } = advanceWeek(world, career));
  }
  return { world, career };
}

/**
 * Sama seperti run, tapi memberi jeda ke event loop tiap beberapa minggu. Tes panjang yang memblokir
 * worker terlalu lama membuat vitest gagal dengan "Timeout calling onTaskUpdate" saat mesin CI sibuk,
 * walaupun semua tesnya lulus.
 */
async function runAsync(world: World, career: Career, weeks: number) {
  for (let i = 0; i < weeks; i++) {
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    ({ world, career } = run(world, career, 1));
  }
  return { world, career };
}

const me = (w: World) => w.players.find((p) => p.isUser)!;

describe('minggu demi minggu', () => {
  it('hasilnya sama persis untuk save yang sama (deterministik)', async () => {
    const a = start('DET');
    const r1 = await runAsync(a.world, a.career, 30);
    const r2 = await runAsync(a.world, a.career, 30);
    expect(r2.career).toEqual(r1.career);
    expect(me(r2.world)).toEqual(me(r1.world));
    expect(r2.world.seasons).toEqual(r1.world.seasons);
    // (60 minggu laga dengan match engine: di mesin CI bisa lebih dari 30 detik)
  }, 90_000);

  it('tidak mengubah data lama (aman untuk undo dan React)', () => {
    const a = start('IMM');
    const before = JSON.stringify({ c: a.career, p: me(a.world) });
    run(a.world, a.career, 10);
    expect(JSON.stringify({ c: a.career, p: me(a.world) })).toBe(before);
  });

  it('2 tahun: CA tidak melewati PA, semua nilai tetap di batasnya', async () => {
    for (const seed of ['L1', 'L2']) {
      const a = start(seed, seed === 'L2' ? 'ENG' : 'IDN');
      a.career.plan.intensity = 'berat';
      a.career.plan.focus = 'peran';
      const { world, career } = await runAsync(a.world, a.career, 104);
      const p = me(world);
      expect(career.week).toBe(104);
      expect(p.ca).toBeLessThanOrEqual(p.pa);
      expect(p.ca).toBeGreaterThanOrEqual(me(a.world).ca);
      for (const k of ALL_VISIBLE) {
        const v = getAttr(p, k);
        if (v === undefined) continue;
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(20);
      }
      expect(career.stress).toBeGreaterThanOrEqual(0);
      expect(career.stress).toBeLessThanOrEqual(100);
      expect(career.fitness).toBeGreaterThanOrEqual(0);
      expect(career.fitness).toBeLessThanOrEqual(100);
      expect(Number.isFinite(career.money)).toBe(true);
      // maksimal 60 pesan, ditambah pesan yang masih menunggu jawaban
      expect(career.inbox.length).toBeLessThanOrEqual(60 + pendingChoices(career).length);
      // relasi tetap di -100..100
      const rel = career.rel;
      const vals = [rel.media, ...Object.values(rel.fans), ...rel.mates.map((m) => m.value)];
      if (rel.manager) vals.push(rel.manager.value);
      if (rel.partner) vals.push(rel.partner.value);
      for (const v of vals) expect(Math.abs(v)).toBeLessThanOrEqual(100);
      // sudah ikut pertandingan dan statistik tercatat
      expect(career.matches.length).toBeGreaterThan(20);
      const apps = career.stats.reduce((s, x) => s + x.apps, 0);
      expect(apps).toBeGreaterThanOrEqual(career.matches.filter((m) => m.minutes > 0).length);
      // dua musim liga sudah selesai dan tercatat juaranya
      expect(world.honours.filter((h) => h.leagueId === 'ENG1').length).toBe(2);
    }
  }, 120_000);

  it('latihan berat membuat pemain berkembang lebih cepat daripada ringan', async () => {
    const grow = async (intensity: Intensity) => {
      let total = 0;
      for (const seed of ['G1', 'G2', 'G3', 'G4', 'G5']) {
        const a = start(seed);
        a.career.plan.intensity = intensity;
        a.career.fitness = 100;
        // tanpa cedera supaya adil
        const p = me(a.world);
        p.hidden['Injury Proneness'] = 1;
        const r = await runAsync(a.world, a.career, 26);
        total += me(r.world).ca - p.ca;
      }
      return total;
    };
    expect(await grow('berat')).toBeGreaterThan(await grow('ringan'));
    // 10 x 26 minggu dengan laga match engine: di CI bisa lebih dari 60 detik
  }, 180_000);

  it('tidak bisa lanjut minggu sebelum pesan dijawab', () => {
    let { world, career } = start('EVT');
    let found = false;
    for (let i = 0; i < 80 && !found; i++) {
      ({ world, career } = advanceWeek(world, career));
      found = pendingChoices(career).length > 0;
    }
    expect(found).toBe(true);
    expect(() => advanceWeek(world, career)).toThrow(/menunggu keputusanmu/);
    const m = pendingChoices(career)[0];
    const r = resolveChoice(world, career, m.id, 1);
    const answered = r.career.inbox.find((x) => x.id === m.id)!;
    expect(answered.chosen).toBe(1);
    expect(pendingChoices(r.career).length).toBe(pendingChoices(career).length - 1);
  });
});
