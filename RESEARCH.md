# HSP Technical Research — Track 2 (Agent Payments & A2A Settlement)

Research date: 2026-11-29 (Asia/Makassar). Sources: the hackathon's
official Agentic Payment Guide page on DoraHacks, the public HashKey
Merchant API documentation (https://hashkey-merchant.github.io/, repo
`hashkey-merchant/hashkey-merchant.github.io`), and live probes from
this build machine.

## What HSP is

HSP (HashKey Settlement Platform) is HashKey Merchant's payment
gateway. Its data model follows the Agent Payments Protocol (AP2):

- **Cart Mandate** — the payment request/authorization the merchant
  (receiving agent) creates: amount, chain, asset, payee, expiry.
  Created with `POST /api/v1/merchant/orders` on the REST API, or the
  `create_order` tool on the Agentic Payment MCP server.
- **Payment Mandate** — the payer's authorization: the payer signs an
  EIP-712 authorization (`TransferWithAuthorization` /
  `PermitTransferFrom`) in its wallet; the HSP Gateway then verifies
  and executes the on-chain transfer and reports the outcome.

Merchant REST APIs use HMAC-SHA256 request signing; merchant
authorization uses ES256K JWT (secp256k1). For the hackathon's
**Agentic Payment MCP** path, App Key/App Secret are managed
server-side by HSP — participants hold no HSP API key.

## The official Agentic Payment MCP server (QA)

- Endpoint: `https://mcp-qa.hashkeymerchant.com/`
- Health check: `GET /health` → `{"status":"ok"}`
- MCP server key/name referenced by the guide: `hsp-agentic-payment`
- Environment: **HSP QA**
- Tools (confirmed from the guide flow and prior HSK hackathon
  integrations against the same server):
  1. `get_chain_config` — returns the active network / chain_id /
     settlement contract address / coin. Callers must use the
     `token_total_raw` and config values exactly as returned.
  2. `create_order` — creates the Cart Mandate (payment terms).
  3. `prepare_payment` — locks a quote and returns what the payer
     must sign.
  4. `finalize_payment` — submits the payer's signature, finalizing
     the Payment Mandate.
  5. `submit_payment` — hands the mandate to the gateway for
     on-chain execution.
  6. `query_payment` — polls settlement status (the guide's flow
     polls ~every 15 s and re-prepares if a quote expires).
- Tool input schemas are read at connect time via `tools/list`; the
  client in this repo does exactly that and refuses to pay if any
  required tool is missing.
- The guide's reference wallet is the OKX Agentic Wallet; any EVM
  wallet producing the EIP-712 signature works for the signing step.

## Reachability from this build machine (VM) — measured 2026-11-29

All egress from this VM goes through an HTTP proxy
(`HTTPS_PROXY` set; the proxy pool presents rotating Cloudflare-range
addresses). Measured results:

| Probe | Result |
| --- | --- |
| `GET https://mcp-qa.hashkeymerchant.com/health` | **HTTP 403** — Cloudflare "Sorry, you have been blocked" page (Ray ID a62231e78edf445f) |
| `GET /health` with a browser User-Agent | **HTTP 403** |
| `POST /` MCP `initialize` | **HTTP 403** (same Cloudflare block page) |
| `POST /mcp` MCP `tools/list` | **HTTP 403** |
| Project live mode (`HSP_MODE=live npm run demo`) | Fails fast at connect: `HSP MCP HTTP 403` |

So the live QA path is **not reachable from this VM at all** — the
request never reaches the MCP application; Cloudflare's edge rejects
the proxy egress first. This is separate from, and in addition to,
the guide's IP-allowlist requirement.

### Egress IP situation (why allowlisting cannot fix this VM)

Repeated IP-echo probes within seconds returned different addresses,
e.g. `104.29.196.209`, `104.29.194.187`, `104.29.200.237` (IPv4) and
rotating `2606:54c1:1:…` IPv6 addresses; Cloudflare reported yet
another source address (`2606:54c1:1:15c::3ed:78`). **There is no
stable public egress IP for this VM**, so there is no single IP that
could be allowlisted for it.

## Allowlist procedure — remaining steps (for the parent/user)

Per the Agentic Payment Guide, a team must give the organizers its
public egress IP so the HSP QA environment can allowlist it
(communication channel: the hackathon support Telegram group,
https://t.me/+o8jNDBE_cf44NWFl, or the HSK team). To run the LIVE
path, the remaining steps are:

1. Run the agents from a host with a **stable public IP** (e.g. a
   small VPS) — this VM cannot be allowlisted (rotating proxy egress,
   and Cloudflare blocks that egress outright with 403).
2. Send that host's public egress IP to the HSK/HSP team via the
   hackathon Telegram support group and wait for allowlist
   confirmation. **(External message — not sent by this build; left
   for the parent/user.)**
3. From that host, verify `GET https://mcp-qa.hashkeymerchant.com/health`
   returns `{"status":"ok"}`, then run this project with
   `HSP_MODE=live` — no code changes are needed; the same client,
   agents, and guardrails are used.
4. Fund the payer wallet with testnet USDC for the QA settlement
   network reported by `get_chain_config` (for Ethereum Sepolia:
   Circle faucet https://faucet.circle.com/, USDC contract
   `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`).

## Wallet / testnet state measured 2026-11-29

- Payer (user's airdrop wallet, testnet use authorized):
  `0xF845d4F1C05d480a0b6Fe339DE1E0F299B65eA72`
- Ethereum Sepolia (chain id verified on-chain: 11155111):
  balance ≈ 0.001145 ETH (enough gas for a few testnet transactions),
  **0 USDC** — a Circle-faucet claim to this address is the one
  manual step that unlocks the mock gateway's optional real on-chain
  execution (`MOCK_ONCHAIN=1`) and any Sepolia-denominated live test.

### Update — later the same day (2026-11-29)

- The Circle faucet turned out to be **reCAPTCHA-gated** (page source
  shows reCAPTCHA; API endpoints reject unauthenticated programmatic
  requests), so no programmatic claim path exists without a browser.
  The payer was instead funded by a **Uniswap V3 swap on Sepolia**
  (0.00005 ETH → 3.730709 USDC; swap tx
  `0x7d2028807a6dc643ee187a62a7630aff5cb1a13d2b22c5f83a0ec942d8070134`).
- `MOCK_ONCHAIN=1` was then run end-to-end: the mock gateway executed
  the payer's signed EIP-3009 authorization on the official USDC
  contract — settlement tx
  `0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396`
  (0.10 USDC, block 12237295). Full log: DEMO.md Run 4.
- EIP-712 domain finding: Sepolia's test USDC reports
  `name() == "USDC"`, and its `DOMAIN_SEPARATOR()` matches
  `{ name: "USDC", version: "2", chainId: 11155111 }` — **not**
  `"USD Coin"` (the mainnet name). Signing with `"USD Coin"` reverts
  on-chain with `FiatTokenV2: invalid signature`. The mock's
  `domainFor()` was corrected accordingly.
- Balances after that run: payer **3.630709 USDC**, ≈ **0.001094
  ETH**. The live HSP QA path remains blocked exactly as documented
  above (Cloudflare 403 + no allowlistable egress IP).

## Consequence for this submission

The HSP client and both agents are built against the real MCP
interface and are live-ready. Because the live QA server is
unreachable from the build network (edge block + no allowlistable
IP), the runnable demo uses the local fallback mode: a mock MCP
server implementing the identical six tools, clearly labeled
simulated. See README.md and DEMO.md.
