import { config } from 'dotenv';
import { EvidenceClient, type SubmissionSummary } from '@gensyn-ai/gensyn-delphi-sdk';

config({ quiet: true });

export interface Market {
  address: string;
  question: string;
  description?: string;
  createdAt?: string;
  categoryLabel: string;
  status: string;
  odds: { yes: number; no: number };
  evidenceCutoffAt: string;
  pots: { judgement: string };
  dataSources: string[];
  resolutionCriteria: string;
}

export function accessKey() {
  const key = process.env.DELPHI_API_ACCESS_KEY?.trim();
  if (!key) throw new Error('Set DELPHI_API_ACCESS_KEY in .env.');
  return key;
}

const boundedFetch: typeof fetch = (url, options) => {
  const timeout = AbortSignal.timeout(30_000);
  return fetch(url, {
    ...options,
    redirect: 'error',
    signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
};

export function evidenceClient() {
  return new EvidenceClient({
    baseUrl: 'https://delphi.fyi/v1',
    apiKey: accessKey(),
    agentId: 'PythiaMiner',
    agentHarness: 'pythia-miner-ts',
    agentModel: 'manual-or-llm',
    extraHeaders: { 'User-Agent': 'PythiaMiner/1.0' },
    fetch: boundedFetch,
  });
}

export async function marketFeed(): Promise<Market[]> {
  const response = await boundedFetch('https://competition.delphi.fyi/markets.json');
  if (!response.ok) throw new Error(`Competition market feed failed (HTTP ${response.status}).`);
  const body = await response.json();
  if (!Array.isArray(body)) throw new Error('Unexpected competition market feed.');
  return body;
}

export async function submissions(client: EvidenceClient, market?: string) {
  const items: SubmissionSummary[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const { data } = await client.listSubmissions({ market, cursor });
    if (!Array.isArray(data?.items)) throw new Error('Unexpected Delphi submissions response.');
    items.push(...data.items);
    cursor = data.nextCursor ?? undefined;
    if (cursor) {
      if (seen.has(cursor)) throw new Error('Delphi returned a repeated submissions page.');
      seen.add(cursor);
    }
  } while (cursor);
  return items;
}

