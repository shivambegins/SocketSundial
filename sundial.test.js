'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { analyze, parse, demo } = require('./sundial.js');

const har = (...entries) => ({ log: { entries } });
const ws = items => ({ _webSocketMessages: items });
const msg = (time, type = 'receive', data = 'hello', opcode = 1) => ({ time, type, data, opcode });
const socket = (...items) => analyze(har(ws(items))).sockets[0];
const cli = (args, input = '') => spawnSync(process.execPath, [path.join(__dirname, 'cli.js'), ...args],
  { input, encoding: 'utf8', timeout: 10000 });

test('rejects invalid HAR structure and exports without message arrays', () => {
  for (const invalid of [null, {}, { log: { entries: 'x' } }]) {
    assert.throws(() => analyze(invalid), /log.entries/);
  }
  assert.throws(() => analyze(har(null, {}, { _resourceType: 'websocket' })), /_webSocketMessages/);
  assert.throws(() => parse('{'), /Invalid JSON/);
});

test('handles a UTF-8 BOM and keeps HAR positions without merging streams', () => {
  const file = har({}, ws([msg(1)]), { _resourceType: 'websocket' }, ws([msg(88)]), ws('bad'));
  const result = parse('\uFEFF' + JSON.stringify(file));
  assert.equal(result.missing, 2);
  assert.deepEqual(result.sockets.map(s => [s.entry, s.messages[0].atMs, s.quiet]),
    [[2, 0, null], [4, 0, null]]);
});

test('empty and single-message entries do not invent gaps', () => {
  const empty = socket();
  assert.equal(empty.peak, null);
  assert.equal(empty.medianGapMs, null);
  const one = socket(msg(0));
  assert.deepEqual(one.peak, { count: 1, from: 0, to: 0 });
  assert.equal(one.quiet, null);
  assert.equal(one.receiveGap, null);
  assert.equal(one.p95GapMs, null);
});

test('out-of-order input sorts stably, rounds to milliseconds and stays immutable', () => {
  const input = [msg(1700000001.025), msg(1700000000, 'send'), msg(1700000000.0001)];
  const original = structuredClone(input);
  const s = socket(...input);
  assert.deepEqual(s.messages.map(m => [m.atMs, m.direction]), [[0, 'send'], [0, 'receive'], [1025, 'receive']]);
  assert.equal(s.durationMs, 1025);
  assert.equal(s.medianGapMs, 0);
  assert.equal(s.p95GapMs, 1025);
  assert.deepEqual(input, original);
});

test('rolling peak crosses clock boundaries and excludes exactly 1000 ms', () => {
  const s = socket(...[0, 0.95, 1, 1.94, 1.95].map(t => msg(t)));
  assert.deepEqual(s.peak, { count: 3, from: 1, to: 3 });
  assert.deepEqual(socket(msg(0), msg(1)).peak, { count: 1, from: 0, to: 0 });
});

test('rolling peak matches a brute-force oracle on 200 seeded traces', () => {
  let seed = 71;
  for (let i = 0; i < 200; i++) {
    const times = Array.from({ length: 25 }, () => {
      seed = (seed * 16807) % 2147483647;
      return seed % 40;
    }).sort((a, b) => a - b);
    const counts = times.map(start => times.filter(t => start <= t && t < start + 10).length);
    const count = Math.max(...counts);
    const from = counts.indexOf(count);
    const s = socket(...times.map(t => msg(t / 10)));
    assert.deepEqual(s.peak, { from, to: from + count - 1, count });
  }
});

test('detects receive silence masked by outbound heartbeats', () => {
  const s = demo().sockets[0];
  assert.deepEqual(s.receiveGap, { ms: 6125, sends: 6, from: 47, to: 54 });
  assert.equal(s.quiet.ms, 1000);
  assert.equal(s.peak.count, 36);
  assert.equal(s.sent + s.received, 130);
});

test('ignores leading and trailing sends and keeps the earliest tied gap', () => {
  const s = socket(msg(0, 'send'), msg(10), msg(11), msg(12), msg(100, 'send'));
  assert.deepEqual(s.receiveGap, { ms: 1000, from: 1, to: 2, sends: 0 });
  assert.equal(s.quiet.ms, 88000);
  assert.equal(socket(msg(1), msg(1)).receiveGap.ms, 0);
});

test('counts UTF-8 and padded or unpadded base64, distinguishing zero from unknown', () => {
  const values = ['YQ==', 'YWI=', 'YWJj', 'YQ', 'YWI', '', 'abc==', 'a', 'a=b=', '====', 'xx!x', null];
  const s = socket(msg(0, 'send', 'A€📬'), ...values.map(v => msg(1, 'receive', v, 2)),
    { type: 'send', time: 2, opcode: 1 }, msg(3, 'receive', 'x', 9));
  assert.deepEqual(s.messages.map(m => m.bytes),
    [8, 1, 2, 3, 1, 2, 0, null, null, null, null, null, null, null, null]);
  assert.equal(s.knownBytes, 17);
  assert.equal(s.unknownSizes, 8);
});

test('drops corrupted records and counts error events separately', () => {
  const s = socket(null, msg(-1), msg(Infinity), msg(1e18), msg('1'), msg(0, 'weird'),
    msg(1, 'error'), msg(2, 'send'));
  assert.equal(s.skipped, 6);
  assert.equal(s.errors, 1);
  assert.equal(s.sent, 1);
  assert.equal(s.received, 0);
});

test('never forwards URLs, bodies, errors, arbitrary keys, opcodes or wall time', () => {
  const secret = 'SENSITIVE_MARKER';
  const file = har({
    request: { url: secret, headers: [secret] }, [secret]: true,
    ...ws([msg(1722222222, 'receive', secret), msg(1722222223, 'send', secret, secret),
      msg(1, secret), msg(2, 'error', secret)])
  });
  assert.doesNotMatch(JSON.stringify(analyze(file)), /SENSITIVE_MARKER|172222222/);
});

test('CLI JSON and browser engine agree even when a limit fails', () => {
  const result = cli(['--demo', '--json', '--max-receive-gap', '6124']);
  assert.equal(result.status, 2);
  assert.deepEqual(JSON.parse(result.stdout), demo());
  assert.match(result.stderr, /exceeded/);
});

test('CLI reads stdin and accepts a gap equal to the budget', () => {
  const result = cli(['-', '--max-receive-gap', '250'], JSON.stringify(har(ws([msg(0), msg(0.25)]))));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /250 ms/);
});

test('CLI reports inconclusive captures separately from passing budgets', () => {
  const limit = ['-', '--max-receive-gap', '10'];
  for (const entries of [[ws([])], [ws([msg(0)])], [ws([msg(0), msg(0), null])],
    [ws([msg(1), msg(1)]), { _resourceType: 'websocket' }]]) {
    assert.equal(cli(limit, JSON.stringify(har(...entries))).status, 3);
  }
  assert.equal(cli(limit, JSON.stringify(har(ws([]), ws([msg(0), msg(1)])))).status, 2);
});

test('CLI handles bad input without echoing a path or a JSON snippet', () => {
  for (const args of [['-'], ['SENSITIVE_MARKER.har'], ['--demo', '--max-receive-gap', '-1']]) {
    const result = cli(args, '{"SENSITIVE_MARKER": bad}');
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /SENSITIVE_MARKER/);
  }
});
