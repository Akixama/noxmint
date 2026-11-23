# Noxmint

Noxmint is an in-progress Solana launchpad for public launches and, later, private holdings. The current build contains the responsive product interface, launch draft and receipt, wallet connection, devnet SOL balance read, Meteora DBC config deployment script, a devnet pool creation path, and a market that reads pools under verified configs. Verified pools expose a devnet-only quote and wallet-signed swap panel. See [PRE_MAINNET.md](PRE_MAINNET.md) for the release gate.

The interface uses a Noxmint-specific design pass based on [Unslop by Damir Sokolovsky](https://github.com/heydamir/unslop), licensed CC BY 4.0. Its motion direction takes cues from [XBTwave's website advice](https://www.xbtwave.tools/): the first screen explains the launchpad and shows its central action. The monochrome signal visual, scroll entrances, and reactive launch receipt make the page active while keeping devnet and pending features explicit. The receipt's pointer spotlight adapts [React Bits' Spotlight Card](https://github.com/DavidHDev/react-bits/tree/main/src/content/Components/SpotlightCard); see `THIRD_PARTY_NOTICES.md`. Motion pauses offscreen and respects reduced-motion preferences.

## Run locally

Install dependencies and start the Vite development server:

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite.

To verify the Meteora configuration, run `npm run check:curve` and `npm run check:config`. The three fee configs are deployed on Solana devnet; their public addresses are in `public/devnet-configs.json`. `npm run setup:devnet` is idempotent and verifies existing configs before creating any missing ones. The isolated test operator key remains in ignored `.local/devnet-operator.json`. Never use that key for mainnet funds. Devnet SOL is available through [Solana's test faucet](https://faucet.solana.com/); use only its supported human or programmatic flows.

Once the configs exist, a browser wallet on devnet can create a pool from **Devnet integration tools**. Provide a public HTTPS metadata JSON URL with `name`, `symbol`, `description`, and HTTPS `image` matching the form. The metadata host must permit browser requests (CORS). The app verifies the chosen config, simulates the wallet-signed transaction, confirms it, verifies the new pool account, and refreshes the market. The public metadata URL and pool transaction are visible to anyone.

For an isolated operator-funded smoke launch, set `NOXMINT_SMOKE_METADATA_URI` to a public HTTPS JSON file for a clearly marked devnet test token. Run `npm run smoke:launch` to fetch its metadata and image, verify the 3% config, and simulate pool creation. Run `npm run smoke:launch -- --execute` only after preflight passes. The script verifies the pool and stores its public receipt in ignored `.local/smoke-launch.json`; repeat runs verify that same pool instead of creating another. Do not use a production token name for this test.
An example metadata file and original test mark are in `public/devnet-test/`. Replace `PUBLIC_HOST` in the example with the public host serving the mark before publishing the JSON file. A private repository URL is not a public metadata host.

## Current boundary

- The form's **Review launch draft** action does not sign or send anything. The separate **Create token on devnet** action becomes available only after the fee configs have been deployed.
- The market is empty until real Noxmint pools exist. It shows mint, pool address, fixed fee tier, and curve progress, with address search and sorting. Verified pool rows open an on-chain terms receipt and a devnet swap panel with a live quote and explicit slippage limit. Trading volume is not indexed yet.
- Wallet connection and public devnet balance reads work with a compatible Solana browser wallet.
- Private balances, deposits, transfers, and fee claims are not enabled. Swap code is implemented but has not yet passed a funded devnet end-to-end test.
- The privacy table describes the intended Solana Privacy Rings Default Ring integration, not a completed Noxmint integration.

No seed phrase or private key should be entered into this app. No mainnet transactions are implemented.

## Next implementation stages

1. Run an end-to-end token launch with a funded devnet wallet and public metadata, then test buy, sell, and graduation.
2. Add durable metadata indexing, curve trade history and volume, and a full on-chain receipt on every token page.
3. Complete funded devnet buy/sell tests for the implemented quote, slippage, and wallet-signed swap paths.
4. Integrate Solana Privacy Rings for registration, deposit, private balance, transfer, and withdrawal. Verify public/private boundary statements against real transactions.
5. Run full devnet tests, dependency review, independent security review, monitoring, and a deliberate mainnet deployment gate.

The app must not represent a draft as a live launch or a pending privacy feature as available.
