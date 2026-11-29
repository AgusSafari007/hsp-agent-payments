// Payer Agent — "Research Agent".
// Autonomously buys the DataVendor Agent's pay-per-call service:
//   1. reads the chain config from HSP and validates the network
//   2. fetches the payee's payment terms (Cart Mandate)
//   3. validates amount / payee / expiry against its own guardrails
//   4. prepare_payment -> locks the quote + EIP-712 authorization
//   5. signs the authorization with its testnet wallet
//   6. finalize_payment -> submit_payment -> poll query_payment
//   7. presents the settled payment as proof and receives the service
import { ethers } from "ethers";
import { config, hspBaseUrl, payeeBaseUrl } from "./config.js";
import { HspClient, HSP_TOOLS } from "./hspClient.js";
import { getProvider, loadPayerWallet } from "./wallet.js";

const log = (...a) => console.log("[payer]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runPayerAgent({ payeeUrl = payeeBaseUrl } = {}) {
  const provider = await getProvider();
  const wallet = loadPayerWallet(provider);
  log(`wallet ${wallet.address} (Ethereum Sepolia, chain ${config.expectedChainId})`);

  const hsp = new HspClient(hspBaseUrl, { name: "payer-agent" });
  await hsp.connect();
  hsp.requireTools(HSP_TOOLS);
  log(`connected to HSP MCP at ${hspBaseUrl} — tools: ${[...hsp.tools.keys()].join(", ")}`);

  // 1. Chain config validation
  const chain = await hsp.callTool("get_chain_config", {});
  log("get_chain_config:", JSON.stringify(chain));
  if (Number(chain.chain_id) !== config.expectedChainId) {
    throw new Error(`Chain guard: HSP config chain ${chain.chain_id} != expected ${config.expectedChainId}`);
  }
  if (chain.contract_address.toLowerCase() !== config.usdcAddress.toLowerCase()) {
    throw new Error(`Chain guard: unexpected settlement token ${chain.contract_address}`);
  }

  // 2. Fetch payment terms from the payee agent
  const termsRes = await fetch(`${payeeUrl}/service/terms`);
  if (!termsRes.ok) throw new Error(`payee terms HTTP ${termsRes.status}`);
  const terms = await termsRes.json();
  const cm = terms.cart_mandate;
  log(`terms received: ${cm.amount} ${cm.currency} -> payee ${cm.payee}, flow ${terms.flow_id}`);

  // 3. Guardrails
  const amount = Number(cm.amount);
  if (!(amount > 0) || amount > config.maxPaymentUsd) {
    throw new Error(`Guardrail: amount ${cm.amount} exceeds cap ${config.maxPaymentUsd} USD`);
  }
  if (cm.payee.toLowerCase() !== terms.payee_address.toLowerCase()) {
    throw new Error("Guardrail: cart mandate payee does not match payee agent address");
  }
  if (new Date(cm.expiry).getTime() < Date.now()) {
    throw new Error("Guardrail: cart mandate already expired");
  }

  // 4. Prepare payment (locked quote + authorization to sign)
  const prepared = await hsp.callTool("prepare_payment", {
    flow_id: terms.flow_id,
    payer_address: wallet.address,
  });
  const expectedRaw = ethers.parseUnits(cm.amount, Number(chain.decimals ?? 6)).toString();
  if (prepared.token_total_raw !== expectedRaw) {
    throw new Error(`Guardrail: quote ${prepared.token_total_raw} != mandate amount ${expectedRaw}`);
  }
  if (prepared.payee_address.toLowerCase() !== cm.payee.toLowerCase()) {
    throw new Error("Guardrail: quote payee mismatch");
  }
  log(`prepare_payment: quote locked at ${prepared.token_total_raw} raw ${prepared.token_symbol}, expires ${prepared.quote_expires_at}`);

  // 5. Sign the EIP-712 authorization
  const td = prepared.typed_data;
  const signature = await wallet.signTypedData(td.domain, td.types, td.value);
  log("signed EIP-712 TransferWithAuthorization with the payer wallet");

  // 6. Finalize + submit + poll
  const finalized = await hsp.callTool("finalize_payment", {
    flow_id: terms.flow_id,
    payer_address: wallet.address,
    signature,
  });
  log(`finalize_payment: ${finalized.payment_mandate_id} -> ${finalized.status}`);

  const submitted = await hsp.callTool("submit_payment", {
    payment_mandate_id: finalized.payment_mandate_id,
  });
  log(`submit_payment: ${submitted.payment_mandate_id} -> ${submitted.status}`);

  const deadline = Date.now() + config.pollTimeoutMs;
  let status;
  for (;;) {
    status = await hsp.callTool("query_payment", {
      payment_mandate_id: finalized.payment_mandate_id,
    });
    log(`query_payment: ${status.status}${status.simulated ? " (simulated gateway)" : ""}`);
    if (status.status === "settled") break;
    if (status.status === "failed") throw new Error("Payment failed at the gateway");
    if (Date.now() > deadline) throw new Error("Timed out waiting for settlement");
    await sleep(config.pollIntervalMs);
  }

  // 7. Redeem the service with the settlement proof
  const deliverRes = await fetch(`${payeeUrl}/service/deliver`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payment_mandate_id: finalized.payment_mandate_id }),
  });
  const delivery = await deliverRes.json();
  if (!deliverRes.ok || !delivery.delivered) {
    throw new Error(`Service delivery failed: ${JSON.stringify(delivery)}`);
  }
  log("service delivered:", JSON.stringify(delivery.data));

  return {
    chain,
    terms,
    prepared: { token_total_raw: prepared.token_total_raw, token_symbol: prepared.token_symbol },
    payment_mandate_id: finalized.payment_mandate_id,
    settlement: status,
    delivery,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await runPayerAgent();
  console.log(JSON.stringify(result, null, 2));
}
