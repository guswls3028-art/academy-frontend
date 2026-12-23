/** Local v15 A4 reader. It has no access to answers, identities, storage or transport. */
export type Point = { x: number; y: number };
export type PhotoQuestion = { id: number; number: number; photo_choices: Point[] };
export type Reading = { id: number; number: number; answer: string; reason: string };
type Marker = Point & { left: number; top: number; w: number; h: number; pixels: number[] };
type Scan = { pixels: Uint8Array; width: number; height: number };
const corners = [[4.357, 4.357], [292.643, 4.357], [292.643, 205.643], [5, 205.667]];

function markers({ width, height, pixels }: Scan) {
  const sectors: Marker[][] = [[], [], [], []];
  const visited = new Uint8Array(pixels.length);
  const size = Math.max(width, height);
  const threshold = 123;
  const queue = new Int32Array(pixels.length);
  // Flood only from the four corners. Components touching the frame are rejected.
  for (let py = 1; py < height - 1; py++) {
    if (py > height * .29 && py < height * .71) continue;
    for (let px = 1; px < width - 1; px++) {
      if (px > width * .29 && px < width * .71) continue;
      const start = py * width + px;
      if (visited[start] || pixels[start] >= threshold) continue;
      let left = px, right = px, top = py, bottom = py, sumX = 0, sumY = 0;
      let end = 1;
      visited[start] = 1;
      queue[0] = start;
      for (let step = 0; step < end; step++) {
        const pos = queue[step], x = pos % width, y = Math.floor(pos / width);
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        sumX += x; sumY += y;
        if (x === 0 || x === width - 1 || y === 0 || y === height - 1) continue;
        for (const next of [pos - 1, pos + 1, pos - width, pos + width]) {
          if (!visited[next] && pixels[next] < threshold) {
            visited[next] = 1;
            queue[end++] = next;
          }
        }
      }
      const w = right - left + 1, h = bottom - top + 1;
      if (left <= 1 || top <= 1 || right >= width - 2 || bottom >= height - 2 ||
          Math.min(w, h) < size * .006 || Math.max(w, h) > size * .021 ||
          Math.min(w / h, h / w) < .6 || end < w * h * .25 || end > w * h * .74) continue;
      const sector = py < height / 2 ? (px < width / 2 ? 0 : 1) : (px < width / 2 ? 3 : 2);
      sectors[sector].push({ left, top, w, h, x: sumX / end, y: sumY / end, pixels: Array.from(queue.subarray(0, end)) });
    }
  }
  return sectors;
}

function match(marker: Marker, role: number, turn: number, width: number) {
  let hits = 0;
  for (const pixel of marker.pixels) {
    let u = (pixel % width - marker.left + .5) / marker.w;
    let v = (Math.floor(pixel / width) - marker.top + .5) / marker.h;
    for (let step = 0; step < turn; step++) [u, v] = [v, 1 - u];
    if (role === 3 ? Math.abs(u - .5) <= v * .5 : (role === 0 ? u < .25 : u > .75) || (role === 2 ? v > .75 : v < .25)) hits++;
  }
  return 2 * hits / (marker.pixels.length + marker.w * marker.h * (role === 3 ? .5 : .4375));
}

function locate(scan: Scan) {
  const sectors = markers(scan);
  const options: Array<{ score: number; points: Point[] }> = [];
  for (let turn = 0; turn < 4; turn++) {
    const candidates = corners.map((_, i) => sectors[(i + turn) % 4]
      .map(marker => ({ marker, score: match(marker, i, turn, scan.width) }))
      .sort((a, b) => b.score - a.score)[0]);
    if (candidates.some(item => !item || item.score < .69)) continue;
    const points = candidates.map(item => item.marker);
    const edge = points.map((p, i) => Math.hypot(p.x - points[(i + 1) % 4].x, p.y - points[(i + 1) % 4].y));
    const aspect = (edge[0] + edge[2]) / (edge[1] + edge[3]);
    if (aspect < 1.13 || aspect > 1.78 || Math.min(...edge) < 525 || Math.abs(edge[0] - edge[2]) > .26 * edge[0]
      || Math.abs(edge[1] - edge[3]) > .26 * edge[1]) continue;
    options.push({ points, score: candidates.reduce((a, b) => a + b.score, 0) });
  }
  options.sort((a, b) => b.score - a.score);
  if (!options.length || (options.length > 1 && options[0].score - options[1].score < .2)) {
    throw new Error("네 모서리의 검은 표시를 확인하지 못했습니다. 그림자를 피하고 종이 전체가 크게 보이게 위에서 다시 찍어 주세요.");
  }
  return options[0].points;
}

