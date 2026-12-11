/** Editable rows use student-specific variables; no canned message is supplied. */
export function scoreMessageItems(values: Record<string, string> = {}) {
  return Object.keys(values)
    .map(key => key.match(/^(시험|과제)(\d+)명$/))
    .filter((match): match is RegExpMatchArray => Boolean(match && values[match[0]]))
    .sort((a, b) => (a[1] === b[1] ? Number(a[2]) - Number(b[2]) : a[1] === "시험" ? -1 : 1))
    .map(match => ({
      kind: match[1],
      number: Number(match[2]),
      name: values[match[0]],
      text: `#{${match[1]}${match[2]}명}: #{${match[1]}${match[2]}결과}`,
    }));
}

/** Old notices have an unnumbered exam. Bind it to one explicit slot, never to a student's first assigned exam. */
export function bindExamFields(body: string, number: number) {
  return body.replace(/#\{시험명\}/g, "#{시험" + number + "명}")
    .replace(/#\{성적\}/g, "#{시험" + number + "결과}");
}

/** Open existing saved aggregate blocks as editable rows, without writing the saved template. */
export function expandScoreMessageBlocks(body: string, values: Record<string, string> = {}): string {
  const items = scoreMessageItems(values);
  if (!items.length) return body;
  const exams = items.filter(item => item.kind === "시험").map(item => item.text).join("\n");
  const homework = items.filter(item => item.kind === "과제").map(item => item.text).join("\n");
  const replacements: Record<string, string> = {
    시험목록: exams, 시험이력: exams, 과제목록: homework,
    시험성적: [exams && `[시험]\n${exams}`, homework && `[과제]\n${homework}`, "[요약]\n#{전체요약}"].filter(Boolean).join("\n\n"),
  };
  return body.replace(/#\{(시험성적|시험목록|시험이력|과제목록)\}/g, (_, name: string) => replacements[name]);
}

/** A title or total alone does not include the individual result. */
export function missingScoreMessageItems(body: string, values: Record<string, string> = {}) {
  const tokens = new Set(Array.from(body.matchAll(/#\{([^}]+)\}/g), match => match[1]));
  return scoreMessageItems(values).filter(item => {
    if (tokens.has("시험성적")) return false;
    if (item.kind === "시험" && (tokens.has("시험목록") || tokens.has("시험이력"))) return false;
    if (item.kind === "과제" && tokens.has("과제목록")) return false;
    const name = `${item.kind}${item.number}`;
    return !tokens.has(name) && !tokens.has(`${name}결과`);
  });
}

/** Preserve automatic lists on save only when the teacher left their rows intact. */
export function preserveScoreMessageBlocks(body: string, source: string, values: Record<string, string> = {}): string {
  for (const match of source.matchAll(/#\{(?:시험성적|시험목록|시험이력|과제목록)\}/g)) {
    const token = match[0];
    const expanded = expandScoreMessageBlocks(token, values);
    if (expanded && expanded !== token) body = body.replace(expanded, token);
  }
  return body;
}

type ResultItem = ReturnType<typeof scoreMessageItems>[number];

type Choice = { label: string; line: number; choices: ResultItem[]; apply: (item: ResultItem) => string };

/** Resolve by row. A title on a different row must never decide what a bare score means. */
export function scoreBinding(body: string, values: Record<string, string> = {}) {
  const items = scoreMessageItems(values);
  const lines = body.split("\n");
  const pending: Choice[] = [];
  const previewValues = { ...values };
  const aliases = new Map<string, string>();
  function preview(token: string, key: string) {
    if (aliases.has(token) && aliases.get(token) !== key) {
      aliases.set(token, "");
      delete previewValues[token]; // Shared editor chips cannot display two different values.
    } else {
      aliases.set(token, key);
      previewValues[token] = values[key] ?? "";
    }
  }
  const resolved = lines.map((line, index) => {
    const names = [...line.matchAll(/#\{(시험|과제)(\d*)명\}/g)];
    const count = line.split("#{성적}").length - 1;
    const paired = names.length === 1 && count === 1 && !/#\{(?:시험|과제)\d+(?:결과)?\}/.test(line);
    function ask(label: string, choices: ResultItem[], replace: (item: ResultItem) => string) {
      pending.push({ label, line: index + 1, choices, apply: item => {
        const copy = lines.slice();
        copy[index] = replace(item);
        return copy.join("\n");
      } });
    }
    if (count && !paired) {
      ask("성적", items, item => line.replace("#{성적}", "#{" + item.kind + item.number + "결과}"));
      return line;
    }
    if (paired && names[0][2]) {
      const key = names[0][1] + names[0][2] + "결과";
      preview("성적", key);
      return line.replace("#{성적}", "#{" + key + "}");
    }
    let result = line;
    for (const kind of ["시험", "과제"]) {
      const title = "#{" + kind + "명}";
      if (!line.includes(title)) continue;
      const choices = items.filter(item => item.kind === kind);
      const bind = (text: string, item: ResultItem) => {
        const slot = kind + item.number;
        if (paired && kind === "시험") return bindExamFields(text, item.number);
        const named = text.split(title).join("#{" + slot + "명}");
        return paired ? named.replace("#{성적}", "#{" + slot + "결과}") : named;
      };
      if (choices.length !== 1) {
        ask(kind, choices, item => bind(line, item));
      } else {
        const slot = kind + choices[0].number;
        preview(kind + "명", slot + "명");
        if (paired) preview("성적", slot + "결과");
        result = bind(result, choices[0]);
      }
    }
    return result;
  });
  return { body: resolved.join("\n"), choice: pending[0], previewValues };
}

/** Explicit references, unlike an automatic list, must still exist after changing sessions. */
export function absentScoreSlots(body: string, values: Record<string, string> = {}) {
  const missing = new Set<string>();
  for (const [, slot] of body.matchAll(/#\{((?:시험|과제)\d+)(?:명|만점|결과|최고점)?\}/g)) {
    if (!values[slot + "명"]?.trim()) missing.add(slot);
  }
  return [...missing];
}

export function replaceScoreSlot(body: string, slot: string, replacement: ResultItem) {
  return body.replace(/#\{((?:시험|과제)\d+)(명|만점|결과|최고점)?\}/g, (token, current, field) =>
    current === slot ? "#{" + replacement.kind + replacement.number + (field ?? "") + "}" : token);
}
