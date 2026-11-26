/**
 * One switch for the whole app. Production builds set VITE_NETWORK=mainnet; everything else
 * (local dev, preview deploys) stays on devnet.
 */
export type Network = 'mainnet' | 'devnet';
export const NETWORK: Network = import.meta.env.VITE_NETWORK === 'mainnet' ? 'mainnet' : 'devnet';
export const IS_MAINNET = NETWORK === 'mainnet';

/** Genesis hashes, checked before any read or signature so a mismatched RPC can't slip through. */
export const GENESIS_HASH = IS_MAINNET ? '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' : 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

/** "devnet" in running text on devnet, "Solana" on mainnet. */
export const NET = IS_MAINNET ? 'Solana' : 'devnet';
/** Capitalised label for chips and headings. */
export const NET_LABEL = IS_MAINNET ? 'Mainnet' : 'Devnet';
/** Wallet Standard chain id. */
export const CHAIN_ID = IS_MAINNET ? 'solana:mainnet' : 'solana:devnet';

/** Solscan link for an account, token or transaction on this network. */
export function solscan(kind: 'account' | 'token' | 'tx', id: string) {
  return `https://solscan.io/${kind}/${encodeURIComponent(id)}${IS_MAINNET ? '' : '?cluster=devnet'}`;
}

/** Swap static page text for its mainnet wording ([data-mainnet] holds the HTML to use). */
export function applyNetworkText(root: ParentNode = document) {
  if (!IS_MAINNET) return;
  root.querySelectorAll<HTMLElement>('[data-mainnet]').forEach((el) => { el.innerHTML = el.dataset.mainnet!; });
  root.querySelectorAll<HTMLAnchorElement>('[data-mainnet-href]').forEach((el) => { el.href = el.dataset.mainnetHref!; });
  root.querySelectorAll<HTMLElement>('[data-devnet-only]').forEach((el) => { el.hidden = true; });
  root.querySelectorAll<HTMLElement>('[data-mainnet-tip]').forEach((el) => { el.dataset.tip = el.dataset.mainnetTip!; });
}
