// 정성원영어 주간지 50칸 및 실모 30칸. Printed coordinates on a 1750px reference.
// Never use a phone mark to choose a student. Compare locally and discard it.
type Point = { x: number; y: number };
type Sample = (x: number, y: number) => number;
const recapture = "OMR 카드의 검은 모서리 4개와 위쪽 네모 표시가 선명하게 보이도록 다시 찍어 주세요.";
const byValue = (a: number, b: number) => a - b;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

// Each corner is an isolated L. Find its outer tip, not the first dark pixel
// of a page edge, a desk or a nearby letter. Leave room for the page margins.
function corners(gray: Uint8Array, width: number, height: number) {
  const w = Math.ceil(width * .41), h = Math.ceil(height * .41);
  const seen = new Uint8Array(w * h);
  const queue = new Uint32Array(w * h);
  const scale = Math.max(width, height) / 1276;
  return [0, 1, 2, 3].map(side => {
    const xAt = (x: number) => side === 1 || side === 2 ? width - 1 - x : x;
    const yAt = (y: number) => side >= 2 ? height - 1 - y : y;
    const paper: number[] = [];
    for (let y = 0; y < h; y += 10) {
      for (let x = 0; x < w; x += 10) paper.push(gray[yAt(y) * width + xAt(x)]);
    }
    const threshold = paper.sort(byValue)[Math.floor(paper.length * .85)] * .62;
    for (let y = 0; y < h; y++) {
      const row = yAt(y) * width;
      for (let x = 0; x < w; x++) seen[y * w + x] = Number(gray[row + xAt(x)] >= threshold);
    }
    const tips: (Point & { area: number })[] = [];
    for (let i = 0; i < seen.length; i++) {
      if (seen[i]) continue;
      let size = 1, left = w, right = 0, top = h, bottom = 0, tx = w, ty = h;
      queue[0] = i;
      seen[i] = 1;
      for (let k = 0; k < size; k++) {
        const cell = queue[k], x = cell % w, y = Math.floor(cell / w);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        if (x + y < tx + ty) { tx = x; ty = y; }
        for (const next of [x ? cell - 1 : -1, x + 1 < w ? cell + 1 : -1, cell - w, cell + w]) {
          if (next < 0 || next >= seen.length || seen[next]) continue;
          seen[next] = 1;
          queue[size++] = next;
        }
      }
      const bw = right - left + 1, bh = bottom - top + 1;
      if (size < 150 * scale ** 2 || size > 1700 * scale ** 2 ||
          Math.abs(bw - bh) > .45 * Math.max(bw, bh) || size < .29 * bw * bh || size > .92 * bw * bh) continue;
      tips.push({ x: xAt(tx), y: yAt(ty), area: size });
    }
    return tips.sort((a, b) => b.area - a.area).slice(0, 5);
  });
}

// Map printed positions onto a photograph using its measured perspective.
function projection([tl, tr, br, bl]: Point[], gray: Uint8Array, width: number): Sample | null {
  const top = distance(tl, tr), bottom = distance(bl, br);
  const left = distance(tl, bl), right = distance(tr, br);
  if (Math.min(top, bottom) < 790 || Math.min(left, right) < 510 ||
      Math.abs((top + bottom) / (left + right) - 1276 / 876) > .21) return null;
  const ax = tr.x - br.x, ay = tr.y - br.y;
  const bx = bl.x - br.x, by = bl.y - br.y;
  const sx = tl.x - tr.x + br.x - bl.x, sy = tl.y - tr.y + br.y - bl.y;
  const det = ax * by - ay * bx;
  if (Math.abs(det) < .75 * right * bottom) return null;
  const g = (sx * by - sy * bx) / det, h = (ax * sy - ay * sx) / det;
  if (Math.abs(g) > .25 || Math.abs(h) > .25) return null;
  return (x, y) => {
    const u = (x - 207.5) / 1276, v = (y - 268.5) / 876;
    const a = (1 + g) * u, b = (1 + h) * v, c = 1 - u - v;
    const col = Math.round((tl.x * c + tr.x * a + bl.x * b) / (a + b + c));
    const row = Math.round((tl.y * c + tr.y * a + bl.y * b) / (a + b + c));
    return gray[row * width + col];
  };
}

