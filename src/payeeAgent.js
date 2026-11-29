// Payee Agent — "DataVendor Agent".
// Sells a pay-per-call data service. It issues HSP payment terms
// (a Cart Mandate via create_order) and only delivers the service
// after the HSP gateway reports the payment as settled.
import http from "node:http";
import { ethers } from "ethers";
import { config, hspBaseUrl } from "./config.js";
import { HspClient, HSP_TOOLS } from "./hspClient.js";

export const SERVICE = {
  id: "market-snapshot",
  name: "Crypto Market Snapshot (per call)",
  priceUsd: "0.10",
  merchantName: "Safari DataVendor Agent",
};

export async function startPayeeAgent(port = config.payeePort) {
  // Ephemeral payee identity for the demo run (testnet only, key is
  // generated in memory and never persisted anywhere).
  const payeeWallet = ethers.Wallet.createRandom();
  const hsp = new HspClient(hspBaseUrl, { name: "payee-agent" });
  await hsp.connect();
  hsp.requireTools(HSP_TOOLS);

  let currentTerms = null;

  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    try {
      if (req.method === "GET" && req.url === "/service/terms") {
        const order = await hsp.callTool("create_order", {
          merchant_name: SERVICE.merchantName,
          amount: SERVICE.priceUsd,
          description: SERVICE.name,
          payee_address: payeeWallet.address,
          expiry_minutes: 120,
        });
        currentTerms = order;
        send(200, {
          service: SERVICE,
          payee_address: payeeWallet.address,
          flow_id: order.flow_id,
          cart_mandate_id: order.cart_mandate_id,
          payment_request_id: order.payment_request_id,
          cart_mandate: order.cart_mandate,
        });
      } else if (req.method === "POST" && req.url === "/service/deliver") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", async () => {
          try {
            const { payment_mandate_id } = JSON.parse(body || "{}");
            if (!payment_mandate_id) return send(400, { error: "payment_mandate_id required" });
            const status = await hsp.callTool("query_payment", { payment_mandate_id });
            if (status.status !== "settled") {
              return send(402, {
                error: "payment not settled",
                payment_status: status.status,
              });
            }
            send(200, {
              delivered: true,
              service: SERVICE.id,
              payment_mandate_id,
              settlement: {
                tx_hash: status.tx_hash,
                simulated: status.simulated,
                settled_at: status.settled_at,
              },
              data: {
                pair: "HSK/USDT",
                snapshot_at: new Date().toISOString(),
                last_price: "0.7421",
                change_24h_pct: "+2.31",
                note: "Demo payload from the DataVendor Agent, released only after verified HSP settlement.",
              },
            });
          } catch (err) {
            send(500, { error: err.message });
          }
        });
      } else if (req.method === "GET" && req.url === "/health") {
        send(200, { status: "ok", payee_address: payeeWallet.address });
      } else {
        send(404, { error: "not found" });
      }
    } catch (err) {
      send(500, { error: err.message });
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { server, payeeAddress: payeeWallet.address, getTerms: () => currentTerms };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { payeeAddress } = await startPayeeAgent();
  console.log(`payee agent listening on http://127.0.0.1:${config.payeePort} (payee ${payeeAddress})`);
}
