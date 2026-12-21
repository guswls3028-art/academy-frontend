export function moved<T>(items: T[], i: number, step: number) {
  const next = [...items];
  next.splice(i + step, 0, ...next.splice(i, 1));
  return next;
}
