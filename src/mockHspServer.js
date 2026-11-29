// Local mock of the official HSP Agentic Payment MCP server.
//
// It implements the SAME six tools with the SAME names and result
// shapes the live QA server exposes (get_chain_config, create_order,
// prepare_payment, finalize_payment, submit_payment, query_payment),
// so the agents run an identical code path in both modes.
//
// This mock exists because the live QA endpoint currently cannot be
// reached from every environment (IP allowlisting + edge filtering).
// It is a FALLBACK for local development and demos — a settlement
// reported by this mock is a SIMULATED gateway settlement and is
// always labeled as such. No transaction hash is ever invented:
// tx_hash stays null unless a real on-chain execution happened
// (optional MOCK_ONCHAIN=1 path, which broadcasts the payer's signed
// EIP-3009 authorization to Sepolia USDC when the payer is funded).
import http from "node:http";
import { randomUUID } from "node:crypto";
import { ethers } from "ethers";
import { config } from "./config.js";
import { getProvider } from "./wallet.js";

const CHAIN = {
  network: "Ethereum Sepolia",
  chain_id: config.expectedChainId,
  contract_address: config.usdcAddress,
  coin: "USDC",
  decimals: 6,
};

const USDC_ABI = [
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
  "function balanceOf(address) view returns (uint256)",
];

const orders = new Map(); // flow_id -> order
const payments = new Map(); // payment_mandate_id -> payment

function toolResult(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj) }] };
}

function domainFor(chainId) {
  // EIP-712 domain of the settlement token. Verified on-chain against
  // the Sepolia USDC contract: its DOMAIN_SEPARATOR() equals the
  // separator for { name: "USDC", version: "2" } — note the Sepolia
  // test token reports name() == "USDC" (mainnet USDC uses
  // "USD Coin", which the real contract rejects with
  // "FiatTokenV2: invalid signature").
  return {
    name: "USDC",
    version: "2",
    chainId,
    verifyingContract: config.usdcAddress,
  };
}
const AUTH_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

const TOOLS = {
  get_chain_config: {
    description: "Return the active settlement network, chain id, token contract and coin.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => ({ ...CHAIN, gateway: "mock-hsp", environment: "QA-simulated" }),
  },

  create_order: {
    description: "Merchant creates a Cart Mandate (payment terms) for the payer agent.",
    inputSchema: {
      type: "object",
      properties: {
        merchant_name: { type: "string" },
        amount: { type: "string", description: "Amount in USD, e.g. \"0.10\"" },
        description: { type: "string" },
        payee_address: { type: "string" },
        expiry_minutes: { type: "number" },
      },
      required: ["merchant_name", "amount", "payee_address"],
    },
    handler: async (a) => {
      const id = randomUUID().replace(/-/g, "").slice(0, 24);
      const now = new Date();
      const expiry = new Date(now.getTime() + (a.expiry_minutes || 120) * 60000);
      const order = {
        cart_mandate_id: `cm_${id}`,
        payment_request_id: `pr_${id}`,
        flow_id: `fl_${id}`,
        status: "created",
        cart_mandate: {
          merchant_name: a.merchant_name,
          description: a.description || "",
          amount: a.amount,
          currency: "USD",
          asset: CHAIN.coin,
          network: CHAIN.network,
          chain_id: CHAIN.chain_id,
          payee: a.payee_address,
          issued_at: now.toISOString(),
          expiry: expiry.toISOString(),
        },
      };
      orders.set(order.flow_id, order);
      return {
        cart_mandate_id: order.cart_mandate_id,
        payment_request_id: order.payment_request_id,
        flow_id: order.flow_id,
        payment_url: `https://checkout.mock-hsp.local/flow/${order.flow_id}`,
        status: order.status,
        cart_mandate: order.cart_mandate,
      };
    },
  },

  prepare_payment: {
    description: "Lock a quote for a flow and return the EIP-712 authorization to sign.",
    inputSchema: {
      type: "object",
      properties: {
        flow_id: { type: "string" },
        payer_address: { type: "string" },
      },
      required: ["flow_id", "payer_address"],
    },
    handler: async (a) => {
      const order = orders.get(a.flow_id);
      if (!order) throw new Error(`unknown flow_id ${a.flow_id}`);
      const raw = ethers.parseUnits(order.cart_mandate.amount, CHAIN.decimals);
      const validAfter = 0;
      const validBefore = Math.floor(Date.now() / 1000) + 30 * 60;
      const nonce = ethers.hexlify(ethers.randomBytes(32));
      const authorization = {
        from: a.payer_address,
        to: order.cart_mandate.payee,
        value: raw.toString(),
        validAfter,
        validBefore,
        nonce,
      };
      const payment = {
        payment_mandate_id: order.payment_request_id,
        flow_id: order.flow_id,
        payer: a.payer_address,
        payee: order.cart_mandate.payee,
        token_total_raw: raw.toString(),
        authorization,
        status: "prepared",
        simulated: true,
        tx_hash: null,
      };
      payments.set(payment.payment_mandate_id, payment);
      return {
        payment_request_id: order.payment_request_id,
        token_total_raw: raw.toString(),
        token_symbol: CHAIN.coin,
        payee_address: order.cart_mandate.payee,
        quote_expires_at: new Date(validBefore * 1000).toISOString(),
        typed_data: {
          domain: domainFor(CHAIN.chain_id),
          types: AUTH_TYPES,
          value: authorization,
        },
      };
    },
  },

  finalize_payment: {
    description: "Verify the payer's EIP-712 signature and finalize the Payment Mandate.",
    inputSchema: {
      type: "object",
      properties: {
        flow_id: { type: "string" },
        payer_address: { type: "string" },
        signature: { type: "string" },
      },
      required: ["flow_id", "payer_address", "signature"],
    },
    handler: async (a) => {
      const order = orders.get(a.flow_id);
      if (!order) throw new Error(`unknown flow_id ${a.flow_id}`);
      const payment = payments.get(order.payment_request_id);
      if (!payment || payment.status !== "prepared") {
        throw new Error("payment is not in prepared state");
      }
      const recovered = ethers.verifyTypedData(
        domainFor(CHAIN.chain_id),
        AUTH_TYPES,
        payment.authorization,
        a.signature,
      );
      if (recovered.toLowerCase() !== a.payer_address.toLowerCase()) {
        throw new Error(`signature mismatch: recovered ${recovered}`);
      }
      payment.signature = a.signature;
      payment.status = "authorized";
      return { payment_mandate_id: payment.payment_mandate_id, status: payment.status };
    },
  },

  submit_payment: {
    description: "Submit the finalized Payment Mandate to the gateway for on-chain execution.",
    inputSchema: {
      type: "object",
      properties: { payment_mandate_id: { type: "string" } },
      required: ["payment_mandate_id"],
    },
    handler: async (a) => {
      const payment = payments.get(a.payment_mandate_id);
      if (!payment) throw new Error(`unknown payment_mandate_id ${a.payment_mandate_id}`);
      if (payment.status !== "authorized") {
        throw new Error(`cannot submit from state ${payment.status}`);
      }
      payment.status = "submitted";
      payment.submitted_at = new Date().toISOString();
      payment.settleAt = Date.now() + 4000; // simulated gateway latency
      return { payment_mandate_id: payment.payment_mandate_id, status: payment.status };
    },
  },

  query_payment: {
    description: "Poll the settlement status of a payment.",
    inputSchema: {
      type: "object",
      properties: { payment_mandate_id: { type: "string" } },
      required: ["payment_mandate_id"],
    },
    handler: async (a) => {
      const payment = payments.get(a.payment_mandate_id);
      if (!payment) throw new Error(`unknown payment_mandate_id ${a.payment_mandate_id}`);
      if (payment.status === "submitted" && Date.now() >= payment.settleAt) {
        await settle(payment);
      }
      return {
        payment_mandate_id: payment.payment_mandate_id,
        status: payment.status,
        tx_hash: payment.tx_hash,
        simulated: payment.simulated,
        settled_at: payment.settled_at || null,
        note: payment.settle_note || null,
      };
    },
  },
};

