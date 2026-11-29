# AgentPay Relay — Agent-to-Agent Payments with HSP

**HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement (HSP: HashKey Settlement Platform)**

An autonomous agent economy demo: a **Payer Agent** buys a pay-per-call
data service from a **Payee Agent**, and the money moves through the
**HSP Agentic Payment MCP server** — the receiving agent issues
payment terms (a Cart Mandate), the paying agent validates them,
signs an EIP-712 payment authorization, the HSP Gateway executes the
on-chain settlement, and only then is the service delivered.

No human clicks "pay". The payer agent enforces its own guardrails
(spend cap, payee/amount/chain verification) before signing anything.

## The problem

AI agents increasingly need to buy things from each other — data,
compute, content, API calls — but card rails and manual checkouts are
built for humans. Agent-to-agent commerce needs payment terms that
are machine-readable, authorizations that are cryptographically
scoped to one payment, and settlement a machine can verify before it
delivers value. That is exactly the Cart Mandate / Payment Mandate
model (AP2) that HSP implements.

## Architecture

```
┌────────────────┐   GET /service/terms    ┌────────────────────┐
│                │ ───────────────────────▶│                    │
│  Payer Agent   │                         │   Payee Agent      │
│  (Research)    │   POST /service/deliver │   (DataVendor)     │
│                │ ───────────────────────▶│                    │
└──────┬─────────┘                         └─────────┬──────────┘
       │  HSP MCP tools (JSON-RPC)                   │ create_order
       │  get_chain_config · prepare_payment         │ query_payment
       │  finalize_payment · submit_payment          │
       │  query_payment                              │
       ▼                                             ▼
┌──────────────────────────────────────────────────────────────┐
│        HSP Agentic Payment MCP server (QA)                   │
│        https://mcp-qa.hashkeymerchant.com/                   │
│        Cart Mandate → Payment Mandate → Gateway → on-chain   │
└──────────────────────────────────────────────────────────────┘
```

### Flow

1. **Terms** — The Payee Agent creates an HSP order (`create_order`):
   a Cart Mandate quoting **0.10 USD** for one market-snapshot call,
   payable to the payee's address, with an RFC 3339 expiry.
2. **Validation** — The Payer Agent reads `get_chain_config` and
   refuses to continue unless the network, chain id, and settlement
   token match its expectations. It checks the mandate amount against
   its spend cap (0.50 USD), the payee against the terms issuer, and
   the expiry.
3. **Quote & sign** — `prepare_payment` locks the quote
   (`token_total_raw` used exactly as returned) and returns the
   EIP-712 `TransferWithAuthorization` typed data; the payer signs it
   with its testnet wallet.
4. **Settle** — `finalize_payment` (gateway verifies the signature)
   → `submit_payment` (gateway executes on-chain) → the payer polls
   `query_payment` until the payment is `settled`.
5. **Deliver** — The payer presents the settled payment id to the
   Payee Agent, which independently re-checks `query_payment` before
   releasing the paid data payload. Unpaid calls get HTTP 402.

## Running it

Requirements: Node.js ≥ 20. Copy `.env.example` to `.env` if you want
to override defaults. The payer wallet key is read at runtime from
the file named by `AIRDROP_SECRETS_PATH` (a testnet-only wallet);
it is never printed or stored by this code.

```bash
npm install

# Fallback demo (default): local mock HSP MCP server, same interface
npm run demo

# Live demo: official HSP QA MCP server (needs an allowlisted,
# reachable network — see "Live vs fallback" below)
npm run demo:live

# Fallback demo + real Sepolia execution of the signed authorization
# (requires the payer to hold testnet USDC; otherwise it reports the
# faucet step and settles simulated)
npm run demo:onchain
```

Individual pieces: `npm run mock`, `npm run payee`, `npm run payer`.

## Live vs fallback — honest status

- **Live path (`HSP_MODE=live`) is the primary path.** `src/hspClient.js`
  is a real MCP client: it connects to
  `https://mcp-qa.hashkeymerchant.com/`, reads the tool schemas with
  `tools/list`, and refuses to pay if any required tool is missing.
  Both agents run the identical code path in both modes.
