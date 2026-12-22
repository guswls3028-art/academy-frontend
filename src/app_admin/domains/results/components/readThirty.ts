// 정성원 모의고사 TID 0000-033. Coordinates are in the original 940 × 651
// reference grid. Only registration marks and the two answer columns are read.
type Point = { x: number; y: number };
type Rotation = 0 | 90 | 180 | 270;
const header = [96,115,134,152,187,206,224,243,308,323,337,352,367,424,439,453,468,483];
const failed = "원본의 네 모서리가 모두 보이는 스캔을 사용하세요.";
const wrongForm = "정성원 모의고사 30문항 양식의 상단 기준점을 확인해 주세요.";
const numeric = (a: number, b: number) => a - b;

function projector([tl, tr, br, bl]: Point[]) {
  // Unit square → four measured tips. Bilinear interpolation shifts inner
  // rows when the top and bottom edges have different printed lengths.
  const ax = tr.x - br.x, ay = tr.y - br.y;
  const bx = bl.x - br.x, by = bl.y - br.y;
  const sx = tl.x - tr.x + br.x - bl.x, sy = tl.y - tr.y + br.y - bl.y;
  const det = ax * by - ay * bx;
  if (!det) throw new Error(failed);
  const g = (sx * by - sy * bx) / det, h = (ax * sy - ay * sx) / det;
  if (Math.abs(g) > 0.13 || Math.abs(h) > 0.13) throw new Error(failed);
  return (x: number, y: number) => {
    const u = (x - 34.8) / 871.6, v = (y - 26.5) / 598;
    const a = (1 + g) * u, b = (1 + h) * v, c = 1 - u - v;
    return {
      x: (tl.x * c + tr.x * a + bl.x * b) / (a + b + c),
      y: (tl.y * c + tr.y * a + bl.y * b) / (a + b + c),
    };
  };
}

