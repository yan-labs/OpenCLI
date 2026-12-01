export type Rect = { left: number; top: number; width: number; height: number };
const DEDICATED_PREFERRED_TILE = { width: 1280, height: 900 };
const DEDICATED_MIN_TILE = { width: 900, height: 620 };
const DEDICATED_MAX_TILE = { width: 1600, height: 1100 };
const DEDICATED_CELL = { offsetX: 80, offsetY: 60 };
const OCCUPIED_COVERAGE_THRESHOLD = 0.5;

/** Resolution alone determines the grid. */
export function dedicatedGrid(area: Rect): { cols: number; rows: number; width: number; height: number } {
  const divisions = (length: number, preferred: number, min: number, max: number): number => {
    const upper = Math.max(1, Math.floor(length / min));
    const lower = Math.max(1, Math.ceil(length / max));
    // Some resolutions cannot satisfy both bounds with equal tiles (e.g. 1700px).
    // Keep the minimum and full coverage in that case; the maximum is a preference.
    return Math.min(upper, Math.max(lower, Math.round(length / preferred)));
  };
  const cols = divisions(area.width, DEDICATED_PREFERRED_TILE.width, DEDICATED_MIN_TILE.width, DEDICATED_MAX_TILE.width);
  const rows = divisions(area.height, DEDICATED_PREFERRED_TILE.height, DEDICATED_MIN_TILE.height, DEDICATED_MAX_TILE.height);
  return { cols, rows, width: Math.floor(area.width / cols), height: Math.floor(area.height / rows) };
}

/** Fixed row-major tiles; only overflow cascades. Remainder pixels go to edge cells. */
export function dedicatedTile(area: Rect, index: number): Rect {
  const grid = dedicatedGrid(area);
  const capacity = grid.cols * grid.rows;
  if (index >= capacity) {
    const step = index - capacity + 1;
    // On 1-column/1-row displays, shrink cascade size slightly so overflow windows
    // actually offset instead of stacking 100% identically at (area.left, area.top).
    const cascadeWidth = area.width > grid.width
      ? grid.width
      : Math.max(Math.min(area.width, DEDICATED_MIN_TILE.width), area.width - DEDICATED_CELL.offsetX * 2);
    const cascadeHeight = area.height > grid.height
      ? grid.height
      : Math.max(Math.min(area.height, DEDICATED_MIN_TILE.height), area.height - DEDICATED_CELL.offsetY * 2);
    return {
      left: area.left + (step * DEDICATED_CELL.offsetX) % (area.width - cascadeWidth + 1),
      top: area.top + (step * DEDICATED_CELL.offsetY) % (area.height - cascadeHeight + 1),
      width: cascadeWidth,
      height: cascadeHeight,
    };
  }
  const i = ((Math.trunc(index) % capacity) + capacity) % capacity;
  const col = i % grid.cols;
  const row = Math.floor(i / grid.cols);
  return {
    left: area.left + col * grid.width,
    top: area.top + row * grid.height,
    width: col === grid.cols - 1 ? area.width - col * grid.width : grid.width,
    height: row === grid.rows - 1 ? area.height - row * grid.height : grid.height,
  };
}

/** Exact fraction [0, 1] of `tile` covered by the union of `windows`. */
export function tileCoverage(tile: Rect, windows: readonly Rect[]): number {
  const tileArea = tile.width * tile.height;
  if (tileArea <= 0 || windows.length === 0) return 0;
  const tRight = tile.left + tile.width;
  const tBottom = tile.top + tile.height;
  const clips: Rect[] = [];
  for (const win of windows) {
    if (win.width <= 0 || win.height <= 0) continue;
    const left = Math.max(tile.left, win.left);
    const top = Math.max(tile.top, win.top);
    const right = Math.min(tRight, win.left + win.width);
    const bottom = Math.min(tBottom, win.top + win.height);
    if (right > left && bottom > top) {
      clips.push({ left, top, width: right - left, height: bottom - top });
    }
  }
  if (clips.length === 0) return 0;
  const xs = [...new Set(clips.flatMap(r => [r.left, r.left + r.width]))].sort((a, b) => a - b);
  let covered = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const spans: [number, number][] = [];
    for (const r of clips) {
      if (r.left <= x0 && r.left + r.width >= x1) spans.push([r.top, r.top + r.height]);
    }
    if (spans.length === 0) continue;
    spans.sort((a, b) => a[0] - b[0]);
    let coveredY = 0;
    let [curStart, curEnd] = spans[0];
    for (let j = 1; j < spans.length; j++) {
      const [s, e] = spans[j];
      if (s <= curEnd) curEnd = Math.max(curEnd, e);
      else {
        coveredY += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    coveredY += curEnd - curStart;
    covered += (x1 - x0) * coveredY;
  }
  return covered / tileArea;
}

export async function dedicatedBounds(occupied: readonly Rect[]): Promise<Rect | undefined> {
  if (!chrome.system?.display) return undefined;
  const allDisplays = (await chrome.system.display.getInfo())
    .filter(display => display.isEnabled !== false && display.workArea.width > 0 && display.workArea.height > 0);
  if (allDisplays.length === 0) return undefined;
  const nonPrimary = allDisplays.filter(display => !display.isPrimary);
  const displays = nonPrimary.length > 0 ? nonPrimary : allDisplays;

  let bestTile: Rect | undefined;
  let bestCoverage = OCCUPIED_COVERAGE_THRESHOLD;
  for (const display of displays) {
    const area = display.workArea;
    const grid = dedicatedGrid(area);
    for (let index = 0; index < grid.cols * grid.rows; index++) {
      const tile = dedicatedTile(area, index);
      const coverage = tileCoverage(tile, occupied);
      if (coverage < bestCoverage) {
        bestCoverage = coverage;
        bestTile = tile;
        if (coverage === 0) return tile;
      }
    }
  }
  if (bestTile) return bestTile;

  const area = displays[0].workArea;
  const grid = dedicatedGrid(area);
  const onDisplay = occupied.filter(win => tileCoverage(area, [win]) > 0).length;
  return dedicatedTile(area, Math.max(onDisplay, grid.cols * grid.rows));
}