- **From the network this project was built on, the live QA server
  cannot be reached**: every request (including `GET /health`) is
  rejected with a Cloudflare HTTP 403 before it reaches the MCP
  application, and the build VM's egress IP rotates through a proxy
  pool, so there is no stable IP to give the organizers for the
  guide's IP allowlist. Full probe evidence: [RESEARCH.md](RESEARCH.md).
- **Fallback (`HSP_MODE=mock`)** therefore ships a local mock MCP
  server (`src/mockHspServer.js`) implementing the same six tools
  with the same names and result shapes. It verifies the payer's real
  EIP-712 signature with `ecrecover`, runs the same mandate state
  machine, and labels every settlement `simulated: true` with
  `tx_hash: null`. **It never invents a transaction hash** and is a
  development/demo fallback — it is *not* an HSP payment.
- With `MOCK_ONCHAIN=1` and a funded payer, the mock gateway executes
  the signed EIP-3009 authorization against the real Sepolia USDC
  contract, producing a genuine tx hash (still labeled as executed by
  the local gateway simulator, not by HSP). **This has been run
  successfully** — see DEMO.md Run 4: settlement tx
  `0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396`
  (0.10 USDC on the official Sepolia USDC contract, verified via
  RPC). The payer's USDC was obtained by swapping a small amount of
  Sepolia ETH on Uniswap V3, because the official Circle faucet is
  gated by an interactive reCAPTCHA and cannot be claimed
  programmatically (details in DEMO.md).

To go live: run from a host with a stable public IP, send that IP to
the HSK team for QA allowlisting (hackathon Telegram group), confirm
`GET /health` returns `{"status":"ok"}`, then `npm run demo:live`.

## On-chain proof (Ethereum Sepolia)

- **Settlement tx** — the payer's signed EIP-3009 authorization
  executed against the official Sepolia USDC contract
  (`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`), transferring
  exactly 0.10 USDC from the payer agent to the payee agent:
  https://sepolia.etherscan.io/tx/0xc9557478dfd843ea34a9ff70a4154207f971396a45b1a79eec9eb8d89c17a396
  (block 12237295, verified independently via public RPC).
- **Funding** — the payer's testnet USDC came from a programmatic
  Uniswap V3 Sepolia swap (the Circle faucet is captcha-gated):
  https://sepolia.etherscan.io/tx/0x7d2028807a6dc643ee187a62a7630aff5cb1a13d2b22c5f83a0ec942d8070134
- Honest labeling: this settlement was executed by the local gateway
  simulator in fallback mode, **not** by the live HSP gateway, which
  is unreachable from the build network (see above and DEMO.md
  Run 4 for the full transcript and verification).

## Safety

- **Testnet/QA only.** Chain guards assert Ethereum Sepolia
  (11155111) before signing or broadcasting; the code has no mainnet
  path.
- The payer agent caps a single payment at `PAYER_MAX_USD` (default
  0.50) and cross-checks quote vs mandate vs payee before signing.
- No credentials are stored in this repo; the wallet key stays in its
  external secrets file and is loaded in memory at runtime only.

## Roadmap

- Run the live HSP QA flow end-to-end from an allowlisted host and
  record the real settlement tx (HashKey Chain testnet / Sepolia as
  reported by `get_chain_config`).
- Multi-service catalog: several payee agents with per-service
  pricing, and payer-side price comparison before committing.
- Reusable mandates for subscriptions (recurring agent services) with
  per-period caps, building on HSP reusable payment orders.
- Delivery receipts anchored on HSK Chain (settlement hash +
  mandate hash) for auditable agent commerce.
- Pluggable wallet backends (OKX Agentic Wallet per the HSP guide,
  smart-account session keys with hard spend limits).

## Layout

```
src/config.js        environment & guardrail configuration
src/hspClient.js     MCP client (identical for live and mock)
src/mockHspServer.js local fallback MCP server (same six HSP tools)
src/payeeAgent.js    DataVendor Agent: issues terms, delivers on proof
src/payerAgent.js    Research Agent: validates, signs, pays, redeems
src/wallet.js        runtime-only testnet wallet loading + chain guard
src/demo.js          end-to-end orchestrator with a readable transcript
RESEARCH.md          HSP interface research + reachability evidence
DEMO.md              recorded demo runs
```

Built for the HSK Chain Horizon Hackathon (Seoul edition), 2026.

## License

MIT — see [LICENSE](LICENSE).
