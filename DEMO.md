# Demo Log — Track 2: Agent Payments & A2A Settlement (HSP)

All runs executed 2026-11-29 from the build VM. Testnet only.

## Run 1 — Fallback mode end-to-end (`npm run demo`, HSP_MODE=mock)

```
[demo] mock HSP MCP server up on 127.0.0.1:8791
[demo] payee agent up on 127.0.0.1:8792 (payee 0xb6955E59d052ECeC9f274E9511E666D216509C3B)
[payer] wallet 0xF845d4F1C05d480a0b6Fe339DE1E0F299B65eA72 (Ethereum Sepolia, chain 11155111)
[payer] connected to HSP MCP at http://127.0.0.1:8791/ — tools: get_chain_config, create_order,
        prepare_payment, finalize_payment, submit_payment, query_payment
[payer] get_chain_config: {"network":"Ethereum Sepolia","chain_id":11155111,
        "contract_address":"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238","coin":"USDC", ...}
[payer] terms received: 0.10 USD -> payee 0xb695...9C3B, flow fl_96b4c32797884870a85defdb
[payer] prepare_payment: quote locked at 100000 raw USDC
[payer] signed EIP-712 TransferWithAuthorization with the payer wallet
[payer] finalize_payment: pr_96b4c32797884870a85defdb -> authorized
[payer] submit_payment: pr_96b4c32797884870a85defdb -> submitted
[payer] query_payment: submitted -> settled (simulated gateway)
[payer] service delivered: {"pair":"HSK/USDT","last_price":"0.7421","change_24h_pct":"+2.31", ...}
FLOW COMPLETE: terms issued -> payment executed -> settlement verified -> service delivered
```

Settlement in this run is a **simulated gateway settlement** (local
fallback mode): `tx_hash = null`, `simulated = true`. No transaction
hash is claimed or invented.

## Run 2 — Live mode attempt (`HSP_MODE=live npm run demo`)

```
[demo] FAILED: HSP MCP HTTP 403 from https://mcp-qa.hashkeymerchant.com/ — Cloudflare block page
```

The live QA server is unreachable from this network (Cloudflare edge
block on the proxy egress; the VM also has no stable egress IP to
allowlist). Full evidence and the remaining allowlist steps are in
RESEARCH.md.

## Run 3 — Fallback + optional on-chain execution (`MOCK_ONCHAIN=1`)

Flow completed as in Run 1. The mock gateway attempted to execute the
signed EIP-3009 authorization on Ethereum Sepolia and reported:

```
note: On-chain execution skipped: payer holds no testnet USDC
      (Circle faucet step pending). Simulated settlement applied.
```

To turn this into a real on-chain settlement in fallback mode: claim
testnet USDC for `0xF845d4F1C05d480a0b6Fe339DE1E0F299B65eA72` at
https://faucet.circle.com/ (Ethereum Sepolia), then re-run with
`MOCK_ONCHAIN=1` — the settlement then carries a real tx hash and an
Etherscan link, still clearly labeled as executed by the local
gateway simulator, not by HSP.

## Run 4 — Fallback + REAL on-chain settlement (`MOCK_ONCHAIN=1`) — 2026-11-29

The payer was funded with **official** Sepolia USDC and the full flow
was re-run. The signed EIP-3009 authorization was executed against
the real USDC contract: **`simulated: false`, real tx hash below.**

### How the payer got USDC (no substitute token was needed)

