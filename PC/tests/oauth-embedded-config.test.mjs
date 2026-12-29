import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('built-in desktop OAuth credentials match Firebase audience and are native installed-client credentials', () => {
  const google = JSON.parse(source('../config/google-desktop-oauth.json'));
  const firebase = JSON.parse(source('../config/firebase-public.json'));
  assert.equal(typeof google.installed.client_id, 'string');
  assert.ok(google.installed.client_secret?.length > 0);
  assert.equal(google.web, undefined);
  assert.equal(google.type, undefined);
  assert.equal(google.installed.client_id, firebase.desktopClientId);
  assert.ok(google.installed.client_id.startsWith(`${firebase.messagingSenderId}-`));
  assert.deepEqual(google.installed.redirect_uris, ['http://localhost']);
  // Don't log the installed-app credential in test output.
});

test('PC native runtime embeds its OAuth JSON and no longer exposes import UI or command', () => {
  const core = source('../crates/archive-firebase/src/lib.rs');
  const backend = source('../src-tauri/src/firebase.rs');
  const commands = source('../src-tauri/src/lib.rs');
  const ui = source('../src/core/AccountPanel.tsx');
  assert.match(core, /include_str!\("\.\.\/\.\.\/\.\.\/config\/google-desktop-oauth\.json"\)/);
  assert.match(core, /pub fn bundled_desktop_metadata/);
  assert.match(backend, /LoginFlow::new\(metadata\(\)\?\)/);
  assert.doesNotMatch(backend, /OAuthDesktop\.json|firebase_import_desktop_json/);
  assert.doesNotMatch(commands, /firebase_import_desktop_json/);
  assert.doesNotMatch(ui, /importDesktopJson|Google Desktop 설정 가져오기|type="file"/);
  assert.match(ui, /Google로 연결/);
});
