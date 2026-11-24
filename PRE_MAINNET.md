# Pre-mainnet gate

Noxmint is a devnet build. No mainnet launch, trade, or private holding flow is enabled.

## Implemented locally

- Fixed 2%, 3%, and 4% Meteora DBC presets with 1 billion tokens, 10 SOL graduation threshold, immutable supply, and permanent liquidity lock.
- Devnet genesis-hash checks before config deployment, market reads, token launch, quotes, or swaps.
- On-chain config verification of fee tier, supply, curve point, graduation threshold, quote mint, fee split, and liquidity lock.
- Wallet-signed devnet pool creation and devnet swap paths. The swap path quotes the live pool, enforces 0.1–5% slippage, checks quote age, rechecks the price before signature, simulates, confirms, and exposes the signature.
- CI runs clean installation, exact-amount tests, and a production build.
- The 2%, 3%, and 4% fee configs are deployed on Solana devnet. Their addresses are in `public/devnet-configs.json`, and `npm run check:config` verified each on-chain account after deployment.
- The public [NOXTEST metadata Gist](https://gist.github.com/Akixama/766938b017efe30306efe93dc4b63050) was used to create and verify devnet pool `E3Q6k6uCQWNx7WCNQ1b2MM4s7obDXwW9gbSphJSGXtMw` with mint `CaaJd7pMLWFfE1QBYDcGaY5toKSVSE6M33XqaUEYedGW`.
- Operator-signed [launch](https://solscan.io/tx/3dCuZBmdiLvXomda71nNa5u8W8iAMUP7nKDovu2xQYSSkUTzuuHTS6mjwigZzEhiwsoYtaRQD7ArXfxVfhKePnfY?cluster=devnet), [buy](https://solscan.io/tx/4hGCGUAEZco9BBgiVWm6pwbSS4tyXbKpwjtMZyCa5UPZb35VVoavVYJQceCmqf7W1eXCQeC4HL36t9SHX9tbaD6M?cluster=devnet), and [sell](https://solscan.io/tx/q9HsUxMSGiqcwYV878ha9MiGZzk1XRK6g7YFRCX8JANuhiVmuSCHALgMhdVGty2aBwzKKaJDxmM252v5z9pn4VJ?cluster=devnet) were simulated, confirmed, and checked against token balances. The browser market displays the name and ticker from the on-chain metadata account and produced a live buy quote.

## Required before a mainnet decision

1. Execute browser-wallet launch and swap tests with real wallet signatures, plus graduation and fee-claim tests. Verify actual balances, pool accounts, and explorer links after each step. The operator-signed smoke flow does not substitute for browser-wallet coverage.
2. Add durable trade history indexing. The current market reads on-chain name, ticker, pool addresses, and curve progress but does not provide a complete token page or reliable volume.
3. Integrate and test Privacy Rings registration, deposit, private balance, transfer, and withdrawal against a supported indexer and prover. The installed `@heliuslabs/spr` release is alpha; the upstream examples warn that they are unaudited and not for production.
4. Resolve or explicitly accept every dependency advisory. The 2026-11-23 production dependency audit reported 16 advisories (6 high); the current Meteora/Anchor dependency chain has high severity transitive advisories without a published package-level fix.
5. Obtain an independent review of transaction signing, config authority, liquidity, fees, privacy claims, and operational controls. Add monitoring, rollback procedures, a dedicated production RPC, and a deliberate mainnet configuration gate.

Devnet SOL has no monetary value. The public RPC faucet currently returns `410 Gone`; Solana directs developers to its web or proof-of-work faucets. The web faucet asks AI agents to use programmatic methods, so this build does not automate the web form.
