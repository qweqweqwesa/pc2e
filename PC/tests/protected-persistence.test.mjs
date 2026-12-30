import test from "node:test";
import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase/app";
import { protectedPersistence } from "../src/core/protected-persistence.ts";
const key = "firebase:authUser:test-api-key:archive-core";
function vault(initial = null) {
  let value = initial,
    generation = "generation-1",
    clears = 0;
  return {
    snapshot: () => ({ generation, value }),
    clears: () => clears,
    async store(next, expected) {
      assert.equal(expected, generation);
      value = next;
    },
    async clear(expected) {
      assert.equal(expected, generation);
      value = null;
      generation = `generation-${++clears + 1}`;
      return generation;
    },
  };
}
test("protected persistence rejects foreign keys and clears credentials with a new generation", async () => {
  const saved = vault(),
    Persistence = protectedPersistence(saved, saved.snapshot(), key),
    adapter = new Persistence();
  assert.equal(await adapter._get(key), null);
  await adapter._set(key, { secret: "test-token" });
  const read = await adapter._get(key);
  read.secret = "mutated";
  assert.equal((await adapter._get(key)).secret, "test-token");
  await assert.rejects(adapter._get("firebase:authUser:another-project"));
  await assert.rejects(adapter._set("browser-key", {}));
  await adapter._remove(key);
  assert.equal(saved.snapshot().value, null);
  await adapter._set(key, { secret: "new-token" });
  assert.equal(saved.snapshot().generation, "generation-2");
});
test("a rejected security-store write never updates the adapter or falls back to browser storage", async () => {
  const saved = vault(),
    adapter = new (protectedPersistence(
      {
        ...saved,
        store: async () => {
          throw new Error("security store unavailable");
        },
      },
      saved.snapshot(),
      key,
    ))();
  await assert.rejects(adapter._set(key, { secret: "test-token" }));
  assert.equal(await adapter._get(key), null);
  assert.equal(saved.snapshot().value, null);
});
const token = (extra = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return [
    "eyJhbGciOiJub25lIn0",
    Buffer.from(
      JSON.stringify({
        sub: "test-user",
        user_id: "test-user",
        aud: "demo-archive",
        iat: now,
        exp: now + 3600,
        auth_time: now,
        ...extra,
      }),
    ).toString("base64url"),
    "test",
  ].join(".");
};
test("the pinned real Firebase SDK restores, rotates and removes the protected session across launches", async () => {
  const previous = globalThis.fetch,
    idToken = token();
  let refreshes = 0,
    app;
  const saved = vault(
    JSON.stringify({
      uid: "test-user",
      emailVerified: true,
      isAnonymous: false,
      providerData: [{ providerId: "google.com", uid: "google-test" }],
      stsTokenManager: {
        refreshToken: "fixture-refresh",
        accessToken: idToken,
        expirationTime: Date.now() + 3600000,
      },
      apiKey: "test-api-key",
      appName: "archive-core",
    }),
  );
  globalThis.fetch = async (input) => {
    const url = String(input);
    assert.ok(
      url.startsWith("http://127.0.0.1:9099/"),
      "test attempted an external request",
    );
    if (url.includes("/token")) {
      refreshes++;
      return new Response(
        JSON.stringify({
          access_token: token({ rotation: 1 }),
          refresh_token: "rotated-refresh",
          expires_in: "3600",
          token_type: "Bearer",
          user_id: "test-user",
          project_id: "demo-archive",
        }),
      );
    }
    assert.ok(url.includes("accounts:lookup"));
    return new Response(
      JSON.stringify({
        users: [
          {
            localId: "test-user",
            emailVerified: true,
            providerUserInfo: [
              { providerId: "google.com", rawId: "google-test" },
            ],
          },
        ],
      }),
    );
  };
  const { initializeAuth, connectAuthEmulator, signOut } =
    await import("firebase/auth");
  const launch = async () => {
    app = initializeApp(
      { apiKey: "test-api-key", projectId: "demo-archive" },
      "archive-core",
    );
    const auth = initializeAuth(app, {
      persistence: protectedPersistence(saved, saved.snapshot(), key),
    });
    connectAuthEmulator(auth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
    await auth.authStateReady();
    return auth;
  };
  try {
    let auth = await launch();
    assert.equal(auth.currentUser.uid, "test-user");
    await auth.currentUser.getIdToken(true);
    assert.equal(refreshes, 1);
    assert.equal(
      JSON.parse(saved.snapshot().value).stsTokenManager.refreshToken,
      "rotated-refresh",
    );
    await deleteApp(app);
    app = undefined;
    auth = await launch();
    assert.equal(auth.currentUser.uid, "test-user");
    await signOut(auth);
    assert.equal(saved.snapshot().value, null);
    await deleteApp(app);
    app = undefined;
    auth = await launch();
    assert.equal(auth.currentUser, null);
  } finally {
    if (app) await deleteApp(app);
    globalThis.fetch = previous;
  }
});

test("a delayed successful write response cannot resurrect the cleared in-memory session", async () => {
  let finish;
  const saved = vault(),
    realStore = saved.store;
  const adapter = new (protectedPersistence(
    {
      ...saved,
      store: async (...args) => {
        await realStore(...args);
        await new Promise((resolve) => {
          finish = resolve;
        });
      },
    },
    saved.snapshot(),
    key,
  ))();
  const pending = adapter._set(key, { secret: "late-token" });
  await new Promise((resolve) => setImmediate(resolve));
  await adapter._remove(key);
  finish();
  await pending;
  assert.equal(await adapter._get(key), null);
  assert.equal(saved.snapshot().value, null);
});
