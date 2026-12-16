// Detail views from the same synthetic frames as the full-size photographs.
const details = import.meta.glob<string>("./manual-focus/*.jpg", { eager: true, query: "?url", import: "default" });

export function frameFocus(scope: string, topic: string, index: number): string | undefined {
  return details[`./manual-focus/${scope}-${topic}-${index + 1}.jpg`];
}
