import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { SubmissionSummary } from '@gensyn-ai/gensyn-delphi-sdk';
import { accessKey, evidenceClient, submissions, type Market } from './api.js';

export const cap = 3;

function evidenceKey(marketAddress: string, note: string, links: string[]) {
  return createHash('sha256').update(JSON.stringify({ marketAddress, note, links: [...links].sort() })).digest('hex');
}

async function lockSide(address: string, side: string, key: string, previous: SubmissionSummary[]) {
  const account = createHash('sha256').update(accessKey()).digest('hex');
  const directory = `.pythia-miner/${account}/${address}`;
  const path = `${directory}/side`;
  await mkdir(directory, { recursive: true });
  const recorded = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  for (const entry of previous) {
    const priorKey = evidenceKey(address, entry.note ?? '', entry.links);
    const priorSide = await readFile(`${directory}/${priorKey}`, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (entry.agentId !== 'PythiaMiner' || entry.files.length || recorded !== side || priorSide !== side) {
      throw new Error('Existing submissions conflict with this side or their side cannot be verified.');
    }
  }
  if (recorded === null) {
    await writeFile(path, side, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  if (await readFile(path, 'utf8') !== side) {
    throw new Error('PythiaMiner has already reserved a different side or the side record is incomplete.');
  }
  await writeFile(`${directory}/${key}`, side, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
}

export async function submitEvidence(client: ReturnType<typeof evidenceClient>, market: Market,
  side: 'yes' | 'no', note: string, urls: string[], idempotencyKey?: string) {
  const address = market.address.toLowerCase();
  const [prior, { data: state }] = await Promise.all([
    submissions(client, address), client.getEntryState(address),
  ]);
  if (state.remainingOnMarket === 0 || new Set(prior.map(entry => entry.id)).size >= cap) {
    throw new Error('This market already has three submissions. See npm run receipts.');
  }
  if (!state.canSubmit) throw new Error('Delphi entry state currently blocks submissions for this market. Run npm run check.');
  if (!(Date.parse(market.evidenceCutoffAt) > Date.now())) throw new Error('The evidence cutoff has passed.');
  const payload = { marketAddress: address, note, links: urls };
  const key = evidenceKey(address, note, urls);
  await lockSide(address, side, key, prior);
  const { data: entry } = await client.submitEvidence({ ...payload, idempotencyKey: idempotencyKey ?? key });
  return entry;
}
