// End-to-end demo orchestrator.
//
//   HSP_MODE=mock (default)  start the local mock HSP MCP server,
//                            then the payee agent, then run the payer.
//   HSP_MODE=live            skip the mock; both agents talk to the
//                            official HSP QA MCP server. From networks
//                            that are not allowlisted / are edge-blocked
//                            this fails fast with the HTTP status — see
//                            RESEARCH.md for the recorded evidence.
//
// Transcript prints the full A2A flow:
//   terms issued -> payment executed -> settlement verified -> service delivered
import { config } from "./config.js";
import { startMockHspServer } from "./mockHspServer.js";
import { startPayeeAgent } from "./payeeAgent.js";
import { runPayerAgent } from "./payerAgent.js";

console.log("=".repeat(72));
console.log("HSK Chain Horizon Hackathon — Track 2: Agent Payments & A2A Settlement");
console.log(`HSP mode: ${config.hspMode.toUpperCase()}${config.hspMode === "mock" ? " (local fallback — NOT the live HSP gateway)" : ""}`);
console.log("=".repeat(72));

let mockServer = null;
if (config.hspMode === "mock") {
  mockServer = await startMockHspServer();
  console.log(`[demo] mock HSP MCP server up on 127.0.0.1:${config.mockPort}`);
}

try {
  const { server: payeeServer, payeeAddress } = await startPayeeAgent();
  console.log(`[demo] payee agent up on 127.0.0.1:${config.payeePort} (payee ${payeeAddress})`);
  try {
    const result = await runPayerAgent();
    console.log("-".repeat(72));
    console.log("DEMO RESULT");
    console.log(`  service        : ${result.terms.cart_mandate.description}`);
    console.log(`  amount         : ${result.terms.cart_mandate.amount} ${result.terms.cart_mandate.currency} (${result.prepared.token_total_raw} raw ${result.prepared.token_symbol})`);
    console.log(`  payment id     : ${result.payment_mandate_id}`);
    console.log(`  settlement     : ${result.settlement.status} @ ${result.settlement.settled_at}`);
    console.log(`  simulated      : ${result.settlement.simulated}`);
    console.log(`  tx hash        : ${result.settlement.tx_hash || "(none — simulated gateway settlement)"}`);
    if (result.settlement.tx_hash) {
      console.log(`  explorer       : https://sepolia.etherscan.io/tx/${result.settlement.tx_hash}`);
    }
    if (result.settlement.note) console.log(`  note           : ${result.settlement.note}`);
    console.log(`  service output : ${JSON.stringify(result.delivery.data)}`);
    console.log("-".repeat(72));
    console.log("FLOW COMPLETE: terms issued -> payment executed -> settlement verified -> service delivered");
  } finally {
    payeeServer.close();
  }
} catch (err) {
  console.error(`[demo] FAILED: ${err.message}`);
  if (config.hspMode === "live") {
    console.error("[demo] The live HSP QA path could not be used from this network (see RESEARCH.md). Re-run with HSP_MODE=mock for the local fallback demo.");
  }
  process.exitCode = 1;
} finally {
  if (mockServer) mockServer.close();
}
