import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions, parseVersion, releaseKind } from "../scripts/release-policy.mjs";

test("stable and beta versions follow LancerLogin Core's ordering", () => {
  for (const value of ["v01.2.3", "1.2", "v1.0.0-beta.01", "v1.0.0-rc.1", "v1.0.0+build", "v1.0.1-nightly.20261026", "vv1.0.0"]) assert.equal(releaseKind(value), undefined, value);
  assert.equal(releaseKind("1.0.0"), undefined, "tags are v-prefixed");
  assert.equal(parseVersion("1.0.1-nightly.20261026"), undefined, "only stable and beta versions parse");
  assert.equal(releaseKind("v1.0.0"), "stable"); assert.equal(releaseKind("v1.1.0-beta.2"), "beta");
  for (const [a, b] of [["1.0.0-beta.10", "1.0.0-beta.9"], ["1.0.0", "1.0.0-beta.99"], ["1.0.1-beta.0", "1.0.0"], ["1.1.0", "1.0.9"]]) {
    assert.equal(compareVersions(a, b), 1, `${a} > ${b}`); assert.equal(compareVersions(b, a), -1);
  }
});

test("check-tag refuses any tag that is not a canonical stable or beta tag", async () => {
  const { checkTag } = await import("../scripts/plugin-release.mjs");
  for (const tag of ["v1.0.1-nightly.20261026", "v1.0.0-rc.1", "1.0.0"]) assert.throws(() => checkTag(tag), /is not a canonical vX\.Y\.Z or vX\.Y\.Z-beta\.N tag/, tag);
});
