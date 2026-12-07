// The action's tests: node --test integrations/github-action
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { alertFrom, run } from './notify.mjs';

/** GitHub's environment for a push to main, with the inputs given (names as in action.yml). */
function env(inputs = {}, extra = {}) {
  const e = {
    GITHUB_WORKFLOW: 'CI',
    GITHUB_REF_NAME: 'main',
    GITHUB_SHA: '3f2a1c9d0e8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f',
    GITHUB_REPOSITORY: 'octo/app',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_RUN_ID: '812',
    GITHUB_RUN_ATTEMPT: '1',
    ...extra,
  };
  for (const [k, v] of Object.entries(inputs)) e[`INPUT_${k.toUpperCase()}`] = v;
  return e;
}

test('a failed run: its result as the text, the repository as the title, the run as the link, high priority', () => {
  assert.deepEqual(alertFrom(env({ status: 'failure' })), {
    title: 'octo/app',
    text: 'CI failed on main (3f2a1c9)',
    url: 'https://github.com/octo/app/actions/runs/812',
    priority: 'high',
    device: undefined,
  });
});

test('passed is normal, cancelled is low, and no status says finished', () => {
  assert.equal(alertFrom(env({ status: 'success' })).text, 'CI passed on main (3f2a1c9)');
  assert.equal(alertFrom(env({ status: 'success' })).priority, undefined);
  assert.equal(alertFrom(env({ status: 'cancelled' })).priority, 'low');
  assert.equal(alertFrom(env({ status: 'cancelled' })).text, 'CI was cancelled on main (3f2a1c9)');
  assert.equal(alertFrom(env()).text, 'CI finished on main (3f2a1c9)');
});

test("a pull request's run names its branch; a re-run links to its attempt", () => {
  const a = alertFrom(env({}, { GITHUB_REF_NAME: '12/merge', GITHUB_HEAD_REF: 'fix-login', GITHUB_RUN_ATTEMPT: '2' }));
  assert.equal(a.text, 'CI finished on fix-login (3f2a1c9)');
  assert.equal(a.url, 'https://github.com/octo/app/actions/runs/812/attempts/2');
});

test('inputs given win; empty ones count as not given', () => {
  const a = alertFrom(env({ status: 'failure', text: 'Deploy is live', title: '', url: 'https://example.com/r/23', priority: 'LOW', device: 'iPhone' }));
  assert.deepEqual(a, { title: 'octo/app', text: 'Deploy is live', url: 'https://example.com/r/23', priority: 'low', device: 'iPhone' });
});

test('a wrong priority or link is refused; text and title past the limits are cut', () => {
  assert.throws(() => alertFrom(env({ priority: 'urgent' })), /priority must be low, normal or high/);
  assert.throws(() => alertFrom(env({ url: 'ftp://x' })), /url must be a web address/);
  const a = alertFrom(env({ text: 'x'.repeat(5000), title: 't'.repeat(400) }));
  assert.equal(a.text.length, 4000);
  assert.equal(a.title?.length, 300);
});

/** A send URL served locally, answering with the statuses given in turn; records what it got. */
async function server(...answers) {
  const got = [];
  const s = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ headers: req.headers, body: JSON.parse(body) });
      const [status, json, headers = {}] = answers[Math.min(got.length - 1, answers.length - 1)];
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(json));
    });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}/u/abcdefghijklmnopqrstuvwx`, got, close: () => s.close() };
}

async function runWith(inputs, s) {
  const log = [];
  const outputs = {};
  const code = await run({ env: env({ 'send-url': s.url, ...inputs }), log: (l) => log.push(l), wait: async () => {}, output: (k, v) => (outputs[k] = v) });
  return { code, log, outputs };
}

test('sends the alert as JSON, says where it went, sets the outputs, and masks the send URL', async () => {
  const s = await server([200, { id: 'a1', createdAt: 1, devices: 3 }]);
  try {
    const { code, log, outputs } = await runWith({ status: 'failure' }, s);
    assert.equal(code, 0);
    assert.equal(s.got.length, 1);
    assert.equal(s.got[0].headers['content-type'], 'application/json');
    assert.equal(s.got[0].headers.accept, 'application/json');
    assert.deepEqual(s.got[0].body, { title: 'octo/app', text: 'CI failed on main (3f2a1c9)', url: 'https://github.com/octo/app/actions/runs/812', priority: 'high' });
    assert.deepEqual(outputs, { id: 'a1', devices: '3' });
    assert.equal(log[0], `::add-mask::${s.url}`);
    assert.equal(log.at(-1), 'Flit: sent to 3 devices.');
    assert.ok(log.slice(1).every((l) => !l.includes('/u/')));
  } finally {
    s.close();
  }
});

test("Flit's refusal is a warning by default, and fails the step with fail-on-error", async () => {
  const s = await server([400, { error: 'None of your devices is called "Pixel".' }]);
  try {
    const soft = await runWith({ device: 'Pixel' }, s);
    assert.equal(soft.code, 0);
    assert.equal(soft.log.at(-1), '::warning title=Flit::the alert wasn\'t sent (400): None of your devices is called "Pixel".');
    const hard = await runWith({ device: 'Pixel', 'fail-on-error': 'true' }, s);
    assert.equal(hard.code, 1);
    assert.match(hard.log.at(-1), /^::error title=Flit::/);
  } finally {
    s.close();
  }
});

test("retries once after the server's own error, and after a short wait it asks for", async () => {
  const s = await server([503, {}], [200, { id: 'a2', devices: 1 }]);
  try {
    const { code, log } = await runWith({ device: 'iPhone' }, s);
    assert.equal(code, 0);
    assert.equal(s.got.length, 2);
    assert.equal(log.at(-1), 'Flit: sent to iPhone.');
  } finally {
    s.close();
  }
  const limited = await server([429, { error: 'Too many.' }, { 'Retry-After': '3' }], [200, { id: 'a3', devices: 2 }]);
  try {
    assert.equal((await runWith({}, limited)).code, 0);
    assert.equal(limited.got.length, 2);
  } finally {
    limited.close();
  }
});

test('an empty or wrong send URL says what to do, without trying', async () => {
  const empty = await run({ env: env({ 'send-url': '' }), log: () => {}, wait: async () => {} });
  assert.equal(empty, 0);
  const lines = [];
  await run({ env: env({ 'send-url': 'http://example.com/u/x', 'fail-on-error': 'true' }), log: (l) => lines.push(l), wait: async () => {} });
  assert.equal(lines.at(-1), '::error title=Flit::send-url must start with https://.');
});
