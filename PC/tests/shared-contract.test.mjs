import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { encodeCloud, decodeCloud } from "../src/core/desktop-cloud.ts";
import { noteDocument } from "../src/lib/rich-document.ts";

const fixtures = JSON.parse(fs.readFileSync(new URL("../sync/fixtures.json", import.meta.url), "utf8"));
const swiftPath = process.env.ARCHIVE_SWIFT_WIRE;
const fromSwift = swiftPath ? JSON.parse(fs.readFileSync(swiftPath, "utf8")) : null;
const toSwift = {};
const version = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const acceptedNames = fixtures.cases.filter(({ accepted }) => accepted).map(({ name }) => name);

if (fromSwift) {
  test("Swift sends exactly the accepted shared fixtures", () => {
    assert.deepEqual(Object.keys(fromSwift).sort(), acceptedNames.sort());
  });
}

for (const fixture of fixtures.cases) {
  test("shared PC/iPhone contract: " + fixture.name, () => {
    const { name, kind, data } = fixture;
    const deleted = fixture.deleted ?? false;
    const item = { kind, id: data.id, data, version, revision: 1, baseVersion: "", deleted };
    const key = kind + "_" + data.id;
    if (!fixture.accepted) {
      assert.throws(() => encodeCloud(item));
      assert.throws(() => decodeCloud(key, {
        schemaVersion: fixtures.schemaVersion, kind, id: data.id, version, deleted, payload: JSON.stringify(data),
      }));
      return;
    }
    const envelope = encodeCloud(item);
    const expected = deleted ? { id: data.id } : data;
    assert.deepEqual(decodeCloud(key, envelope).data, expected);
    if (!deleted && kind === "note" && data.bodyDocument) assert.deepEqual(noteDocument(data), data.bodyDocument);
    toSwift[name] = envelope;
    if (fromSwift) {
      const received = decodeCloud(key, fromSwift[name]);
      assert.equal(received.version, version);
      assert.equal(received.deleted, deleted);
      assert.deepEqual(received.data, expected);
    }
  });
}
after(() => {
  if (process.env.ARCHIVE_PC_WIRE) fs.writeFileSync(process.env.ARCHIVE_PC_WIRE, JSON.stringify(toSwift));
});
