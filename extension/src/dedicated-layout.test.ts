import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedicatedBounds, dedicatedGrid, dedicatedTile, tileCoverage, type Rect } from './dedicated-layout.js';

function stubDisplays(displays: Array<{ isPrimary: boolean; isEnabled?: boolean; workArea: Rect }>) {
  vi.stubGlobal('chrome', {
    system: {
      display: {
        getInfo: vi.fn(async () => displays),
      },
    },
  });
}

describe('dedicated-layout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes exact union tile coverage without double-counting stacked windows', () => {
    const tile: Rect = { left: 3024, top: 979, width: 1512, height: 934 };
    const shiftedLeft: Rect = { left: 1736, top: 979, width: 1512, height: 934 };
    // 224px bleed into tile 1 regardless of how many windows stack at x=1736.
    const single = tileCoverage(tile, [shiftedLeft]);
    const quadrupled = tileCoverage(tile, [shiftedLeft, shiftedLeft, shiftedLeft, shiftedLeft]);
    expect(single).toBeCloseTo(224 / 1512, 6);
    expect(quadrupled).toBeCloseTo(224 / 1512, 6);

    // Two disjoint windows covering 45% + 45% of a tile sum to 90% coverage.
    const leftHalf: Rect = { left: 3024, top: 979, width: 680, height: 934 };
    const rightHalf: Rect = { left: 3856, top: 979, width: 680, height: 934 };
    expect(tileCoverage(tile, [leftHalf, rightHalf])).toBeCloseTo(1360 / 1512, 6);
  });

  it('avoids stacking when macOS Stage Manager shifts left-column windows right by 224px', async () => {
    const primary = { isPrimary: true, workArea: { left: 0, top: 30, width: 1512, height: 919 } };
    const secondary = { isPrimary: false, workArea: { left: 1512, top: 979, width: 3024, height: 1868 } };
    stubDisplays([primary, secondary]);

    // Simulate macOS Stage Manager shifting left-column (left=1512) windows to left=1736.
    const stageManagerClamp = (r: Rect): Rect => (r.left === 1512 ? { ...r, left: 1736 } : r);
    const occupied: Rect[] = [{ left: 213, top: 30, width: 1280, height: 900 }];
    const placed: Rect[] = [];

    for (let i = 0; i < 4; i++) {
      const next = await dedicatedBounds(occupied);
      expect(next).toBeDefined();
      placed.push(next!);
      occupied.push(stageManagerClamp(next!));
    }

    // All 4 tiles of secondary display are used (none duplicate tile 0, none spill to primary).
    expect(placed).toEqual([
      { left: 1512, top: 979, width: 1512, height: 934 },  // tile 0 (0% covered)
      { left: 1512, top: 1913, width: 1512, height: 934 }, // tile 2 (0% covered, avoids 14.8% bleed on tile 1)
      { left: 3024, top: 979, width: 1512, height: 934 },  // tile 1 (14.8% covered)
      { left: 3024, top: 1913, width: 1512, height: 934 }, // tile 3 (14.8% covered)
    ]);
  });

  it('skips tile 0 when a pre-existing non-dedicated window sits at the Stage-Manager-shifted slot', async () => {
    const primary = { isPrimary: true, workArea: { left: 0, top: 30, width: 1512, height: 919 } };
    const secondary = { isPrimary: false, workArea: { left: 1512, top: 979, width: 3024, height: 1868 } };
    stubDisplays([primary, secondary]);

    // Existing stray Chrome window at (1736, 979, 1512, 934) on OpenCLI-1
    const existing: Rect[] = [{ left: 1736, top: 979, width: 1512, height: 934 }];
    const first = await dedicatedBounds(existing);
    expect(first).toEqual({ left: 1512, top: 1913, width: 1512, height: 934 });
  });

  it('preserves row-major order when there is no OS clamping', async () => {
    const secondary = { isPrimary: false, workArea: { left: 1512, top: 979, width: 3024, height: 1868 } };
    stubDisplays([secondary]);

    const occupied: Rect[] = [];
    const placed: Rect[] = [];
    for (let i = 0; i < 4; i++) {
      const next = await dedicatedBounds(occupied);
      placed.push(next!);
      occupied.push(next!);
    }

    expect(placed).toEqual([
      dedicatedTile(secondary.workArea, 0),
      dedicatedTile(secondary.workArea, 1),
      dedicatedTile(secondary.workArea, 2),
      dedicatedTile(secondary.workArea, 3),
    ]);
  });

  it('cascades on non-primary display instead of spilling onto primary when full', async () => {
    const primary = { isPrimary: true, workArea: { left: 0, top: 30, width: 1512, height: 919 } };
    const secondary = { isPrimary: false, workArea: { left: 1512, top: 979, width: 3024, height: 1868 } };
    stubDisplays([primary, secondary]);

    const grid = dedicatedGrid(secondary.workArea);
    const fullSecondary = Array.from({ length: grid.cols * grid.rows }, (_, i) => dedicatedTile(secondary.workArea, i));
    const fifth = await dedicatedBounds(fullSecondary);
    expect(fifth).toBeDefined();
    expect(fifth!.left).toBeGreaterThanOrEqual(secondary.workArea.left);
    expect(fifth!.top).toBeGreaterThan(secondary.workArea.top);
  });

  it('uses primary display when no non-primary display exists', async () => {
    const primary = { isPrimary: true, workArea: { left: 0, top: 30, width: 2560, height: 1410 } };
    stubDisplays([primary]);

    const first = await dedicatedBounds([]);
    expect(first).toEqual({ left: 0, top: 30, width: 1280, height: 705 });
  });

  it('ignores disabled secondary displays and falls back to primary', async () => {
    const primary = { isPrimary: true, isEnabled: true, workArea: { left: 0, top: 30, width: 1512, height: 919 } };
    const disabled = { isPrimary: false, isEnabled: false, workArea: { left: 1512, top: 979, width: 3024, height: 1868 } };
    stubDisplays([primary, disabled]);

    const first = await dedicatedBounds([]);
    expect(first).toEqual(primary.workArea);
  });

  it('cascades with non-zero offset on a 1x1 display when occupied', async () => {
    const primary = { isPrimary: true, workArea: { left: 0, top: 30, width: 1512, height: 919 } };
    stubDisplays([primary]);

    const next = await dedicatedBounds([primary.workArea]);
    expect(next).toBeDefined();
    expect(next!.left).toBeGreaterThan(primary.workArea.left);
    expect(next!.top).toBeGreaterThan(primary.workArea.top);
    expect(next!.left + next!.width).toBeLessThanOrEqual(primary.workArea.left + primary.workArea.width);
    expect(next!.top + next!.height).toBeLessThanOrEqual(primary.workArea.top + primary.workArea.height);
  });
});
