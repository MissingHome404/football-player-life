import { describe, it, expect } from 'vitest';
import { generateWorld } from '../gen/world';
import { rollCharacter } from '../gen/character';
import { newCareer, resolveChoice } from '../sim/week';
import { replacePlayer } from '../sim/season';
import { initRelations } from '../sim/relations';
import { acceptOffer, makeOffer } from '../sim/transfer';
import { deadlineWeek, deadlineWeekly, medicalCheck } from '../sim/deadline';
import { Rng } from '../rng';
import type { Career, Player, World } from '../types';

const w0 = generateWorld({ seed: 'DEADLINE', activeLeagues: ['ENG1'] });
const eng = w0.clubs.filter((c) => c.countryId === 'ENG').sort((a, b) => a.reputation - b.reputation);

function setup(seed = 'D') {
  const roll = rollCharacter(w0, { countryId: 'ENG', position: 'ST' }, seed);
  let world: World = { ...w0, players: [...w0.players, roll.player] };
  const career: Career = newCareer(roll, 0, 'deadline', '2026-08-26');
  const small = eng[2];
  const p: Player = structuredClone(roll.player);
  p.birthDate = '2003-03-01';
  p.ca = 130;
  p.isYouth = false;
  p.reputation = { home: 35, world: 12 };
  p.contract = { clubId: small.id, wagePerWeek: 900, expires: '2030-06-30', role: 'Inti' };
  world = replacePlayer(world, p);
  career.rel = initRelations(world, career, p);
  career.teamLabel = small.name;
  return { world, career, p, small };
}

describe('hari terakhir bursa transfer', () => {
  it('mengenali minggu terakhir bursa musim panas dan Januari', () => {
    expect(deadlineWeek('2026-08-26')).toBe('2026-08-31');
    expect(deadlineWeek('2026-08-19')).toBeNull();
    expect(deadlineWeek('2027-01-27')).toBe('2027-01-31');
    expect(deadlineWeek('2026-10-01')).toBeNull();
  });

  it('tawaran hangus saat bursa tutup, kadang datang tawaran panik, lalu rangkuman setelah tutup', () => {
    let late = 0;
    for (let k = 0; k < 30; k++) {
      const s = setup(`D${k}`);
      s.career.listed = true;
      const big = eng[eng.length - 3];
      const o = makeOffer(s.world, s.career, s.p, big, 'transfer', 'Rotasi', new Rng('o'));
      o.expires = '2026-09-09';
      s.career.offers.push(o);
      deadlineWeekly({ world: s.world, career: s.career, player: s.p, notes: [] });
      expect(s.career.offers.find((x) => x.id === o.id)!.expires).toBe('2026-08-31');
      expect(s.career.deadline?.until).toBe('2026-08-31');
      const lateOffer = s.career.offers.find((x) => x.late);
      if (lateOffer) {
        late++;
        expect(lateOffer.expires).toBe('2026-08-31');
        expect(s.career.inbox[0].title).toMatch(/menit terakhir/);
      }
      // minggu berikutnya: bursa tutup, kamu bertahan
      s.career.currentDate = '2026-09-02';
      deadlineWeekly({ world: s.world, career: s.career, player: s.p, notes: [] });
      expect(s.career.deadline).toBeUndefined();
      expect((s.career.news ?? []).some((n) => n.title.includes('bertahan'))).toBe(true);
    }
    expect(late).toBeGreaterThan(3);
  });

  it('tes medis: sehat selalu lulus; sedang cedera panjang bisa batal', () => {
    const s = setup();
    for (let i = 0; i < 20; i++) expect(medicalCheck(s.career, s.p, new Rng(`m${i}`))).toBe('ok');
    s.career.injury = { name: 'Cedera lutut ringan', weeksLeft: 6, weeks: 6, part: 'lutut', severity: 'sedang' };
    const res = new Set<string>();
    for (let i = 0; i < 80; i++) res.add(medicalCheck(s.career, s.p, new Rng(`m${i}`)));
    expect(res.has('fail')).toBe(true);
    expect(res.has('renego')).toBe(true);
  });
});

describe('presentasi pemain baru', () => {
  it('pindah klub: presentasi di stadion; cium logo lalu cepat pergi membuat fans lama marah', () => {
    const s = setup('U');
    s.career.currentDate = '2026-07-10';
    const mid = eng[Math.floor(eng.length / 2)];
    const o = makeOffer(s.world, s.career, s.p, mid, 'transfer', 'Inti', new Rng('u'));
    s.career.offers.push(o);
    let r = acceptOffer(s.world, s.career, o.id);
    expect(r.world.players.find((x) => x.isUser)!.contract!.clubId).toBe(mid.id);
    const msg = r.career.inbox.find((m) => m.eventId === 'unveil')!;
    expect(msg).toBeDefined();
    expect(Number(msg.data!.crowd)).toBeGreaterThan(0);
    expect((r.career.moments ?? []).some((m) => m.key.startsWith(`unveil:${mid.id}`))).toBe(true);
    expect(r.career.inbox.find((m) => m.title.startsWith('Resmi bergabung'))!.body).toMatch(/Tes medis lulus/);
    const before = r.career.rel.fans[mid.id] ?? 0;
    const k = resolveChoice(r.world, r.career, msg.id, 0);
    expect(k.career.badgeKiss?.clubId).toBe(mid.id);
    expect(k.career.rel.fans[mid.id]).toBeGreaterThan(before);
    // pergi lagi setelah empat bulan
    const c2 = structuredClone(k.career);
    c2.currentDate = '2026-11-10';
    c2.signed = '2025-01-01';
    const p2 = k.world.players.find((x) => x.isUser)!;
    const big = eng[eng.length - 2];
    const o2 = makeOffer(k.world, c2, p2, big, 'transfer', 'Rotasi', new Rng('u2'));
    c2.offers = [o2];
    r = acceptOffer(k.world, c2, o2.id);
    expect(r.career.badgeKiss).toBeUndefined();
    expect(r.career.inbox.some((m) => m.title === 'Fans lama merasa dikhianati')).toBe(true);
    expect(r.career.rel.fans[mid.id]).toBeLessThan(k.career.rel.fans[mid.id] - 12);
  });

  it('gagal tes medis: transfer batal dan tawaran hilang', () => {
    let failed = false;
    for (let i = 0; i < 40 && !failed; i++) {
      const s = setup(`M${i}`);
      s.career.currentDate = '2026-07-10';
      s.career.injury = { name: 'Robek ligamen lutut (ACL)', weeksLeft: 10, weeks: 30, part: 'lutut', severity: 'berat' };
      const mid = eng[Math.floor(eng.length / 2)];
      const o = makeOffer(s.world, s.career, s.p, mid, 'transfer', 'Inti', new Rng(`f${i}`));
      o.id = `${o.id}-${i}`;
      s.career.offers.push(o);
      const r = acceptOffer(s.world, s.career, o.id);
      if (r.career.inbox[0]?.title.includes('batal')) {
        failed = true;
        expect(r.world.players.find((x) => x.isUser)!.contract!.clubId).toBe(s.small.id);
        expect(r.career.offers.some((x) => x.id === o.id)).toBe(false);
      }
    }
    expect(failed).toBe(true);
  });
});