// Solve the four point correspondences once, then sample directly from the source pixels.
function projection(points: Point[]) {
  const matrix = corners.flatMap(([x, y], i) => {
    const { x: u, y: v } = points[i];
    return [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]];
  });
  for (let i = 0; i < 8; i++) {
    for (let j = i + 1; j < 8; j++) {
      if (Math.abs(matrix[j][i]) > Math.abs(matrix[i][i])) [matrix[i], matrix[j]] = [matrix[j], matrix[i]];
    }
    const pivot = matrix[i][i];
    if (Math.abs(pivot) < 1e-7) throw new Error("답안지를 펼쳐 위에서 다시 찍어 주세요.");
    for (let k = i; k < 9; k++) matrix[i][k] /= pivot;
    for (let j = 0; j < 8; j++) {
      if (j === i) continue;
      const multiplier = matrix[j][i];
      for (let k = i; k < 9; k++) matrix[j][k] -= matrix[i][k] * multiplier;
    }
  }
  const [a, b, c, d, e, f, g, h] = matrix.map(row => row[8]);
  return (x: number, y: number) => {
    const w = g * x + h * y + 1;
    return [Math.round((a * x + b * y + c) / w), Math.round((d * x + e * y + f) / w)];
  };
}

export function readSheet(scan: Scan, rows: PhotoQuestion[]): Reading[] {
  if (Math.min(scan.width, scan.height) < 560 || Math.max(scan.width, scan.height) > 2000 ||
    scan.pixels.length !== scan.width * scan.height) throw new Error("해상도가 낮습니다. 원본 사진으로 다시 시도해 주세요.");
  const project = projection(locate(scan));
  const sample = (x: number, y: number) => {
    const [u, v] = project(x, y);
    if (!(u >= 0 && v >= 0 && u < scan.width && v < scan.height)) throw new Error("종이가 잘렸습니다. 네 모서리를 모두 담아 주세요.");
    return scan.pixels[v * scan.width + u];
  };
  let outlines = 0;
  const results = rows.map(row => {
    const marks: string[] = [];
    let uncertain = false;
    row.photo_choices.forEach(({ x, y }, i) => {
      const paper = Math.max(sample(x - 2.5, y), sample(x + 2.5, y), sample(x, y - 3.3), sample(x, y + 3.3));
      let filled = 0, total = 0, darkness = 0, edges = 0;
      for (let dx = -5; dx <= 5; dx++) for (let dy = -5; dy <= 5; dy++) {
        if (dx * dx + dy * dy > 25) continue;
        const contrast = 1 - sample(x + dx * .235, y + dy * .34) / Math.max(paper, 1);
        total++; darkness += contrast;
        if (contrast > .46) filled++;
      }
      for (let step = 0; step < 12; step++) {
        const angle = Math.PI * step / 6;
        const min = Math.min(...[.89, 1, 1.11].map(r => sample(x + r * 1.8 * Math.cos(angle), y + r * 2.6 * Math.sin(angle))));
        if (min < paper * .86) edges++;
      }
      if (edges >= 5) outlines++;
      if (filled / total > .79 && paper >= 130) marks.push(String(i + 1));
      else if (darkness / total > .19 || filled / total > .11 || paper < 130) uncertain = true;
    });
    const reason = uncertain ? "흐리거나 겹친 표시" : marks.length > 1 ? "복수 표시" : !marks.length ? "빈칸" : "";
    return { id: row.id, number: row.number, answer: reason ? "" : marks[0], reason };
  });
  if (!rows.length || outlines < rows.length * 3.5) {
    throw new Error("답안 칸이 맞지 않거나 사진이 흐립니다. 시험과 양식을 확인하고 글자가 선명하게 보이도록 다시 찍어 주세요.");
  }
  return results;
}
