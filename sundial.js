'use strict';

// Shared by the offline page and the Node CLI. Only derived metadata leaves analyze().
const Sundial = (() => {
  const encoder = new TextEncoder();

  function byteLength(opcode, data) {
    if (typeof data !== 'string') return null;
    if (opcode === 1) return encoder.encode(data).length;
    if (opcode !== 2) return null;

    // Chromium exports binary messages as base64. No need to decode or retain them.
    const size = data.length;
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    const digits = size - padding;
    if ((padding && size % 4) || digits % 4 === 1) return null;
    if (/[^A-Za-z0-9+/]/.test(data.slice(0, digits))) return null;
    return Math.floor(digits * 3 / 4);
  }

  function summarize(messages) {
    const gaps = [];
    let sent = 0, received = 0, knownBytes = 0, unknownSizes = 0;
    let left = 0, previousReceive = null;
    let peak = null, quiet = null, receiveGap = null;

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.bytes === null) unknownSizes++;
      else knownBytes += m.bytes;

      if (i > 0) {
        const ms = m.atMs - messages[i - 1].atMs;
        gaps.push(ms);
        if (!quiet || ms > quiet.ms) quiet = { ms, from: i - 1, to: i };
      }
      if (m.direction === 'send') {
        sent++;
      } else {
        received++;
        if (previousReceive !== null) {
          const ms = m.atMs - messages[previousReceive].atMs;
          if (!receiveGap || ms > receiveGap.ms) {
            receiveGap = { ms, from: previousReceive, to: i, sends: i - previousReceive - 1 };
          }
        }
        previousReceive = i;
      }

      // Keep the largest set with last - first < 1000 ms. Ties keep the first.
      while (m.atMs - messages[left].atMs >= 1000) left++;
      const count = i - left + 1;
      if (!peak || count > peak.count) peak = { count, from: left, to: i };
    }

    gaps.sort((a, b) => a - b);
    const percentile = p => gaps[Math.ceil(gaps.length * p) - 1] ?? null;
    return {
      sent, received, knownBytes, unknownSizes,
      durationMs: messages.at(-1)?.atMs ?? 0,
      medianGapMs: percentile(0.5), p95GapMs: percentile(0.95),
      peak, quiet, receiveGap
    };
  }

  function analyzeSocket(items, entry) {
    const messages = [];
    let skipped = 0, errors = 0;
    for (const item of items) {
      if (item?.type === 'error') {
        errors++;
        continue;
      }
      const direction = item?.type;
      const time = item?.time;
      if ((direction !== 'send' && direction !== 'receive') ||
          !Number.isFinite(time) || time < 0 || !Number.isSafeInteger(Math.round(time * 1000))) {
        skipped++;
        continue;
      }
      // Select fields explicitly. Never copy an entry, URL, arbitrary opcode or body.
      const kind = item.opcode === 1 ? 'text' : item.opcode === 2 ? 'binary' : 'other';
      messages.push({
        atMs: Math.round(time * 1000), direction, kind, bytes: byteLength(item.opcode, item.data)
      });
    }

    messages.sort((a, b) => a.atMs - b.atMs);
    const origin = messages[0]?.atMs ?? 0;
    for (const m of messages) m.atMs -= origin;
    return { entry, skipped, errors, ...summarize(messages), messages };
  }

  function analyze(har) {
    const entries = har?.log?.entries;
    if (!Array.isArray(entries)) throw new Error('Expected a HAR file with log.entries.');
    const sockets = [];
    let missing = 0;
    entries.forEach((entry, i) => {
      const items = entry?._webSocketMessages;
      if (Array.isArray(items)) sockets.push(analyzeSocket(items, i + 1));
      else if (entry?._resourceType === 'websocket' || items !== undefined) missing++;
    });
    if (!sockets.length) {
      throw new Error('No _webSocketMessages arrays found. Check that the export includes WebSocket messages.');
    }
    return { version: 1, missing, sockets };
  }

  function parse(text) {
    let har;
    try {
      har = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      // Native JSON errors can contain fragments of the original capture.
      throw new Error('Invalid JSON. Choose an uncompressed HAR export.');
    }
    return analyze(har);
  }

  function demo() {
    const trace = [];
    function add(ms, type, n, binary = false) {
      trace.push({
        time: ms / 1000, type, opcode: binary ? 2 : 1,
        data: binary ? 'AQID'.repeat(n) : 'x'.repeat(n)
      });
    }
    // A stream pauses while the client continues to send periodic heartbeats.
    for (let i = 0; i < 48; i++) {
      add(i * 125, i % 4 === 0 ? 'send' : 'receive', 40 + (i * 151) % 600);
    }
    for (let i = 0; i < 6; i++) add(6000 + i * 1000, 'send', 16);
    for (let i = 0; i < 36; i++) add(12000 + i * 25, 'receive', 36 + i * 4, true);
    for (let i = 0; i < 40; i++) {
      add(13000 + i * 175, i % 3 ? 'receive' : 'send', 50 + (i * 73) % 420);
    }
    const heartbeat = Array.from({ length: 21 }, (_, i) => ({
      time: i, type: i % 2 ? 'receive' : 'send', opcode: 1, data: 'ping'
    }));
    return analyze({ log: { entries: [
      { _webSocketMessages: trace }, { _webSocketMessages: heartbeat }
    ] } });
  }

  return { analyze, parse, demo };
})();

if (typeof module !== 'undefined') module.exports = Sundial;
