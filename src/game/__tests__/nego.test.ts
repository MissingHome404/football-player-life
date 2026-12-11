import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { acceptOffer, contractWeek, makeOffer } from '../sim/transfer';
import { MAX_ROUNDS, negotiate, startNego } from '../sim/nego';
import { AGENT_STYLES, agentCandidates, agentWeek, hireAgent } from '../sim/agent';
import { makeCtx } from '../sim/events';
import { addDays } from '../date';
import { Rng } from '../rng';
import type { Career, Player, World } from '../types';

const w0 = generateWorld({ seed: 'NEGO', activeLeagues: ['ENG1'] });

function setup(extra: Partial<NonNullable<Player['contract']>> = {}): { world: World; career: Career; p: Player } {
  const roll = rollCharacter(w0, { countryId: 'ENG' }, 'N');
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career = newCareer(roll, 0, 'nego', w0.startDate);
  const small = world.clubs.filter((c) => c.countryId === 'ENG').sort((a, b) => a.reputation - b.reputation)[0];
  const p: Player = structuredClone(roll.player);
  p.birthDate = '2004-03-01';
  p.ca = 135;
  p.isYouth = false;
  p.reputation = { home: 40, world: 10 };
  p.contract = { clubId: small.id, wagePerWeek: 800, expires: '2030-06-30', role: 'Inti', ...extra };
  world = replacePlayer(world, p);
  career.joined = '2025-07-01';
  return { world, career, p };
}

function weeks(world: World, career: Career, p: Player, n: number, label: string) {
  for (let i = 0; i < n && !career.offers.length; i++) {
    career.currentDate = addDays(career.currentDate, 7);
    career.week++;
    contractWeek(world, career, p, new Rng(`${label}:${i}`));
  }
}

/** Tawaran transfer dari klub besar Inggris (tanpa menunggu bursa) */
function bigOffer(world: World, career: Career, p: Player) {
  const big = world.clubs.filter((c) => c.countryId === 'ENG').sort((a, b) => b.reputation - a.reputation)[3];
  const o = makeOffer(world, career, p, big, 'transfer', 'Rotasi', new Rng('offer'));
  career.offers.push(o);
  return o;
}