function align(gray: Uint8Array, width: number, height: number) {
  const [nw, ne, se, sw] = corners(gray, width, height);
  let match: { at: Sample; capacity: 30 | 50 } | null = null;
  for (const a of nw) for (const b of ne) for (const c of se) for (const d of sw) {
    const tips = [a, b, c, d];
    for (let i = 0; i < 4; i++) {
      const at = projection(tips.map((_, j) => tips[(i + j) % 4]), gray, width);
      if (!at) continue;
      const valid = tips.every((_, j) => {
        const right = j === 1 || j === 2, bottom = j >= 2;
        const ink = (x: number, y: number) => at(right ? 1484 - x : 207 + x, bottom ? 1145 - y : 268 + y);
        return ink(25, 25) - Math.max(ink(8, 8), ink(25, 8), ink(8, 25)) > 65;
      });
      if (!valid) continue;
      const patches = (group: number[]) => group.filter(x => at(x, 326) - at(x, 309) > 70).length;
      if (patches([607, 629, 651, 672, 694]) < 4 || patches([778, 800, 821, 843, 864]) < 4) continue;
      // Both forms share the first two timing groups. Their second frames
      // end at 30 and 40 respectively. A missing third group alone is not proof.
      const third = patches([946, 969, 992, 1015, 1039]);
      if (third > 1 && third < 4) continue;
      if (match) throw new Error(recapture);
      match = { at, capacity: third >= 4 ? 50 : 30 };
    }
  }
  if (!match) throw new Error(recapture);
  return match;
}

const columns = [[607, 629, 651, 673, 693.5], [778, 799.5, 821, 843, 864], [947, 969, 991, 1013, 1033.5]];
const rows = [437, 471.5, 506.5, 540.5, 576, 612, 645.5, 679.5, 714, 749,
  783.5, 818, 852.5, 887, 922, 958, 991.5, 1025.5, 1061, 1095];

// Normalize against the paper around each bubble. A printed number alone can
// have dark pixels but not a broad fill. A weaker second stroke vetoes a row.
function marked(at: Sample, points: [number, number][]) {
  const marks = points.map(([x, y]) => {
    const paper: number[] = [];
    const core: number[] = [];
    for (let dx = -5; dx <= 5; dx++) {
      for (const dy of [-10, -9, 9, 10]) paper.push(at(x + dx, y + dy));
      for (let dy = -5; dy <= 5; dy++) {
        if (dx * dx + dy * dy <= 25) core.push(at(x + dx, y + dy));
      }
    }
    const white = paper.sort(byValue)[32];
    const ink = core.map(v => Math.max(0, (white - v) / Math.max(white, 1))).sort(byValue);
    // A pencil stroke can miss the centre. Require a contiguous dark
    // patch inside the bubble, rather than accepting a dark printed digit.
    let density = 0;
    for (const cx of [-3, 0, 3]) for (const cy of [-3, 0, 3]) {
      let covered = 0;
      for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
        if (at(x + cx + dx, y + cy + dy) < white * .67) covered++;
      }
      density = Math.max(density, covered);
    }
    return {
      density, white, broad: ink[24], median: ink[40], dark: ink[70],
      mean: ink.reduce((a, b) => a + b, 0) / ink.length,
    };
  });
  if (marks.some(m => m.white < 95)) return -1;
  const best = marks.reduce((a, b) => a.density > b.density ? a : b);
  const clear = best.median >= .4 && best.broad >= .24 && best.mean >= .36;
  if ((!clear && (best.density < 25 || best.mean < .14)) ||
      marks.some(m => m !== best && (m.density >= 22 || m.mean > .18 || m.broad > .12 || m.median > .155 || m.dark > .65))) return -1;
  return marks.indexOf(best);
}

