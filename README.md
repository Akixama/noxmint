# Noxmint

**Short description:** Noxmint is a Solana launchpad for token launches with verifiable on-chain rules. Its devnet build supports public curve trading; private holdings are in development.

Noxmint is an in-progress Solana launchpad for public launches and, later, private holdings. The current build contains a token creation form and live preview, wallet connection, devnet SOL balance read, Meteora DBC config deployment script, a devnet pool creation path, and a market that reads pools under verified configs. Verified pools expose a devnet-only quote and wallet-signed swap panel. See [PRE_MAINNET.md](PRE_MAINNET.md) for the release gate.

New devnet launches use an 80% creator / 20% Noxmint split of the **non-protocol** trading fee. Meteora takes its protocol portion first. Permanently locked LP positions after graduation use the same 80/20 creator/platform allocation. The existing NOXTEST pool was created under the original 30% creator / 70% Noxmint config; its on-chain terms cannot be retroactively changed, and its detail view shows that legacy split. New launches use a pump.fun-sized curve: 800M of the 1B supply sells for 85 SOL, so the market cap runs from about 26.6 SOL at launch to 425 SOL at graduation, when 200M tokens and the 85 SOL seed DAMM v2. `public/devnet-configs.json` lists those 2%, 3%, and 4% configs under `configs`, the earlier 10 SOL 80/20 configs under `earlyConfigs`, and the original 30/70 configs under `legacyConfigs`; pools launched under the earlier sets keep their terms, and the app reads each pool with the curve of its set. Graduating a pump-sized pool needs 85 devnet SOL, so the operator graduation test ran on the earlier 10 SOL curve.

**Sample data.** While devnet is quiet, Discover also shows seeded sample launches (`src/ui/data.ts`). Each one is tagged Sample, has no explorer links, and cannot be traded; a banner says so. Build with `VITE_SAMPLE_DATA=off` to remove them, which is required for mainnet.

## Mainnet

