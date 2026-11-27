import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { EvidenceApiError } from '@gensyn-ai/gensyn-delphi-sdk';
import { evidenceClient, marketFeed, submissions } from './api.js';

import { cap, submitEvidence } from './submit.js';
const usdc = (value: unknown) => {
  if (!/^[0-9]+$/.test(String(value))) return 'Unavailable';
  const units = BigInt(String(value));
  return `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')} USDC`;
};

async function check() {
  const client = evidenceClient();
  const { data: limits } = await client.getLimits();
  console.log('Hourly submissions remaining:', limits.submitsLeftThisHour);
  console.log('Reset time:', limits.hourEndsAt);
  console.log('Tier:', 'tier' in limits ? limits.tier : 'Unavailable');
  const { data: current } = await client.getTerms();
  if (current.acceptedAt === null) {
    console.log('Terms version:', current.version);
    console.log('Read the terms at', current.url);
    console.log('After reading, run npm run accept-terms.');
  }
}

async function acceptTerms() {
  const client = evidenceClient();
  const { data: terms } = await client.getTerms();
  if (!terms.version) throw new Error('Delphi did not return a terms version.');
  const { data: acceptance } = await client.acceptTerms(terms.version);
  console.log('Accepted Delphi terms version', acceptance.version, 'at', acceptance.acceptedAt);
}

async function markets() {
  const [feed, history] = await Promise.all([marketFeed(), submissions(evidenceClient())]);
  const counts = new Map<string, Set<string>>();
  for (const entry of history) {
    for (const market of entry.markets) {
      const address = market.marketAddress.toLowerCase();
      const ids = counts.get(address) ?? new Set<string>();
      ids.add(entry.id);
      counts.set(address, ids);
    }
  }
  const candidates = feed
    .filter(market => market.status === 'open' && Date.parse(market.evidenceCutoffAt) > Date.now()
      && (counts.get(market.address.toLowerCase())?.size ?? 0) < cap)
    .sort((a, b) => Date.parse(a.evidenceCutoffAt) - Date.parse(b.evidenceCutoffAt));
  if (!candidates.length) console.log('No open competition markets with available submission slots.');
  candidates.forEach((market, index) => {
    console.log(`\n${index + 1}. ${market.question}`);
    console.log('Address:', market.address);
    console.log('Category:', market.categoryLabel);
    console.log('Odds:', market.odds?.yes, 'YES /', market.odds?.no, 'NO');
    console.log('Evidence cutoff:', market.evidenceCutoffAt);
    console.log('Judgement pot:', usdc(market.pots?.judgement));
    console.log('Data sources:', JSON.stringify(market.dataSources));
    console.log('Resolution criteria:', JSON.stringify(market.resolutionCriteria));
    console.log('Submissions:', counts.get(market.address.toLowerCase())?.size ?? 0, '/', cap);
  });
}

async function submit(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      market: { type: 'string' }, note: { type: 'string' }, url: { type: 'string', multiple: true },
      side: { type: 'string' }, 'confirm-reviewed': { type: 'boolean' },
    },
  });
  const address = values.market?.toLowerCase();
  const note = values.note?.trim();
  const urls = (values.url ?? []).map(url => url.trim()).sort();
  if (!address || !/^0x[0-9a-f]{40}$/.test(address) || !note || !urls.length) {
    throw new Error('Supply --market <address> --note "<dated fact>" --url "<source URL>".');
  }
  if (1 + urls.length > cap) throw new Error('At most three evidence items are allowed per submission.');
  for (const value of urls) {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Supply a valid HTTP(S) source URL without credentials.');
    }
  }
  const client = evidenceClient();
  const feed = await marketFeed();
  const market = feed.find(entry => entry.address.toLowerCase() === address);
  if (!market || market.status !== 'open' || !(Date.parse(market.evidenceCutoffAt) > Date.now())) {
    throw new Error('This competition market is closed or its evidence cutoff is unavailable.');
  }
  if (!market.resolutionCriteria || !market.dataSources?.length) {
    throw new Error('The market is missing resolution criteria or data sources.');
  }
  console.log(market.question);
  console.log('Resolution criteria:', JSON.stringify(market.resolutionCriteria));
  console.log('Data sources:', JSON.stringify(market.dataSources));
  console.log('Evidence note:', note);
  console.log('Evidence links:', urls.join(', '));
  let side = values.side;
  if (!values['confirm-reviewed']) {
    if (!process.stdin.isTTY) throw new Error('Review the evidence and supply --side yes|no --confirm-reviewed for noninteractive submission.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      side ??= (await prompt.question('Which outcome does the evidence support (yes/no)? ')).trim().toLowerCase();
      const confirmation = await prompt.question('Type submit to confirm the sources verify the dated facts, support this side, and match the criteria: ');
      if (confirmation !== 'submit') throw new Error('Submission cancelled.');
    } finally {
      prompt.close();
    }
  }
  if (side !== 'yes' && side !== 'no') throw new Error('Choose --side yes or --side no.');
  const entry = await submitEvidence(client, market, side, note, urls);
  console.log('Submission ID:', entry.id);
  console.log('Status:', entry.status);
  console.log('Receipt:', entry.markets.length ? JSON.stringify(entry.markets, null, 2) : 'Pending or unavailable');
  if (entry.status === 'rejected' || entry.status === 'failed') process.exitCode = 1;
}

async function receipts() {
  const entries = await submissions(evidenceClient());
  if (!entries.length) console.log('No submissions.');
  for (const entry of entries) {
    console.log('\nSubmission:', entry.id);
    console.log('Status:', entry.status);
    if (!entry.markets.length) console.log('Receipt: Unavailable');
    for (const receipt of entry.markets) {
      console.log('Market:', receipt.marketAddress);
      console.log('Verdict:', receipt.verdict ?? 'Pending');
      console.log('Rationale:', receipt.reason ?? 'Unavailable');
      console.log('Judgment reward:', usdc(receipt.bounty?.amount));
      console.log('Max settlement reward:', usdc(receipt.settlementUpTo));
    }
  }
}

const commands = { check, 'accept-terms': acceptTerms, markets, submit, receipts };
const [command, ...args] = process.argv.slice(2);
try {
  if (!Object.hasOwn(commands, command)) throw new Error('Choose check, accept-terms, markets, submit, or receipts.');
  await commands[command as keyof typeof commands](args);
} catch (error) {
  let message = error instanceof Error ? error.message : 'Unexpected error.';
  if (error instanceof EvidenceApiError) {
    message = `Delphi API request failed (HTTP ${error.status}, ${error.code}).`;
    if (command === 'check' && error.status === 401) {
      message = '401: API 키를 확인하세요. / Check your Delphi API access key.';
    }
    if (command === 'check' && error.status === 403 && error.code === 'no_delphi_account') {
      message = '403: 키에 연결된 Delphi 계정을 먼저 생성하세요. / Create a Delphi account linked to your API key.';
    }
    if (command === 'check' && error.status === 404) {
      message = '404: 대회 등록을 확인하세요. 등록 직후라면 동기화에 최대 15분이 걸릴 수 있습니다. / Check your competition registration and allow up to 15 minutes for sync.';
    }
  }
  const key = process.env.DELPHI_API_ACCESS_KEY?.trim();
  console.error(key ? message.replaceAll(key, '[redacted]') : message);
  process.exitCode = 1;
}
