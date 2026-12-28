import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { brandChoices, resolveDraftBrand, loadLists, loadProfile, loadProviders, notifyProjectChanged, invalidateProfile, historyRows, renameChat } from '../src/components/builder/builderReads.ts';

test('renaming one chat leaves other titles and the shared brand unchanged', () => {
  const chats = ['a', 'b'].map(id => ({ id, title: 'Analysis', brand_config_id: 'brand' }));
  const renamed = renameChat(chats, 'b', 'Research');
  assert.equal(renamed[0], chats[0]);
  assert.deepEqual(renamed[1], { ...chats[1], title: 'Research' });
  assert.equal(chats[1].title, 'Analysis');
  assert.equal(brandChoices([{ id: 'brand', brand_name: 'Original' }], renamed)[0].title, 'Original');
});

test('history shows running chats before persistence and keeps separate chats for the same brand and agent', () => {
  const first = { id: '1', title: 'Analysis', brand_config_id: 'a', agent_type: 'Analysis', messages: [{}] };
  const second = { ...first, id: '2', messages: [] };
  const projects = [first, second];
  assert.deepEqual(historyRows(projects, [second, first]).map(p => p.id), ['2', '1']);
  assert.deepEqual(historyRows(projects, []), [first]);
  const saved = { ...second, title: 'Saved analysis', messages: [{}] };
  assert.deepEqual(historyRows([first, saved], [second]), [saved, first]);
  assert.equal(historyRows([first, saved], []).length, 2);
});

test('a new chat only defaults to a single distinct brand', () => {
  assert.equal(resolveDraftBrand(brandChoices([], [])), undefined);
  const choices = brandChoices([{ id: 'a', brand_name: 'A' }], [
    { id: '1', brand_config_id: 'a', title: 'Analysis' },
    { id: '2', brand_config_id: 'a', title: 'Launch' },
  ]);
  assert.equal(choices.length, 1);
  assert.equal(resolveDraftBrand(choices).brandId, 'a');
  assert.equal(resolveDraftBrand(choices, 'deleted'), undefined);
});

test('multiple brands need an explicit selection, including brands without chats', () => {
  const choices = brandChoices([{ id: 'a', brand_name: 'A' }], [
    { id: '2', brand_config_id: 'b', title: 'B' },
  ]);
  assert.equal(resolveDraftBrand(choices), undefined);
  assert.equal(resolveDraftBrand(choices, 'b').brandId, 'b');
  assert.equal(resolveDraftBrand(choices, 'a').chatId, undefined);
});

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
