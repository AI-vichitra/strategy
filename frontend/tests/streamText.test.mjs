import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Test the inline helpers without loading the Next.js UI in Node.
const source = readFileSync(new URL('../src/components/builder/MainContent.tsx', import.meta.url), 'utf8');
const file = ts.createSourceFile('MainContent.tsx', source, ts.ScriptTarget.Latest);
const declarations = file.statements.filter(node =>
  (ts.isClassDeclaration(node) && ['ProjectStreams', 'ChatDrafts'].includes(node.name?.text)) ||
  (ts.isFunctionDeclaration(node) && node.name?.text === 'createStreamText')
);
assert.equal(declarations.length, 3, 'Expected draft and stream helpers in MainContent.tsx');
const helpers = declarations.map(node => 'export ' + node.getText(file)).join('\n');
const { outputText } = ts.transpileModule(helpers, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
});
const { ChatDrafts, ProjectStreams, createStreamText } = await import('data:text/javascript,' + encodeURIComponent(outputText));

test('switching chats restores each draft and its original files independently', () => {
  const drafts = new ChatDrafts();
  const file = new File(['private'], 'budget.pdf');
  drafts.open('chat:1');
  drafts.edit('chat:1', { promptText: 'Budget', attachedFiles: [file] });
  const second = drafts.open('chat:2');
  assert.equal(second.promptText, '');
  assert.deepEqual(second.attachedFiles, []);
  drafts.edit('chat:2', { promptText: 'Strategy' });
  drafts.edit('chat:1', { promptText: 'late voice input' });
  assert.equal(drafts.active.promptText, 'Strategy');
  assert.equal(drafts.open('chat:1').promptText, 'Budget');
  assert.equal(drafts.active.attachedFiles[0], file);
  drafts.clear('chat:1');
  assert.equal(drafts.open('chat:2').promptText, 'Strategy');
  assert.equal(drafts.open('chat:1').promptText, '');
  assert.deepEqual(drafts.active.attachedFiles, []);
});

test('first brand selection adopts an unassigned draft exactly once', () => {
  const drafts = new ChatDrafts();
  drafts.edit('new', { promptText: 'Analyze', attachedFiles: [new File([], 'a.txt')] });
  assert.equal(drafts.open('new:a', '', true).promptText, 'Analyze');
  assert.equal(drafts.open('new:b', '', true).promptText, '');
  assert.deepEqual(drafts.active.attachedFiles, []);
  assert.equal(drafts.open('new').promptText, '');
  assert.equal(drafts.open('new:a').attachedFiles[0].name, 'a.txt');
});

test('template drafts retain edits and reference files across navigation', () => {
  const drafts = new ChatDrafts();
  drafts.open('template:a:Launch', 'Default prompt');
  drafts.edit('template:a:Launch', { promptText: 'Edited', referenceFiles: [new File([], 'brief.txt')] });
  assert.deepEqual(drafts.open('template:b:Launch', 'Default prompt').referenceFiles, []);
  assert.equal(drafts.open('template:a:Launch', 'Default prompt').promptText, 'Edited');
  assert.equal(drafts.active.referenceFiles[0].name, 'brief.txt');
});

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const updates = [];
  const stream = createStreamText(text => updates.push(text));
  return { stream, updates, tick: ms => t.mock.timers.tick(ms) };
}

test('continuous chunks produce one cumulative update every 50 ms', t => {
  const { stream, updates, tick } = setup(t);
  for (let i = 0; i < 100; i++) {
    stream.append('a');
    tick(1);
  }
  assert.deepEqual(updates, ['a'.repeat(50), 'a'.repeat(100)]);
  assert.equal(stream.flush(), 'a'.repeat(100));
  assert.equal(updates.length, 2);
});

test('completion or error immediately publishes the tail exactly once', t => {
  const { stream, updates, tick } = setup(t);
  assert.equal(stream.flush(), '');
  stream.append('Hello');
  tick(50);
  stream.append(' 🌍');
  assert.equal(stream.flush(), 'Hello 🌍');
  tick(100);
  assert.deepEqual(updates, ['Hello', 'Hello 🌍']);
});

test('fallback drops buffered text and starts a fresh interval', t => {
  const { stream, updates, tick } = setup(t);
  stream.append('first');
  tick(50);
  stream.append(' stale');
  tick(40);
  stream.reset();
  stream.append('replacement');
  tick(10);
  assert.deepEqual(updates, ['first']);
  tick(40);
  assert.deepEqual(updates, ['first', 'replacement']);
});

test('B finishing in the background leaves A selected and its reads intact', () => {
  const streams = new ProjectStreams();
  const b = { text: 'partial B' };
  streams.start('B', b);
  const aRead = streams.select('A');
  assert.equal(streams.isVisible(b), false);
  streams.finish('B', b);
  assert.equal(streams.get('B'), undefined);
  assert.equal(aRead.aborted, false);
});

test('stopping the selected chat leaves the background stream running', () => {
  const streams = new ProjectStreams();
  const stopped = [];
  const a = { stop: () => stopped.push('A') };
  const b = { stop: () => stopped.push('B') };
  streams.start('A', a);
  streams.select('B');
  streams.start('B', b);
  streams.select('A');
  streams.current.stop();
  assert.deepEqual(stopped, ['A']);
  streams.finish('A', a);
  assert.equal(streams.busy, false);
  streams.select('B');
  assert.equal(streams.current, b);
});