export function readThirtyDetails(image: ImageData) {
  const { width, height, data } = image;
  const long = Math.max(width, height), short = Math.min(width, height);
  if (long < 900 || Math.abs(long / short - 780 / 540) > 0.16) throw new Error(failed);
  const scale = long / 940;
  function gray(x: number, y: number) {
    const i = 4 * (Math.round(y) * width + Math.round(x));
    return data[i + 3] > 160 ? (data[i] + data[i + 1] + data[i + 2]) / 3 : 255;
  }

  function corner(right: boolean, bottom: boolean) {
    const at = (i: number, j: number) => gray(right ? width - 1 - i : i, bottom ? height - 1 - j : j);
    const paper = [];
    for (let j = 0; j < height * .12; j += 4) {
      for (let i = 0; i < width * .12; i += 4) paper.push(at(i, j));
    }
    const threshold = paper.sort(numeric)[Math.floor(paper.length * .75)] * .72;
    // Require the arms AND the empty inner quadrant. A black scanner border,
    // isolated speck or square is not a page corner.
    for (let j = 0; j < height * .12; j++) {
      for (let i = 0; i < width * .12; i++) {
        if (at(i, j) >= threshold) continue;
        let hits = 0, white = 0;
        for (let k = 2; k < 17; k += 2) for (let v = 1; v < 8; v += 2) {
          if (at(i + k * scale, j + v * scale) < threshold) hits++;
          if (at(i + v * scale, j + k * scale) < threshold) hits++;
        }
        if (hits < 60) continue;
        for (let a = 14; a <= 18; a += 2) for (let b = 14; b <= 18; b += 2) {
          if (at(i + a * scale, j + b * scale) >= threshold) white++;
        }
        if (white < 8) continue;
        // A tilted top arm may be encountered before the tip. Refine to the
        // outermost continuous ink in both directions, ignoring lone pixels.
        let u = i, v = j;
        const reach = Math.ceil(10 * scale);
        for (let b = j; b <= j + reach; b++) {
          for (let a = Math.max(0, i - reach); a + b < u + v; a++) {
            if (at(a, b) < threshold && at(a + 1, b) < threshold && at(a, b + 1) < threshold) {
              u = a; v = b;
            }
          }
        }
        return { x: right ? width - u : u, y: bottom ? height - v : v };
      }
    }
    throw new Error(failed);
  }

  const tips = [corner(false, false), corner(true, false), corner(true, true), corner(false, true)];
  const sides = tips.map((p, i) => Math.hypot(p.x - tips[(i + 1) % 4].x, p.y - tips[(i + 1) % 4].y));
  const ratio = (sides[0] + sides[2]) / (sides[1] + sides[3]);
  if (Math.abs((width > height ? ratio : 1 / ratio) - 871.6 / 598) > .09) throw new Error(failed);

  const candidates = (width > height ? [0, 2] : [1, 3]).flatMap(start => {
    const project = projector(tips.map((_, i) => tips[(i + start) % 4]));
    function sample(x: number, y: number) {
      const p = project(x, y);
      return gray(p.x - .5, p.y - .5);
    }
    // The white bands either side of each black header mark establish the
    // local black-to-paper range, including for faded and shaded scans.
    const ranges = header.map(x => {
      let mark = 0, paper = 0;
      for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2]) {
        mark += sample(x + dx, 54 + dy);
        paper += sample(x + dx, 64 + dy);
      }
      return (paper - mark) / 9;
    });
    if (ranges.filter(d => d >= 55).length < 16) return [];
    // A missing header patch must not amplify the printed numeral beneath it.
    const typical = [...ranges].sort(numeric)[Math.floor(ranges.length / 2)];
    const calibrated = ranges.map(d => d >= typical * .55 ? d : typical);
    return [{ project, sample, ranges: calibrated, rotation: ((4 - start) % 4 * 90) as Rotation }];
  });
  if (candidates.length !== 1) throw new Error(wrongForm);
  const { project, sample, ranges, rotation } = candidates[0];

  function row(index: number) {
    const x = index < 20 ? 307.9 : 424.1, y = 141.6 + 23.637 * (index % 20);
    const corners = [x - 32, x + 67].flatMap(cx => [project(cx, y - 9), project(cx, y + 9)]);
    const left = Math.floor(Math.min(...corners.map(p => p.x)));
    const top = Math.floor(Math.min(...corners.map(p => p.y)));
    const bounds = {
      x: left, y: top,
      width: Math.ceil(Math.max(...corners.map(p => p.x))) - left,
      height: Math.ceil(Math.max(...corners.map(p => p.y))) - top,
    };
    const marks = Array.from({ length: 5 }, (_, i) => {
      const cx = x + 14.65 * i;
      const paper = [];
      const core = [];
      const rim = [];
      for (let dx = -3; dx <= 3; dx += .5) {
        for (const dy of [-7, -6, 6, 7]) paper.push(sample(cx + dx, y + dy));
        for (let dy = -3; dy <= 3; dy += .5) {
          const d2 = dx * dx + dy * dy;
          const value = sample(cx + dx, y + dy);
          if (d2 <= 10) core.push(value);
          if (d2 >= 6 && d2 <= 11) rim.push(value);
        }
      }
      const white = paper.sort(numeric)[39];
      const range = Math.max(60, Math.min(white, ranges[(index < 20 ? 8 : 13) + i]));
      const ink = (value: number) => Math.max(0, (white - value) / range);
      const contrast = core.map(ink).sort(numeric);
      const edge = rim.map(ink).sort(numeric);
      return {
        label: String(i + 1),
        // Between the printed number and its outline, a diagonal stroke
        // often survives a low-resolution scan better than its centre.
        edgeMean: edge.reduce((a, b) => a + b, 0) / edge.length,
        edgeUpper: edge[Math.floor(edge.length * .75)],
        mean: contrast.reduce((a, b) => a + b, 0) / contrast.length,
        median: contrast[Math.floor(contrast.length * .5)],
        upper: contrast[Math.floor(contrast.length * .88)],
        peak: contrast[Math.floor(contrast.length * .97)],
        broad: contrast[Math.floor(contrast.length * .32)],
        darkArea: contrast.filter(d => d >= .55).length / contrast.length,
      };
    });
    return { marks, bounds };
  }

  const results = Array.from({ length: 30 }, (_, i) => row(i));
  // Estimate the printed darkness of each numeral across the page. Only
  // use this as a veto. A popular answer can contaminate the lower quartile.
  const printed = results[0].marks.map((_, i) =>
    results.map(r => r.marks[i].mean).sort(numeric)[7],
  );
  const choices = results.map(({ marks }) => {
    // A printed digit may be dark in the centre. Accept one broad fill only.
    // A smaller second stroke can veto it even if their darkness differs.
    const baseline = marks.map(m => m.mean).sort(numeric)[2];
    const selected = marks.filter(m => m.broad >= .23 && m.mean >= baseline + .12);
    if (selected.length !== 1) return "";
    const hasSecondMark = marks.some((m, i) => {
      if (m === selected[0]) return false;
      // A thin stroke has a dark tail. A faint fill raises the midtones
      // together even when there are no dark pixels.
      const stroke = (m.edgeUpper >= .22 && m.edgeMean >= .14) ||
        (m.mean >= .155 && m.mean - printed[i] >= .032 && m.upper >= .29);
      const faintFill = m.median >= .14 && (m.broad >= .12 || m.upper - m.median <= .09);
      // On blurred scans a light second fill can lose its darkest pixels.
      // Require ink at the edge and a narrow spread across the whole core.
      const diffuse = m.broad >= .095 && m.edgeUpper >= .165 &&
        m.peak - m.broad <= .165 && m.upper - m.median <= .105;
      return m.broad >= .145 || m.darkArea >= .14 || m.mean >= .175 || stroke || faintFill || diffuse;
    });
    return hasSecondMark ? "" : selected[0].label;
  });
  return { rotation, choices, rows: results.map(r => r.bounds) };
}

export function readThirty(image: ImageData): string[] {
  return readThirtyDetails(image).choices;
}
