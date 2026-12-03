import { describe, expect, it } from 'vitest';
import {
  CHART_COL,
  CHART_RTP,
  CHART_STEPS,
  cellMult,
  epochPath,
  gridMults,
  hitTick,
  rowOf,
  stepFor,
} from '@lootgifts/shared/chart';

describe('chart', () => {
  it('step weights cover exactly 1000 rolls', () => {
    expect(CHART_STEPS.reduce((a, [, w]) => a + w, 0)).toBe(1000);
    expect(stepFor(0)).toBe(-6);
    expect(stepFor(999)).toBe(6);
  });

  it('paths are fixed by the seed', async () => {
    const a = await epochPath('seed', 3, 10_000);
    const b = await epochPath('seed', 3, 10_000);
    expect([...a]).toEqual([...b]);
    expect([...(await epochPath('other', 3, 10_000))]).not.toEqual([...a]);
  });

  it('grid multipliers match single cells', () => {
    const grid = gridMults(80, 10_003, rowOf(10_003) - 12, rowOf(10_003) + 12);
    expect(grid.length).toBe(5);
    for (const { col, mults } of grid) {
      mults.forEach((m, i) => expect(m).toBe(cellMult(80, 10_003, col, rowOf(10_003) - 12 + i)));
    }
    expect(cellMult(80, 10_003, 10, 2500)).toBe(0); // the column of the published tick is closed
  });

  it('returns about 94% on simulated walks', () => {
    // Monte Carlo over the same walk: every open cell's payout averages to the RTP.
    let rnd = 12345;
    const rand = () => ((rnd = (rnd * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pub = 0;
    const price = 10_001;
    const cells = gridMults(pub, price, rowOf(price) - 6, rowOf(price) + 6).flatMap(({ col, mults }) =>
      mults.map((m, i) => ({ col, row: rowOf(price) - 6 + i, m })).filter((c) => c.m > 0),
    );
    const runs = 40_000;
    let staked = 0;
    let paid = 0;
    for (let k = 0; k < runs; k++) {
      const path = new Map<number, number>();
      let p = price;
      for (let t = 1; t <= 6 * CHART_COL; t++) {
        p += stepFor(Math.floor(rand() * 1000));
        path.set(t, p);
      }
      for (const c of cells) {
        staked += 100;
        if (hitTick(c.col, c.row, (t) => path.get(t), 1e9) !== null) paid += c.m;
      }
    }
    const rtp = paid / staked;
    expect(rtp).toBeGreaterThan(CHART_RTP - 0.015);
    expect(rtp).toBeLessThan(CHART_RTP + 0.01);
  });
});