Production (noxmint.vercel.app) runs on Solana mainnet: Vercel sets `VITE_NETWORK=mainnet` and `NOXMINT_NETWORK=mainnet` for production, and the API uses `HELIUS_MAINNET_RPC_URL`. Local and preview builds stay on devnet. The three pump-curve configs in `public/mainnet-configs.json` were deployed with `scripts/setup-mainnet.mjs`; their fee claimer (Noxmint's 20% and locked LP share) is `GgaSh5Tghc3wpQgKgxQs86yfyfXoaLK25Z6QmJWXFuGQ`. The deployer key in ignored `.local/mainnet-deployer.json` only paid rent and holds no fee rights. Sample launches never show on mainnet. Private balances are in beta on Helius's alpha Privacy Rings SDK, and nothing here has had an independent security review.

## Run locally

Install dependencies and start the Vite development server:

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite.

## Vercel deployment

The public devnet site is [noxmint.vercel.app](https://noxmint.vercel.app/). `vercel.json` fixes the Vite build and `dist` output; `.vercelignore` excludes the local operator key, receipts, database, environment files, and other private work from CLI uploads. The Vercel project is linked locally through ignored `.vercel/` metadata. Run `npx vercel deploy --prod` from this directory for a new production website deployment. This publishes a devnet interface, not a Solana mainnet release. `public/devnet-index.json` is a timestamped trade and market snapshot; refresh it with `npm run index:devnet` before deployment. The browser attempts a live on-chain refresh and labels the indexed data when the shared public RPC is unavailable or rate limited.

To verify the Meteora configuration, run `npm run check:curve` and `npm run check:config`. The three fee configs are deployed on Solana devnet; their public addresses are in `public/devnet-configs.json`. `npm run setup:devnet` is idempotent and verifies existing configs before creating any missing ones. The isolated test operator key remains in ignored `.local/devnet-operator.json`. Never use that key for mainnet funds. Devnet SOL is available through [Solana's test faucet](https://faucet.solana.com/); use only its supported human or programmatic flows.

Once the configs exist, a browser wallet on devnet can create a pool from the launch form's **Ready to launch on devnet?** step. Select a PNG, JPEG, or WebP token image under 2 MB. A wallet-approved message signs the image and token details; Noxmint uploads the image and metadata to a public Vercel Blob store (three metadata files per wallet per day), then separately requests the launch transaction signature. An existing HTTPS metadata JSON URL can still be supplied instead. The app verifies the chosen config, simulates the wallet-signed transaction, confirms it, verifies the new pool account, and refreshes the market. The public metadata URL and pool transaction are visible to anyone.

The persistent devnet index stores its SQLite scan state and public JSON snapshot in Vercel Blob. `/api/reindex` is protected by `CRON_SECRET` and scheduled once daily on the current Hobby deployment. `/api/index` serves the latest durable snapshot; the bundled JSON remains a fallback. The Helius devnet RPC key stays in a server environment variable and `/api/rpc` forwards an allowlisted set of Solana JSON-RPC methods. This is a devnet indexing setup; daily updates are too slow for a high-volume mainnet market.

For an isolated operator-funded smoke launch, set `NOXMINT_SMOKE_METADATA_URI` to a public HTTPS JSON file for a clearly marked devnet test token. Run `npm run smoke:launch` to fetch its metadata and image, verify the 3% config, and simulate pool creation. Run `npm run smoke:launch -- --execute` only after preflight passes. The script verifies the pool and stores its public receipt in ignored `.local/smoke-launch.json`; repeat runs verify that same pool instead of creating another. Do not use a production token name for this test.
An example metadata file and original test mark are in `public/devnet-test/`. Replace `PUBLIC_HOST` in the example with the public host serving the mark before publishing the JSON file. A private repository URL is not a public metadata host. The first test used this [public NOXTEST metadata Gist](https://gist.github.com/Akixama/766938b017efe30306efe93dc4b63050).

The operator-funded smoke pool is [NOXTEST on devnet](https://solscan.io/token/CaaJd7pMLWFfE1QBYDcGaY5toKSVSE6M33XqaUEYedGW?cluster=devnet). Its [launch](https://solscan.io/tx/3dCuZBmdiLvXomda71nNa5u8W8iAMUP7nKDovu2xQYSSkUTzuuHTS6mjwigZzEhiwsoYtaRQD7ArXfxVfhKePnfY?cluster=devnet), [0.01 SOL buy](https://solscan.io/tx/4hGCGUAEZco9BBgiVWm6pwbSS4tyXbKpwjtMZyCa5UPZb35VVoavVYJQceCmqf7W1eXCQeC4HL36t9SHX9tbaD6M?cluster=devnet), and [100,000 token sell](https://solscan.io/tx/q9HsUxMSGiqcwYV878ha9MiGZzk1XRK6g7YFRCX8JANuhiVmuSCHALgMhdVGty2aBwzKKaJDxmM252v5z9pn4VJ?cluster=devnet) confirmed. `npm run smoke:trade -- --side=buy` and `npm run smoke:trade -- --side=sell` simulate the fixed-size trades; add `--execute` to submit one. The local trade receipt prevents repeat execution. These CLI tests used the isolated test operator, not a browser wallet.

**Noxmint fees.** Noxmint earns 20% of each trading fee after Meteora takes its 20% protocol share (0.48% of volume at the 3% tier), plus fees on the permanently locked DAMM v2 LP share it receives when a launch graduates. Both go to the configs' fee claimer, which on devnet is the isolated operator key. `npm run claim:fees` reads and simulates a sweep of every Noxmint curve pool and locked LP position for that wallet; add `-- --execute` to send the claims. The hidden `#/fees` page shows the same totals and lets the fee claimer wallet claim everything from the browser; Portfolio links to it only when that wallet is connected. Create mainnet configs with your own hardware or multisig wallet as fee claimer, never the devnet key.

`npm run smoke:claim` verifies the claimable fees; add `--execute` to submit creator and partner claims once. `npm run smoke:graduate` simulates an 11 SOL partial-fill buy; add `--execute` to reach the threshold and migrate to DAMM v2. The NOXTEST [graduation buy](https://solscan.io/tx/5kb6UmD6A2n6g5FPb8r7JcR5KPYg22zme4rJCmPfPTgrF4Cux5mLAVYeU1yHehjzns9WhgVA5hxDx6ykHvRNffYm?cluster=devnet) and [migration](https://solscan.io/tx/Yh99RCCH3beYGR2iHqhhjUpk48BCYCFosAKwEbJ2S5UaDSwSdREaULXE7TcBirK5hRpn3eEC1Bm4PPSpwBfcuos?cluster=devnet) are confirmed. `npm run index:devnet` stores trade history in ignored `.local/devnet-trades.sqlite` and publishes a timestamped `public/devnet-index.json` snapshot. Its three indexed swaps total 10.310171026 SOL in quote-vault volume.

## Current boundary

- The form's **Preview your launch** action does not sign or send anything. The separate **Create token on devnet** action requires a compatible wallet, a matching hosted metadata URL, and a live devnet RPC read.
- The market lists verified devnet pools, including graduated pools. It reads name and ticker from the on-chain token metadata account, along with mint, pool address, fixed fee tier, and curve progress. Search accepts name, ticker, mint, or pool address. Active curve rows open an on-chain terms receipt and a devnet swap panel with a live quote and explicit slippage limit. Graduated rows retain their receipt and indexed history but disable curve trading. The index is a local devnet snapshot, not a production history service.
- Wallet connection and public devnet balance reads work with a compatible Solana browser wallet.
- Token pages read devnet directly every 20 seconds while open: the latest swaps with trader wallets (merged with the daily index), pool reserves, unclaimed creator fees, the top 20 holders with labels for the bonding curve, the DAMM v2 pool, the creator and the Privacy Rings vault, and the holder count. Price change, 24h flow, all-time high and the audit figures are computed from those reads. Sample launches use seeded stand-ins.
- Launches can include a Telegram link and an optional first buy that runs inside the launch transaction (`createPoolWithFirstBuy`, 5% slippage on the curve estimate). A 1 SOL first buy on the 85 SOL config passed a devnet simulation. Portfolio lists the wallet's public Noxmint tokens and lets a creator claim unclaimed creator fees. Discover adds About to graduate and a per-browser Watchlist.
- Privacy Rings on devnet: on the Portfolio page a wallet signs the SDK derivation message once to open its private balance. It can then register, move SOL or SPL launch tokens in, send privately to another registered wallet, and move out to any address. Keys stay in memory until the page locks or closes; no private wallet state is persisted. The browser wallet must sign Solana version 1 transactions through Wallet Standard. `/api/spr` forwards indexer and prover calls to the Helius devnet gateway so the API key stays on the server. `npm run smoke:privacy -- --execute` ran registration, SOL and NOXTEST deposits, a private transfer and SOL and NOXTEST withdrawals with the isolated test operator; with `SOLANA_RPC_URL` and `SPR_URL` set to the site, a further withdrawal ran entirely through the site proxies. Deposits and withdrawals are public; private holdings and transfers are encrypted.
- Operator-funded launch, buy, sell, fee-claim, and DAMM v2 graduation tests passed on devnet; the browser-wallet signing path still needs funded end-to-end testing.

No seed phrase or private key should be entered into this app. No mainnet transactions are implemented.

## Next implementation stages

1. Test launch and swaps with a funded browser wallet.
2. Increase index freshness beyond the Hobby plan's daily cron and add a full on-chain receipt and DAMM v2 route on every token page.
3. Exercise the browser-wallet quote, slippage, and signing paths under changing pool conditions.
4. Test the Privacy Rings flows with a funded browser wallet that signs version 1 transactions (Phantom, Solflare or Backpack on desktop).
5. Run full devnet tests, dependency review, monitoring, and a deliberate mainnet deployment gate.

The app must not represent a draft as a live launch or a pending privacy feature as available.
