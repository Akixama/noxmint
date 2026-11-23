(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('launch-form');
  const nameInput = $('token-name');
  const symbolInput = $('token-symbol');
  const descriptionInput = $('token-description');
  const feeInputs = [...document.querySelectorAll('input[name="fee"]')];
  const receipt = $('receipt');
  const rpcUrl = 'https://api.devnet.solana.com';
  let connectedPublicKey = null;

  function fee() { return feeInputs.find((input) => input.checked)?.value || '3'; }
  function updateReceipt() {
    const name = nameInput.value.trim();
    const symbol = symbolInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    $('receipt-name').textContent = name || 'Your token';
    $('receipt-symbol').textContent = `$${symbol || 'TICKER'}`;
    $('receipt-avatar').textContent = (symbol || name || 'N').charAt(0).toUpperCase();
    $('receipt-description').textContent = descriptionInput.value.trim() || 'Your one-line description appears here.';
    $('receipt-fee').textContent = `${fee()}% proposed`;
    $('proof-sample-token').textContent = `${symbol ? '$' + symbol : 'Your token'} · devnet`;
  }

  form.addEventListener('input', updateReceipt);
  form.addEventListener('change', updateReceipt);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const error = $('form-error');
    const name = nameInput.value.trim();
    const symbol = symbolInput.value.trim().toUpperCase();
    const description = descriptionInput.value.trim();
    const encoder = new TextEncoder();
    if (!name || encoder.encode(name).length > 32) return fail('Enter a name of at most 32 UTF-8 bytes.', nameInput);
    if (!/^[A-Z0-9]{1,10}$/.test(symbol)) return fail('Ticker must contain 1–10 letters or numbers.', symbolInput);
    if (!description) return fail('Add a short public description.', descriptionInput);
    for (const id of ['token-website', 'token-x']) {
      const input = $(id);
      if (input.value.trim()) {
        try { const url = new URL(input.value.trim()); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); }
        catch { return fail('Links must start with https:// or http://.', input); }
      }
    }
    error.hidden = true;
    symbolInput.value = symbol;
    updateReceipt();
    receipt.classList.add('reviewed');
    $('receipt-footer').textContent = 'Draft reviewed. No wallet signature or transaction was requested. Open Devnet integration tools to create the token when configs are available.';
    receipt.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  });
  function fail(message, input) { $('form-error').textContent = message; $('form-error').hidden = false; input.focus(); }

  const provider = () => window.solana?.isPhantom ? window.solana : window.phantom?.solana;
  async function connectWallet() {
    const message = $('wallet-message');
    const walletProvider = provider();
    if (!walletProvider) {
      message.textContent = 'No compatible Solana wallet extension was detected. Install one from its official source, then return here.';
      $('wallet-status').textContent = 'Extension missing';
      location.hash = 'wallet';
      return;
    }
    try {
      const response = await walletProvider.connect();
      connectedPublicKey = response.publicKey.toString();
      $('wallet-address').textContent = `${connectedPublicKey.slice(0, 7)}…${connectedPublicKey.slice(-7)}`;
      $('wallet-address').title = connectedPublicKey;
      $('wallet-status').textContent = 'Connected';
      $('connect-button').textContent = 'Wallet connected';
      $('wallet-connect-button').textContent = 'Refresh balance';
      message.textContent = 'Reading public balance from Solana devnet. This does not sign a transaction.';
      location.hash = 'wallet';
      await refreshBalance();
    } catch (error) {
      message.textContent = error?.message || 'Wallet connection was cancelled or failed.';
      $('wallet-status').textContent = 'Not connected';
    }
  }
  async function refreshBalance() {
    if (!connectedPublicKey) return;
    try {
      const response = await fetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [connectedPublicKey, { commitment: 'confirmed' }] }) });
      if (!response.ok) throw new Error(`RPC returned ${response.status}`);
      const result = await response.json();
      if (result.error) throw new Error(result.error.message);
      $('wallet-balance').textContent = (result.result.value / 1_000_000_000).toLocaleString(undefined, { maximumFractionDigits: 5 });
      $('wallet-message').textContent = 'Public devnet balance loaded. No private balance is read in this build.';
    } catch (error) {
      $('wallet-balance').textContent = 'Unavailable';
      $('wallet-message').textContent = `Devnet balance could not be read: ${error?.message || 'network error'}.`;
    }
  }
  $('connect-button').addEventListener('click', connectWallet);
  $('wallet-connect-button').addEventListener('click', () => connectedPublicKey ? refreshBalance() : connectWallet());
  provider()?.on?.('disconnect', () => {
    connectedPublicKey = null;
    $('wallet-status').textContent = 'Not connected';
    $('wallet-address').textContent = '—';
    $('wallet-balance').textContent = '—';
    $('connect-button').textContent = 'Connect wallet';
    $('wallet-connect-button').textContent = 'Connect wallet';
    $('wallet-message').textContent = 'Wallet disconnected.';
  });
  updateReceipt();
})();

