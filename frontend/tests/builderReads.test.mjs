import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadLists, loadProfile, loadProviders, notifyProjectChanged, invalidateProfile } from '../src/components/builder/builderReads.ts';

let account = 0;
let calls;
beforeEach(() => {
  account++;
  calls = [];
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => String(account) },
  });
  globalThis.window = new EventTarget();
  globalThis.fetch = async (url, options) => {
    calls.push(url);
    return Response.json([{ owner: options.headers.Authorization }]);
  };
});

test('four list consumers and two profile consumers share three GETs', async () => {
  const results = await Promise.all([loadLists(), loadLists(), loadLists(), loadLists(), loadProfile(), loadProfile()]);
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls).size, 3);
  assert.deepEqual(results[0], results[3]);
  assert.deepEqual(await loadLists(), results[0]);
  assert.equal(calls.length, 3);
  invalidateProfile();
  await loadProfile();
  assert.equal(calls.length, 4);
});

test('a mutation refreshes once across listeners, selection reuses the lists', async () => {
  await loadLists();
  const pending = [];
  for (let i = 0; i < 3; i++) {
    window.addEventListener('projectChanged', () => pending.push(loadLists()));
  }
  notifyProjectChanged({ projectId: '1' }, { refresh: false });
  await Promise.all(pending);
  assert.equal(calls.length, 2);
  notifyProjectChanged({ projectId: null });
  await Promise.all(pending);
  assert.equal(calls.length, 4);
});

test('retry a failed list without refetching the successful one', async () => {
  const success = fetch;
  globalThis.fetch = async (url, options) => url.endsWith('/projects/')
    ? new Response(null, { status: 401 }) : success(url, options);
  assert.equal((await loadLists()).unauthorized, true);
  globalThis.fetch = success;
  assert.ok((await loadLists()).projects);
  assert.equal(calls.length, 2);
});

test('a slow old account response cannot replace new account data', async () => {
  const success = fetch;
  const gate = Promise.withResolvers();
  globalThis.fetch = async (url, options) => url.endsWith('/brands/')
    ? gate.promise : success(url, options);
  const old = loadLists();
  await new Promise(resolve => setImmediate(resolve));
  account++;
  globalThis.fetch = success;
  const current = await loadLists();
  gate.resolve(Response.json([]));
  assert.deepEqual(await old, { projects: null, brands: null, unauthorized: false });
  assert.equal(current.projects[0].owner, 'Bearer ' + account);
  assert.deepEqual(await loadLists(), current);
});

test('repeated provider lookups share both pending and completed requests', async () => {
  const info = { providers: [], mode: 'auto', advanced_pin: null, default_provider: null };
  globalThis.fetch = async url => {
    calls.push(url);
    return Response.json(info);
  };
  assert.deepEqual(await Promise.all([loadProviders(), loadProviders()]), [info, info]);
  assert.deepEqual(await loadProviders(), info);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith('/api/chat/providers'));
});

test('expired responses are fetched again', async t => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await loadLists();
  Date.now.mock.mockImplementation(() => now + 5001);
  await loadLists();
  assert.equal(calls.length, 4);
});
