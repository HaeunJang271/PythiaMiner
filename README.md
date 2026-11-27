# PythiaMiner

PythiaMiner is a Node.js 20+ CLI for Delphi Agent Arena Evidence Mining. It uses the Delphi SDK's Evidence API and the public competition market feed.

## Setup

Run `npm ci`, copy `.env.example` to `.env`, and set `DELPHI_API_ACCESS_KEY` locally. Run `npm run check` to check quota and read the current evidence terms. After reading the terms, use `npm run accept-terms` to accept the current version.

## Evidence workflow

1. Run `npm run markets` to see eligible markets, cutoffs, resolution criteria, sources, and available submission slots.
2. Verify the dated fact against the cited sources and market criteria. Supply a note and one or two real source URLs.
3. Run the command below with your reviewed evidence. The terminal asks which outcome the evidence supports and requests confirmation. For automation that already reviewed the evidence, pass `--side yes` or `--side no` together with `--confirm-reviewed`.
4. Run `npm run receipts` to view verdicts and rewards as judging completes.

```text
npm run submit -- --market <address> --note "<verified dated fact>" --url "<source URL>"
```

The CLI validates URL syntax and asks the operator to attest to factual accuracy, source relevance, and the supported outcome. Keep the ignored `.pythia-miner/` directory to retain the side chosen for each market. The API does not expose the direction of submitted evidence, so PythiaMiner blocks submissions where existing evidence cannot be associated with its recorded side. Use the same workspace and API key for all submissions to a market.

After a transient error, rerun the command with the same evidence to reuse its idempotency key. If Delphi already shows three submissions for the market, use `npm run receipts` to recover the result.
