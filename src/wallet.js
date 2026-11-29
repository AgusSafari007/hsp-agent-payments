// Testnet wallet loading.
// The private key is read from the airdrop wallet secrets file at
// runtime only. It is never printed, logged, or written to disk by
// this project. TESTNET ONLY: every code path verifies the chain id
// before signing or broadcasting.
import fs from "node:fs";
import { ethers } from "ethers";
import { config } from "./config.js";

export function loadPayerWallet(provider) {
  const raw = JSON.parse(fs.readFileSync(config.secretsPath, "utf8"));
  if (!raw.private_key || !raw.address) {
    throw new Error(`Secrets file ${config.secretsPath} lacks private_key/address`);
  }
  const wallet = new ethers.Wallet(raw.private_key, provider);
  if (wallet.address.toLowerCase() !== String(raw.address).toLowerCase()) {
    throw new Error("Derived address does not match the secrets file address");
  }
  return wallet;
}

export async function getProvider() {
  const provider = new ethers.JsonRpcProvider(config.rpcUrl);
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== config.expectedChainId) {
    throw new Error(
      `Chain guard: RPC reports chain ${network.chainId}, expected ${config.expectedChainId} (Ethereum Sepolia). Refusing to continue.`,
    );
  }
  return provider;
}