describe('negosiasi kontrak beberapa ronde', () => {
  it('permintaan di dalam ruang tawar klub langsung disetujui', () => {
    const { world, career, p } = setup();
    const o = bigOffer(world, career, p);
    const n0 = startNego(world, career, o, p);
    const ask = Math.max(0.01, Math.floor(n0.flex * 100) / 100 - 0.01);
    const r = negotiate(world, career, o.id, { wage: ask });
    expect(r.outcome).toBe('deal');
    const o2 = r.career.offers.find((x) => x.id === o.id)!;
    expect(o2.wage).toBeGreaterThan(o.wage);
    expect(o2.nego!.round).toBe(1);
    expect(o2.nego!.patience).toBeLessThan(100);
    // data lama tidak berubah
    expect(career.offers[0].nego).toBeUndefined();
  });

  it('tuntutan berlebihan menguras kesabaran: klub mundur atau bilang final', () => {
    const { world, career, p } = setup();
    const o = bigOffer(world, career, p);
    let c = career;
    let walked = false;
    for (let i = 0; i < MAX_ROUNDS + 2; i++) {
      const r = negotiate(world, c, o.id, { wage: 0.35, role: true, release: true, loyalty: true, raise: true });
      if (r.outcome === 'none') break;
      c = r.career;
      if (r.outcome === 'walk') {
        walked = true;
        break;
      }
    }
    const left = c.offers.find((x) => x.id === o.id);
    expect(walked || left!.nego!.final).toBe(true);
    if (left) expect(left.nego!.round).toBeLessThanOrEqual(MAX_ROUNDS);
  });

  it('klausul masuk ke kontrak; gaji naik tiap 1 Juli; bonus loyalitas cair saat perpanjangan', () => {
    const { world, career, p } = setup();
    const o = bigOffer(world, career, p);
    o.clauses = { release: 5_000_000, raise: 0.05, loyalty: 20_000 };
    const r = acceptOffer(world, career, o.id);
    const me = r.world.players.find((x) => x.id === p.id)!;
    expect(me.contract!.releaseClause).toBe(5_000_000);
    expect(me.contract!.raise).toBe(0.05);
    expect(me.contract!.loyalty).toBe(20_000);
    const wage = me.contract!.wagePerWeek;

    // musim kontrak berikutnya: gaji naik 5%
    const c = structuredClone(r.career);
    const p2 = structuredClone(me);
    c.currentDate = `${Number(c.currentDate.slice(0, 4)) + 1}-07-03`;
    c.week += 52;
    contractWeek(r.world, c, p2, new Rng('raise'));
    expect(p2.contract!.wagePerWeek).toBe(Math.round((wage * 1.05) / 10) * 10);
    // tidak naik dua kali di musim yang sama
    c.currentDate = addDays(c.currentDate, 7);
    contractWeek(r.world, c, p2, new Rng('raise2'));
    expect(p2.contract!.wagePerWeek).toBe(Math.round((wage * 1.05) / 10) * 10);

    // perpanjangan di klub yang sama: bonus loyalitas kontrak lama cair
    const w2 = replacePlayer(r.world, p2);
    const club = w2.clubs.find((k) => k.id === p2.contract!.clubId)!;
    const ren = makeOffer(w2, c, p2, club, 'perpanjangan', 'Inti', new Rng('ren'));
    c.offers = [ren];
    const before = c.money;
    const r2 = acceptOffer(w2, c, ren.id);
    expect(r2.career.money - before).toBeGreaterThanOrEqual(20_000 * (1 - (c.agent?.fee ?? 0)) - 1);
    expect(r2.career.inbox.some((m) => m.title === 'Bonus loyalitas cair')).toBe(true);
  });

  it('klausul pelepasan: klub yang sanggup membayar tidak bisa ditolak', () => {
    const { world, career, p } = setup({ releaseClause: 3_000_000 });
    weeks(world, career, p, 12, 'clause');
    const o = career.offers.find((x) => x.type === 'transfer');
    expect(o).toBeDefined();
    expect(o!.viaClause).toBe(true);
    expect(o!.fee).toBe(3_000_000);
    expect(career.inbox.some((m) => m.eventId === 'bid_refused')).toBe(false);
  });

  it('pemain inti tanpa klausul: klub kadang menolak tawaran, pemain bisa minta dijual', () => {
    let found: { world: World; career: Career } | null = null;
    for (let s = 0; s < 12 && !found; s++) {
      const { world, career, p } = setup();
      weeks(world, career, p, 12, `ref${s}`);
      if (career.inbox.some((m) => m.eventId === 'bid_refused')) found = { world: replacePlayer(world, p), career };
    }
    expect(found).not.toBeNull();
    const { world, career } = found!;
    const msg = career.inbox.find((m) => m.eventId === 'bid_refused')!;
    expect(career.news?.some((n) => n.title.includes('tolak tawaran'))).toBe(true);
    const r = resolveChoice(world, career, msg.id, 2);
    expect(r.career.listed).toBe(true);
  });
});

describe('agent dengan kepribadian', () => {
  it('tiga calon per tingkat dengan gaya berbeda, tetap sama dalam dua bulan', () => {
    const { career, p } = setup();
    const a = agentCandidates(career, p, 'regional');
    const b = agentCandidates({ ...career, week: career.week + 1 }, p, 'regional');
    expect(a).toHaveLength(3);
    expect(new Set(a.map((x) => x.style)).size).toBe(3);
    for (const x of a) expect(AGENT_STYLES).toContain(x.style);
    expect(b.map((x) => x.name)).toEqual(a.map((x) => x.name));
    const rakus = a.find((x) => x.style === 'rakus');
    const setia = a.find((x) => x.style === 'setia');
    if (rakus && setia) expect(rakus.fee).toBeGreaterThan(setia.fee);
  });

  it('agent jago menaikkan ruang tawar; hubungan hancur membuat agent mundur', () => {
    const { world, career, p } = setup();
    const o = bigOffer(world, career, p);
    const none = startNego(world, career, o, p).flex;
    const good = hireAgent(career, { tier: 'super', name: 'Agen Uji', fee: 0.12, since: career.currentDate, style: 'agresif', skill: 18 });
    expect(startNego(world, good, o, p).flex).toBeGreaterThan(none);

    const bad = structuredClone(good);
    bad.agent!.trust = 5;
    const notes: string[] = [];
    agentWeek({ world, career: bad, player: p, notes, ctx: makeCtx(world, bad, p, new Rng('x')) });
    expect(bad.agent).toBeNull();
    expect(bad.inbox[0].title).toBe('Agentmu mundur');
  });
});
