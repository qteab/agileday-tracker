/** Split an AgileDay description string into individual lines. */
export function splitDescriptions(description: string): string[] {
  if (!description.trim()) return [];
  return description
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (l.startsWith("- ") ? l.slice(2) : l));
}

/** Join description lines back into AgileDay's bullet format. */
export function joinDescriptions(lines: string[]): string {
  const nonEmpty = lines.filter((l) => l.trim());
  if (nonEmpty.length === 0) return "";
  if (nonEmpty.length === 1) return `- ${nonEmpty[0]}`;
  return nonEmpty.map((l) => `- ${l}`).join("\n");
}

/** Append `incoming` as a bullet line unless the description already has it. */
export function mergeDescriptions(existing: string, incoming: string): string {
  if (!incoming) return existing;
  if (!existing) return `- ${incoming}`;

  const existingLines = existing
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const normalize = (line: string) => (line.startsWith("- ") ? line.slice(2) : line);
  const incomingNormalized = normalize(incoming);
  if (existingLines.some((l) => normalize(l) === incomingNormalized)) return existing;

  const prefixed = existingLines.map((l) => (l.startsWith("- ") ? l : `- ${l}`));
  prefixed.push(`- ${incomingNormalized}`);
  return prefixed.join("\n");
}
