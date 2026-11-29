// Runtime configuration for the Track 2 A2A payment demo.
// All values come from environment variables; see .env.example.
import path from "node:path";
import os from "node:os";

export const config = {
  // "live"  -> talk to the official HSP QA MCP server
  // "mock"  -> talk to the local mock MCP server (same tool interface)
  hspMode: (process.env.HSP_MODE || "mock").toLowerCase(),
  hspLiveUrl: process.env.HSP_MCP_URL || "https://mcp-qa.hashkeymerchant.com/",
  mockPort: Number(process.env.MOCK_HSP_PORT || 8791),
  payeePort: Number(process.env.PAYEE_PORT || 8792),
  // Settlement network used by the demo (Ethereum Sepolia testnet only).
  rpcUrl: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
  expectedChainId: 11155111,
  usdcAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", // official USDC, Ethereum Sepolia
  // Path to the JSON file holding the testnet-only airdrop wallet key.
  // The key is read at runtime and NEVER written anywhere by this code.
  secretsPath:
    process.env.AIRDROP_SECRETS_PATH ||
    path.join(os.homedir(), "workspace", "airdrop-wallet", "secrets.json"),
  // Payer agent guardrails.
  maxPaymentUsd: Number(process.env.PAYER_MAX_USD || "0.50"),
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS || 3000),
  pollTimeoutMs: Number(process.env.POLL_TIMEOUT_MS || 90000),
  // Mock gateway only: try to execute the signed EIP-3009 authorization
  // on Sepolia for a real tx hash (skipped automatically if the payer
  // holds no testnet USDC).
  mockOnchain: process.env.MOCK_ONCHAIN === "1",
};

export const mockBaseUrl = `http://127.0.0.1:${config.mockPort}/`;
export const payeeBaseUrl = `http://127.0.0.1:${config.payeePort}`;
export const hspBaseUrl =
  config.hspMode === "live" ? config.hspLiveUrl : mockBaseUrl;
