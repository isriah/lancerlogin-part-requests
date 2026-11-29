// Version rules for this plugin's releases. They mirror LancerLogin Core's packages/shared/src/release-policy.mjs for
// stable vX.Y.Z and beta vX.Y.Z-beta.N. The highest version wins, never the most recent publication. Within one X.Y.Z,
// beta < stable.
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/;

/** Parse a stable or beta version or v-prefixed tag. */
export function parseVersion(value) {
  if (typeof value !== "string" || value.length > 80) return;
  const text = value.replace(/^v/, "");
  const match = versionPattern.exec(text);
  if (!match || match[0] !== text) return;
  if (!match.slice(1, 5).filter((part) => part !== undefined).every((part) => Number.isSafeInteger(Number(part)))) return;
  return { parts: match.slice(1, 4).map(BigInt), beta: match[4] === undefined ? undefined : BigInt(match[4]) };
}

const rank = (version) => version.beta !== undefined ? [0n, version.beta] : [1n, 0n];

export function compareVersions(left, right) {
  const a = parseVersion(left); const b = parseVersion(right);
  if (!a || !b) return;
  for (let index = 0; index < 3; index++) if (a.parts[index] !== b.parts[index]) return a.parts[index] > b.parts[index] ? 1 : -1;
  const [x, y] = [rank(a), rank(b)];
  for (let index = 0; index < 2; index++) if (x[index] !== y[index]) return x[index] > y[index] ? 1 : -1;
  return 0;
}

/** "stable" or "beta" for a canonical v-prefixed tag, otherwise undefined. */
export function releaseKind(tag) {
  const version = typeof tag === "string" && tag.startsWith("v") ? parseVersion(tag) : undefined;
  if (!version) return;
  return version.beta !== undefined ? "beta" : "stable";
}