- The official Circle faucet (https://faucet.circle.com/) cannot be
  claimed programmatically: the page is gated by reCAPTCHA and its
  API endpoints do not accept unauthenticated programmatic requests
  (probed 2026-11-29: 404 / connection failure, page source shows
  reCAPTCHA). No browser or captcha-solving was used.
- Instead, the payer swapped **0.00005 Sepolia ETH → 3.730709 USDC**
  on Uniswap V3 (Ethereum Sepolia, WETH/USDC 0.3% pool,
  SwapRouter02 `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E`), a fully
  programmatic path. Funding transactions:
  - Wrap ETH→WETH: `0x295a97d6b0a136ae5580f0d285a748f68da80daf27c59141b084507a17b55425`
  - Approve router: `0xa67bc934b03ac67751ffc56299d818e5416cf28a6fb3dea20706b86914bd9ec1`
  - Swap: `0x7d2028807a6dc643ee187a62a7630aff5cb1a13d2b22c5f83a0ec942d8070134`
    (https://sepolia.etherscan.io/tx/0x7d2028807a6dc643ee187a62a7630aff5cb1a13d2b22c5f83a0ec942d8070134)

### Bug found and fixed on the first funded attempt

The first funded run reverted on-chain with
`FiatTokenV2: invalid signature`. Root cause: the mock's EIP-712
domain used the token name `"USD Coin"`, but the Sepolia test USDC
contract reports `name() == "USDC"`. Verified by comparing the
contract's `DOMAIN_SEPARATOR()` against locally computed separators —
it matches `{ name: "USDC", version: "2", chainId: 11155111 }`
exactly. `domainFor()` in `src/mockHspServer.js` was corrected to the
token's real domain (with an explanatory comment) and the demo was
re-run.

### Successful run transcript (abridged)

```
[demo] mock HSP MCP server up on 127.0.0.1:8791
[demo] payee agent up on 127.0.0.1:8792 (payee 0x600B8D233689d120577d9e1A001A42CAB783d1d1)
[payer] wallet 0xF845d4F1C05d480a0b6Fe339DE1E0F299B65eA72 (Ethereum Sepolia, chain 11155111)
[payer] terms received: 0.10 USD -> payee 0x600B...d1d1, flow fl_cf73923b840744ffbee1f96c
[payer] prepare_payment: quote locked at 100000 raw USDC
[payer] signed EIP-712 TransferWithAuthorization with the payer wallet
[payer] finalize_payment: pr_cf73923b840744ffbee1f96c -> authorized
[payer] submit_payment: pr_cf73923b840744ffbee1f96c -> submitted
[payer] query_payment: settled
[payer] service delivered: {"pair":"HSK/USDT","last_price":"0.7421", ...}
DEMO RESULT
  settlement     : settled @ 2026-11-29T14:19:15.612Z
  simulated      : false
  tx hash        : 0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396
  explorer       : https://sepolia.etherscan.io/tx/0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396
  note           : Signed EIP-3009 authorization executed on Ethereum Sepolia.
FLOW COMPLETE: terms issued -> payment executed -> settlement verified -> service delivered
```

### Independent on-chain verification (via public RPC, after the run)

- Settlement tx `0xc9557478…a396`: status 1, block 12237295, called
  on the official USDC contract `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`.
- `Transfer` event: payer `0xF845…E72` → payee `0x600B…d1d1`,
  value exactly **100000 raw (0.10 USDC)**.
- Balances after: payer **3.630709 USDC** (3.730709 − 0.10),
  payee **0.10 USDC**, payer ETH ≈ 0.001094 (Sepolia base fee was
  ~0 at run time, so gas cost was negligible).

Labeling stays honest: the settlement transaction is a **real
on-chain EIP-3009 execution performed by the local mock gateway**,
not by the live HSP gateway (still unreachable from this network —
see RESEARCH.md).

## On-chain evidence

- Live HSP QA settlement tx: **none yet** (blocked — see RESEARCH.md).
- Fallback on-chain execution tx (mock gateway executing the payer's
  signed EIP-3009 authorization on the official Sepolia USDC
  contract): **0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396**
  — https://sepolia.etherscan.io/tx/0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396
  (0.10 USDC, payer → payee agent, block 12237295, verified via RPC).
- USDC funding (Uniswap V3 Sepolia swap): swap tx
  `0x7d2028807a6dc643ee187a62a7630aff5cb1a13d2b22c5f83a0ec942d8070134`.
- Payer balances after Run 4: **3.630709 USDC**, ≈ **0.001094 ETH**
  (Ethereum Sepolia).
