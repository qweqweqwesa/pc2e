import test from "node:test";
import assert from "node:assert/strict";
import { runGroup, validateGroups } from "../src/lib/action-groups.ts";
test("ordered group composes fields, removes tags, renumbers, honors disabled steps without changing input", () => {
  const input = { TITLE: " 01. Hello ", ARTIST: "Artist", COMMENT: "remove" };
  const actions = [
    { kind: "trim", field: "TITLE", enabled: true },
    {
      kind: "regex",
      field: "TITLE",
      enabled: true,
      find: "^\\d+\\.\\s*",
      value: "",
    },
    {
      kind: "format",
      field: "ALBUM",
      enabled: true,
      value: "%ARTIST% - %TITLE%",
    },
    { kind: "remove", field: "COMMENT", enabled: true },
    { kind: "number", field: "TRACKNUMBER", enabled: true, start: 3, pad: 2 },
    { kind: "upper", field: "TITLE", enabled: false },
  ];
  assert.deepEqual(runGroup(input, actions, 2), {
    TITLE: "Hello",
    ARTIST: "Artist",
    ALBUM: "Artist - Hello",
    TRACKNUMBER: "05",
  });
  assert.equal(input.COMMENT, "remove");
});
test("literal replacement does not interpret regex or dollar replacement and case-insensitive replacement works", () => {
  assert.equal(
    runGroup(
      { TITLE: "A.B a.b" },
      [
        {
          field: "TITLE",
          kind: "replace",
          enabled: true,
          find: "a.b",
          value: "$1",
          ignoreCase: true,
        },
      ],
      0,
    ).TITLE,
    "$1 $1",
  );
  assert.equal(
    runGroup(
      { TITLE: "Ab12" },
      [
        {
          field: "TITLE",
          kind: "regex",
          enabled: true,
          find: "(\\d+)",
          value: "[$1]",
        },
      ],
      0,
    ).TITLE,
    "Ab[12]",
  );
});
test("unknown fields, oversized inputs, invalid regex and unsupported placeholders are rejected before save", () => {
  assert.throws(() =>
    validateGroups([
      {
        id: "x",
        name: "x",
        actions: [{ field: "__proto__", kind: "trim", enabled: true }],
      },
    ]),
  );
  assert.throws(() =>
    runGroup(
      {},
      [{ field: "TITLE", kind: "regex", enabled: true, find: "[" }],
      0,
    ),
  );
  assert.throws(() =>
    runGroup(
      {},
      [{ field: "TITLE", kind: "format", enabled: true, value: "%PATH%" }],
      0,
    ),
  );
  assert.throws(() => validateGroups(Array(101).fill({})));
  assert.throws(() =>
    runGroup(
      {},
      [
        {
          field: "TRACKNUMBER",
          kind: "number",
          enabled: true,
          start: 0,
          pad: 1,
        },
      ],
      0,
    ),
  );
});
