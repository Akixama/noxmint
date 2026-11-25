# Pre-mainnet gate

Noxmint is a devnet build. No mainnet launch, trade, or private holding flow is enabled.

## Implemented locally

- Fixed 2%, 3%, and 4% Meteora DBC presets with 1 billion tokens, an 85 SOL graduation threshold (market cap about 26.6 SOL at launch and 425 SOL at graduation), immutable supply, and permanent liquidity lock. Pools launched under the earlier 10 SOL configs keep those terms and still verify.
- Devnet genesis-hash checks before config deployment, market reads, token launch, quotes, or swaps.
- On-chain config verification of fee tier, supply, curve point, graduation threshold, quote mint, fee split, and liquidity lock.
- Wallet-signed devnet pool creation and devnet swap paths. The swap path quotes the live pool, enforces 0.1–5% slippage, checks quote age, rechecks the price before signature, simulates, confirms, and exposes the signature.
- CI runs clean installation, exact-amount tests, and a production build.
- The 2%, 3%, and 4% fee configs are deployed on Solana devnet. Their addresses are in `public/devnet-configs.json`, and `npm run check:config` verified each on-chain account after deployment.
- New devnet configs allocate 80% of non-protocol trading fees to the creator and 20% to Noxmint. Permanently locked graduated LP positions use the same 80/20 allocation. The existing NOXTEST pool remains on its immutable legacy 30/70 config, and both config sets are checked on chain.
- The public [NOXTEST metadata Gist](https://gist.github.com/Akixama/766938b017efe30306efe93dc4b63050) was used to create and verify devnet pool `E3Q6k6uCQWNx7WCNQ1b2MM4s7obDXwW9gbSphJSGXtMw` with mint `CaaJd7pMLWFfE1QBYDcGaY5toKSVSE6M33XqaUEYedGW`.
- Operator-signed [launch](https://solscan.io/tx/3dCuZBmdiLvXomda71nNa5u8W8iAMUP7nKDovu2xQYSSkUTzuuHTS6mjwigZzEhiwsoYtaRQD7ArXfxVfhKePnfY?cluster=devnet), [buy](https://solscan.io/tx/4hGCGUAEZco9BBgiVWm6pwbSS4tyXbKpwjtMZyCa5UPZb35VVoavVYJQceCmqf7W1eXCQeC4HL36t9SHX9tbaD6M?cluster=devnet), and [sell](https://solscan.io/tx/q9HsUxMSGiqcwYV878ha9MiGZzk1XRK6g7YFRCX8JANuhiVmuSCHALgMhdVGty2aBwzKKaJDxmM252v5z9pn4VJ?cluster=devnet) were simulated, confirmed, and checked against token balances. The browser market displays the name and ticker from the on-chain metadata account and produced a live buy quote.
- Creator and partner fee claims were simulated, confirmed, and checked against the on-chain claimed accounting. The [graduation buy](https://solscan.io/tx/5kb6UmD6A2n6g5FPb8r7JcR5KPYg22zme4rJCmPfPTgrF4Cux5mLAVYeU1yHehjzns9WhgVA5hxDx6ykHvRNffYm?cluster=devnet) took the quote reserve to 10,000,000,001 lamports. The [DAMM v2 migration](https://solscan.io/tx/Yh99RCCH3beYGR2iHqhhjUpk48BCYCFosAKwEbJ2S5UaDSwSdREaULXE7TcBirK5hRpn3eEC1Bm4PPSpwBfcuos?cluster=devnet) was simulated, confirmed, and verified against the new pool account `4qHMb71u5BkBGVhvxj4BuMiQfJmmGs9bdPZFMJuVs65B`.
- A local SQLite indexer exports a timestamped devnet snapshot with verified market identities, transaction links, and measured vault-delta volume. It indexed all three NOXTEST swaps, totaling 10.310171026 SOL. The browser shows this timestamped data when the public RPC rate limits live discovery, and trading still requires a fresh on-chain quote. The app retains graduated pools in discovery and disables their DBC trade actions.
- A public Vercel Blob store hosts wallet-signed token images and metadata. The devnet index persists its scan database and JSON snapshot in Blob, with a secret-protected daily refresh and API read path. A server-side Helius RPC proxy hides the devnet API key from the browser bundle.
- Privacy Rings registration, deposit, private transfer and withdrawal are wired into the Portfolio page on devnet and pass the operator smoke test (`npm run smoke:privacy`), including one withdrawal entirely through the site proxies. The browser-wallet signing path (Wallet Standard, version 1 transactions) has not yet been exercised with a real funded wallet.

## Required before a mainnet decision

1. Execute browser-wallet launch and swap tests with real wallet signatures. The operator-signed launch, swap, fee-claim, and graduation tests do not substitute for browser-wallet coverage.
2. Increase index frequency beyond the Hobby plan's daily cron and add health checks, reorganization handling, full token pages, and DAMM v2 trading routes. The current Blob index is durable but not a high-volume mainnet data service.
3. Test the Privacy Rings browser flows with a funded wallet, then review them for mainnet. The installed `@heliuslabs/spr` release is `0.9.0-alpha`; the upstream examples warn that they are unaudited and not for production, and mainnet needs its own gateway, prover policy and review.
4. Resolve or explicitly accept every dependency advisory. The 2026-11-23 production dependency audit reported 16 advisories (6 high); the current Meteora/Anchor dependency chain has high severity transitive advisories without a published package-level fix.
5. Review transaction signing, config authority, liquidity, fees, privacy claims, and operational controls before considering mainnet. Add monitoring, rollback procedures, a dedicated production RPC, and a deliberate mainnet configuration gate.

Devnet SOL has no monetary value. The public RPC faucet currently returns `410 Gone`; Solana directs developers to its web or proof-of-work faucets. The web faucet asks AI agents to use programmatic methods, so this build does not automate the web form.
