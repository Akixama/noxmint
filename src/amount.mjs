import BN from 'bn.js';

const MAX_U64 = new BN('18446744073709551615');

export function parseTokenAmount(value, decimals) {
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error('Enter a positive decimal amount.');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > decimals) throw new Error(`Amount has more than ${decimals} decimal places.`);
  const raw = new BN(`${whole}${fraction.padEnd(decimals, '0')}`, 10);
  if (raw.isZero() || raw.gt(MAX_U64)) throw new Error('Amount is outside the supported range.');
  return raw;
}

export function formatTokenAmount(raw, decimals) {
  const digits = raw.padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}
