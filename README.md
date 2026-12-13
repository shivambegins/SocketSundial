# SocketSundial

[![Test](https://github.com/shivambegins/SocketSundial/actions/workflows/ci.yml/badge.svg)](https://github.com/shivambegins/SocketSundial/actions/workflows/ci.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-6de4be)](LICENSE)

**Your WebSocket is busy. Is the server still talking?** Open a Chromium HAR export to see when messages arrive, where they bunch up and how long the client waits between receives. Runs offline in a browser or from Node.js, with no dependencies.

![Timeline of the built-in demo showing six outgoing messages in a 6.125 second gap between incoming messages](timeline.svg)

In the demo a client sends a heartbeat every second during a pause. The longest gap across all traffic is only **1 second**. Look at incoming messages alone and the gap grows to **6.125 seconds**, followed by 36 messages in under a second. That's a useful place to investigate a frozen live chart, delayed notifications or a stale multiplayer lobby.

## Try it in a minute

1. [Download the ZIP](https://github.com/shivambegins/SocketSundial/archive/refs/heads/main.zip), extract it and open **index.html**. The synthetic demo loads automatically. Keep the files together.
2. Select **Longest receive gap** to see the two bounding receives and the six messages between them. Select **Busiest second** to inspect the burst.
3. Clear **Highlight only** to browse the entire socket. Filter by direction or switch entries using the menu above the chart. The previous gap always refers to the preceding message on that socket, even when filtered.
4. Use **Open HAR** or drop a file anywhere. **Export JSON** saves every analyzed socket, regardless of the current filter.

### Getting a capture

Open the Network panel in Chrome or Brave DevTools before the connection starts. Reproduce the problem, [export the network log as HAR](https://developer.chrome.com/docs/devtools/network/reference/#save-as-har) and keep the file private. Prefer a sanitized export.

The required [Chromium extension](https://github.com/ChromeDevTools/devtools-frontend/blob/main/front_end/models/har/Log.ts) is `log.entries[]._webSocketMessages`. Some tools export only the WebSocket handshake. If the arrays are absent, the analyzer explains what's missing. A handshake alone cannot recover message timing.

## Command line

Use Node.js 22 or newer. No install step is needed.

```sh
node cli.js --demo
node cli.js capture.har
node cli.js capture.har --json > session-report.json
node cli.js - --max-receive-gap 5000 < capture.har
```

To try a failing check without capturing real traffic, run `node cli.js --demo --max-receive-gap 5000`. The first socket exceeds the five-second budget. Diagnostics go to stderr so `--json` stays machine-readable.

| Exit | Meaning |
| --- | --- |
| 0 | Analysis succeeded. If a limit was supplied, all measured gaps met it and all sockets had enough data. |
| 1 | Invalid arguments, unreadable input, malformed JSON or no message arrays. |
| 2 | At least one observed receive gap strictly exceeded the limit. Takes priority over exit 3. |
| 3 | A limit was supplied and the result is inconclusive. A socket has fewer than two receives, missing records, skipped events or errors. |

Use a budget only when the application expects regular server messages. A quiet channel can be healthy. The check measures intervals **between recorded receives**. It cannot detect silence before the first receive or after the last one, determine network latency or tell you why delivery paused.

## How to read the report

The browser and CLI call the same engine. Use it directly from Node.js if you need a different view.

```js
const { parse } = require('./sundial.js');
const { readFileSync } = require('node:fs');
const report = parse(readFileSync('capture.har', 'utf8'));
for (const { entry, receiveGap } of report.sockets) {
  console.log(entry, receiveGap?.ms, receiveGap?.sends);
}
```

- **Time** comes from seconds rounded to the nearest millisecond. Each socket starts at zero. Sorting preserves input order for ties. HAR entry numbers start at 1. JSON ranges use inclusive, zero-based positions in each sorted `messages` array.
- **receiveGap** measures the longest pause between consecutive incoming messages and counts intervening sends. **quiet** considers both directions. Missing intervals are `null`. Median and p95 use nearest rank over adjacent gaps.
- **peak** uses a sliding window with an inclusive start and exclusive end, so messages exactly 1,000 ms apart fall in different windows. A linear scan after sorting finds the maximum across clock boundaries. Ties keep the earliest range.
- **Sizes** use UTF-8 for text and the decoded length of [base64 binary data](https://chromedevtools.github.io/devtools-protocol/tot/Network/#type-WebSocketFrame). Missing data, malformed base64 lengths or characters, and unknown opcodes count as unknown. The chart gives zero and unknown sizes a minimum visible bar. Check the table for exact values. Compression and frame overhead are outside this estimate.
- **Coverage** is per entry. An error event increments `errors`. Invalid times or directions increment `skipped`. Recognizable WebSocket entries lacking a usable array increment `missing`. Entirely omitted connections cannot be detected.

## Privacy and limits

The dashboard makes no network requests for analysis and writes no browser storage. Reports exclude URLs, headers, filenames, absolute timestamps, payloads and error text. **Timing and sizes can still reveal behavior.** Review exported reports before sharing. Never post raw captures in issues.

Both interfaces parse the full file in memory. The dashboard caps input at 64 MiB. For large captures use the CLI with enough memory or shorten the recording. Dense messages can overlap on the chart.

## Contributing

Run `node --test` to check the parser, CLI, privacy rules and timing logic. One test compares the sliding window against an exhaustive search across 200 seeded traces. GitHub Actions also exercises the offline page in Chrome at desktop and mobile widths, including imports, filters, pagination and error recovery.

To reproduce a bug, add a small synthetic case in [sundial.test.js](sundial.test.js) and describe the expected result in your pull request. Keep the demo deterministic and the runtime free of external dependencies.

[MIT license](LICENSE)