test('switching back restores the right live stream and cancels stale reads', () => {
  const streams = new ProjectStreams();
  const b = { text: 'first' };
  const a = { text: 'A' };
  streams.start('B', b);
  const stale = streams.select('A');
  streams.start('A', a);
  b.text += ' second';
  streams.select('B');
  assert.equal(stale.aborted, true);
  assert.equal(streams.get('B').text, 'first second');
  streams.finish('A', a);
  assert.equal(streams.isVisible(b), true);
  assert.equal(streams.isVisible(a), false);
});

test('late creation and old completion cannot take over a newer conversation', () => {
  const streams = new ProjectStreams();
  const old = {};
  streams.start(undefined, old);
  streams.select();
  streams.bind('B', old);
  assert.equal(streams.isVisible(old), false);
  const newer = {};
  assert.equal(streams.start('B', newer), false);
  streams.finish('B', old);
  assert.equal(streams.start('B', newer), true);
  streams.finish('B', old);
  assert.equal(streams.get('B'), newer);
  assert.equal(streams.isVisible(newer), true);
});

test('rapid repeat sends cannot replace a pending or active chat', () => {
  const streams = new ProjectStreams();
  const first = {};
  assert.equal(streams.start(undefined, first), true);
  assert.equal(streams.start(undefined, {}), false);
  assert.equal(streams.bind('B', first), true);
  assert.equal(streams.start('B', {}), false);
  assert.equal(streams.get('B'), first);
  streams.finish('B', first);
  assert.equal(streams.start('B', {}), true);
});

test('parallel chats stay independent even if a late project ID collides', () => {
  const streams = new ProjectStreams();
  const a = {};
  const b = {};
  assert.equal(streams.start('A', a), true);
  streams.select();
  assert.equal(streams.start(undefined, b), true);
  assert.equal(streams.bind('A', b), false);
  assert.equal(streams.bind('B', b), true);
  streams.select('A');
  assert.equal(streams.start('A', {}), false);
  streams.finish('B', b);
  assert.equal(streams.isVisible(a), true);
  assert.equal(streams.busy, true);
  streams.finish('A', a);
  assert.equal(streams.busy, false);
});

// Exercise the actual submit handler with controllable HTTP boundaries.
const submitSource = source.slice(source.indexOf('  const handleSubmit = async'), source.indexOf('  const isGenerating ='));
const submitJS = ts.transpileModule(submitSource, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

for (const pause of ['POST', 'PUT', 'failed PUT']) {
  test(`switching chats during confirmed task setup (${pause}) isolates the original request`, async () => {
    const streams = new ProjectStreams();
    const requests = [];
    const updates = [];
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const other = {};
    const update = () => updates.push('UI changed');
    const context = {
      streams, createStreamText, opening: {}, intakeInFlightRef: {}, drafts: { current: new ChatDrafts() },
      draftKey: 'new', activeProject: null, activeBrandId: 'brand-B', selectedModel: 'provider-B',
      selectedAgent: null, attachedFiles: [], brandKit: {}, competitors: [],
      messages: [{ role: 'user', content: 'Analyze B' }],
      buildSelectionSummaryLine: () => 'Confirmed B',
      setLiveTruncation: update, setDraft: update, setIntakePhase: update, setIsSettingUp: update,
      setMessages: update, setActiveProject: update, showProgress: update,
      invalidateLists() {}, notifyProjectChanged(detail) { if (!detail.listOnly) update(); },
      trackChat(chat, visible) { if (visible || chat.id !== 'B') update(); return () => {}; },
      console: { error() {} },
      async fetch(url, { method, body, signal }) {
        requests.push({ url, method, body: JSON.parse(body), signal });
        if (requests.length <= 2 && pause.endsWith(method)) {
          entered.resolve();
          await resume.promise;
        }
        if (url.endsWith('/chat/')) return new Response('data: {"type":"token","content":"Report B"}\n\n');
        if (method === 'PUT') return new Response(null, { status: pause === 'failed PUT' ? 500 : 200 });
        return Response.json({ id: 'B', title: 'Analysis B' });
      },
    };
    const submit = new Function(...Object.keys(context), submitJS + '\nreturn handleSubmit;')(...Object.values(context));
    const task = { brief: { task: 'Analysis B' }, agent: 'Analysis', answers: '{"market":"India"}' };
    const pending = submit('Analyze B', task);
    await Promise.race([entered.promise, pending.then(() => assert.fail('setup ended early'))]);
    assert.equal(await submit('Analyze B', task), false);
    streams.select('A');
    streams.start('A', other);
    updates.length = 0;
    resume.resolve();
    await pending;
    assert.equal(requests.length, pause === 'failed PUT' ? 2 : 3);
    assert.equal(requests[0].body.brand_config_id, 'brand-B');
    assert.ok(requests[1].url.endsWith('/projects/B'));
    assert.equal(requests[1].body.questionnaire_answers, task.answers);
    assert.ok(requests.every(r => !r.signal.aborted));
    if (pause !== 'failed PUT') {
      assert.ok(requests[2].url.endsWith('/chat/'));
      assert.equal(requests[2].body.project_id, 'B');
      assert.deepEqual(requests[2].body.messages, context.messages);
    }
    assert.equal(streams.current, other);
    assert.equal(streams.get('B'), undefined);
    assert.deepEqual(updates, []);
  });
}