// Folded pages can move an entire column underneath apparently valid
// registration marks. Check the printed frames independently of the answers.
function verifyGrid(at: Sample, capacity: 30 | 50) {
  function hasEdge(sample: (offset: number) => number) {
    let darkest = 255;
    for (let offset = -4; offset <= 4; offset++) darkest = Math.min(darkest, sample(offset));
    return darkest < .8 * Math.max(sample(-8), sample(8));
  }
  const frames = [[558, 708, 387, 1110], [728, 878, 387, capacity === 30 ? 767 : 1110]];
  if (capacity === 50) frames.push([898, 1048, 385, 760]);
  for (const [left, right, top, bottom] of frames) {
    for (const y of [top, bottom]) {
      let hits = 0;
      for (let x = left + 45; x < right; x += 10) {
        if (hasEdge(offset => at(x, y + offset))) hits++;
      }
      if (hits < 7) throw new Error(recapture);
    }
    for (const x of [left, right]) {
      let hits = 0;
      for (let i = 1; i <= 12; i++) {
        const y = top + (bottom - top) * i / 13;
        if (hasEdge(offset => at(x + offset, y))) hits++;
      }
      if (hits < 9) throw new Error(recapture);
    }
  }
}

export type WeeklyScan = { answers: string[]; phone: "match" | "unclear" | "different" | "unknown" };

function comparePhone(at: Sample, studentPhone?: string | null): WeeklyScan["phone"] {
  const digits = [297, 324, 350, 377, 426, 452, 478, 504].map(x =>
    marked(at, Array.from({ length: 10 }, (_, i) => [x, 784.5 + i * 33.75])));
  if (digits.includes(-1)) return "unclear";
  const expected = studentPhone?.replace(/\D/g, "").slice(-8);
  if (expected?.length !== 8) return "unknown";
  return digits.join("") === expected ? "match" : "different";
}

export function weeklyAnswers(image: ImageData, firstNumber: number, count: number, studentPhone?: string | null): WeeklyScan {
  if (!Number.isInteger(firstNumber) || !Number.isInteger(count) || count < 1 || firstNumber < 1 || firstNumber + count > 51) {
    throw new Error("주간지 카드의 1~50번에 해당하는 과제만 사진으로 읽을 수 있어요.");
  }
  const { width, height, data } = image;
  if (Math.max(width, height) < 800 || Math.min(width, height) < 520) throw new Error(recapture);
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = data[p + 3] < 180 ? 255 : (data[p] + 2 * data[p + 1] + data[p + 2]) >> 2;
  }
  const { at, capacity } = align(gray, width, height);
  verifyGrid(at, capacity);
  if (firstNumber + count - 1 > capacity) {
    throw new Error("30칸 카드로는 이 과제를 모두 읽을 수 없어요. 50칸 카드를 찍거나 직접 입력해 주세요.");
  }
  const result = Array.from({ length: count }, (_, i) => {
    const index = firstNumber - 1 + i;
    const group = Math.floor(index / 20);
    const y = rows[index % 20] - (group === 2 ? 1.5 : 0);
    const choice = marked(at, columns[group].map(x => [x, y]));
    return choice < 0 ? "" : String(choice + 1);
  });
  if (!result.some(Boolean)) throw new Error("표시한 답을 읽지 못했어요. 답안 칸을 진하게 채우고 다시 찍어 주세요.");
  return { answers: result, phone: comparePhone(at, studentPhone) };
}

async function openPhoto(file: File) {
  try {
    return await createImageBitmap(file);
  } catch (error) {
    if (/^image\/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
      const { prepareHomeworkHeicPreview } = await import("@/shared/ui/media/homeworkHeicPreview");
      return createImageBitmap(await prepareHomeworkHeicPreview(file, new AbortController().signal, 2200));
    }
    throw error;
  }
}

export async function readWeeklyOmr(file: File, firstNumber: number, count: number, studentPhone?: string | null): Promise<WeeklyScan> {
  if (file.size > 25 * 1024 * 1024) throw new Error("25MB 이하 사진을 선택해 주세요.");
  const source = await openPhoto(file).catch(() => {
    throw new Error("사진을 열 수 없어요. JPG 또는 PNG 사진을 다시 선택해 주세요.");
  });
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 2200 / Math.max(source.width, source.height));
    canvas.width = Math.round(source.width * scale);
    canvas.height = Math.round(source.height * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error(recapture);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return weeklyAnswers(ctx.getImageData(0, 0, canvas.width, canvas.height), firstNumber, count, studentPhone);
  } finally {
    source.close();
    canvas.width = canvas.height = 1;
  }
}