async function settle(payment) {
  // Optional: execute the signed EIP-3009 authorization for real on
  // Sepolia. Requires the payer to be funded with testnet USDC and a
  // gas-paying signer; here the payer submits its own authorization.
  if (config.mockOnchain) {
    try {
      const { loadPayerWallet } = await import("./wallet.js");
      const provider = await getProvider();
      const payer = loadPayerWallet(provider);
      const usdc = new ethers.Contract(config.usdcAddress, USDC_ABI, payer);
      const bal = await usdc.balanceOf(payer.address);
      if (bal < BigInt(payment.token_total_raw)) {
        payment.settle_note =
          "On-chain execution skipped: payer holds no testnet USDC (Circle faucet step pending). Simulated settlement applied.";
      } else {
        const sig = ethers.Signature.from(payment.signature);
        const tx = await usdc.transferWithAuthorization(
          payment.authorization.from,
          payment.authorization.to,
          BigInt(payment.authorization.value),
          payment.authorization.validAfter,
          payment.authorization.validBefore,
          payment.authorization.nonce,
          sig.v,
          sig.r,
          sig.s,
        );
        const receipt = await tx.wait();
        payment.tx_hash = receipt.hash;
        payment.simulated = false;
        payment.settle_note = "Signed EIP-3009 authorization executed on Ethereum Sepolia.";
      }
    } catch (err) {
      payment.settle_note = `On-chain execution failed (${err.message.slice(0, 120)}); simulated settlement applied.`;
    }
  }
  payment.status = "settled";
  payment.settled_at = new Date().toISOString();
}

export function startMockHspServer(port = config.mockPort) {
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const reply = (obj, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(obj ? JSON.stringify(obj) : "");
      };
      if (msg.method === "initialize") {
        reply({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "mock-hsp-agentic-payment", version: "0.1.0" },
          },
        });
      } else if (msg.method === "notifications/initialized") {
        reply(null, 202);
      } else if (msg.method === "tools/list") {
        reply({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: Object.entries(TOOLS).map(([name, t]) => ({
              name,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          },
        });
      } else if (msg.method === "tools/call") {
        const tool = TOOLS[msg.params?.name];
        if (!tool) {
          reply({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: `unknown tool ${msg.params?.name}` }],
              isError: true,
            },
          });
          return;
        }
        try {
          const out = await tool.handler(msg.params.arguments || {});
          reply({ jsonrpc: "2.0", id: msg.id, result: toolResult(out) });
        } catch (err) {
          reply({
            jsonrpc: "2.0",
            id: msg.id,
            result: { content: [{ type: "text", text: err.message }], isError: true },
          });
        }
      } else {
        reply({
          jsonrpc: "2.0",
          id: msg.id ?? null,
          error: { code: -32601, message: `method not found: ${msg.method}` },
        });
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await startMockHspServer();
  console.log(`mock HSP MCP server listening on http://127.0.0.1:${config.mockPort}/`);
}
