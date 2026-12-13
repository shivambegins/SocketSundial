#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const { demo, parse } = require('./sundial.js');

const usage = [
  'Usage: node cli.js <file.har | - | --demo> [--json] [--max-receive-gap MS]',
  '  -                     Read UTF-8 HAR from stdin',
  '  --json                Write the full payload-free report',
  '  --max-receive-gap MS  Fail on a receive gap above MS (exit 2)',
  '                        or insufficient evidence (exit 3)'
].join('\n');

function options(args) {
  let input, limit, json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') json = true;
    else if (arg === '--max-receive-gap') {
      const value = args[++i];
      if (limit !== undefined || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error('Expected one non-negative integer limit in milliseconds.');
      }
      limit = Number(value);
    } else if (!input && (arg === '-' || arg === '--demo' || !arg.startsWith('-'))) input = arg;
    else throw new Error(usage);
  }
  if (!input) throw new Error(usage);
  return { input, limit, json };
}

function read(input) {
  if (input === '--demo') return demo();
  let text;
  try {
    text = fs.readFileSync(input === '-' ? 0 : input, 'utf8');
  } catch {
    throw new Error('Cannot read HAR input.');
  }
  return parse(text);
}

function print(report) {
  if (report.missing) console.log('WebSocket entries missing message arrays: ' + report.missing);
  for (const s of report.sockets) {
    const gap = s.receiveGap;
    const ms = value => value == null ? 'n/a' : value + ' ms';
    console.log([
      'Entry ' + s.entry + '   ' + s.sent + ' sent / ' + s.received + ' received',
      '  Receive gap   ' + (gap ? ms(gap.ms) + ' (' + gap.sends + ' sends inside)' : 'n/a'),
      '  All traffic   longest gap ' + ms(s.quiet?.ms) + ', p95 ' + ms(s.p95GapMs),
      '  Peak          ' + (s.peak?.count ?? 0) + ' messages in 1 s',
      '  Payload       ' + s.knownBytes + ' known bytes, ' + s.unknownSizes + ' unknown sizes',
      '  Excluded      ' + s.skipped + ' invalid, ' + s.errors + ' errors'
    ].join('\n'));
  }
}

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return 0;
  }
  const { input, limit, json } = options(args);
  const report = read(input);
  if (json) console.log(JSON.stringify(report, null, 2));
  else print(report);
  if (limit === undefined) return 0;
  if (report.sockets.some(s => s.receiveGap?.ms > limit)) {
    console.error('Receive gap exceeded ' + limit + ' ms.');
    return 2;
  }
  if (report.missing || report.sockets.some(s => !s.receiveGap || s.skipped || s.errors)) {
    console.error('Inconclusive. Each socket needs complete data and at least two receives.');
    return 3;
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
