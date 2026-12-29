import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cloudCollectionPath,
  cloudCollections,
} from "../src/core/cloud-contract.ts";

test("R57 Firebase paths preserve original account collections and exclude music", () => {
  assert.equal(
    cloudCollectionPath("test-user", "records"),
    "users/test-user/recordOverrides",
  );
  assert.equal(
    cloudCollectionPath("test-user", "notes"),
    "users/test-user/notes",
  );
  assert.deepEqual(Object.values(cloudCollections), [
    "recordOverrides",
    "notes",
    "noteFolders",
    "noteAttachments",
    "calendarEvents",
    "noteConflicts",
  ]);
  for (const uid of ["", "../other", "a/b", "a\u0000b"])
    assert.throws(() => cloudCollectionPath(uid, "notes"));
  assert.throws(() => cloudCollectionPath("test-user", "track"));
});
test("bundled public config matches original Firebase project and Google-only auth", () => {
  const config = JSON.parse(
    readFileSync(
      new URL("../config/firebase-public.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(config.projectId, "aapp-d5405");
  assert.equal(config.authDomain, "aapp-d5405.firebaseapp.com");
  assert.equal(config.allowEmailPasswordAuth, false);
  assert.match(config.apiKey, /^AIza/);
  assert.match(config.desktopClientId, /\.apps\.googleusercontent\.com$/);
  assert.equal("private_key" in config, false);
});
