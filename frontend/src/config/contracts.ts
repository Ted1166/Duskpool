// Addresses from the price-conversion-fix Sepolia deployment (see ../../README.md).
export const DUSKPOOL_INTENT_ADDRESS = "0x9156126Fb71aa426ba4BccF6A8D0b18D02454673";
export const SETTLEMENT_ROUTER_ADDRESS = "0xBa34A55c51586f39AfA3fD2BaD37C8aD64F5092B";
export const SEPOLIA_CHAIN_ID = 11155111;

// ABI hand-derived directly from our own DuskpoolIntent.sol -- not guessed.
// Important: Solidity custom value types (euint256, ebool) both wrap a
// bytes32 under the hood, so they erase to `bytes32` at the ABI level. Same
// for externalEuint256 -- the SDK's encryptInput() returns a handle that is
// itself just a bytes32 hex string, which lines up with this directly.
export const DUSKPOOL_INTENT_ABI = [
  "function submitIntent(address tokenIn, address tokenOut, bytes32 encAmountIn, bytes amountInProof, bytes32 encMinOut, bytes minOutProof) external returns (uint256 intentId)",
  "function closeBatch(address tokenA, address tokenB) external",
  "function revealResidual(address tokenA, address tokenB, uint64 batchId, bytes residualAmountProof, bytes residualIsBuyProof) external",
  "function pairKey(address tokenA, address tokenB) public pure returns (bytes32)",
  "function currentBatchId(bytes32) public view returns (uint64)",
  "function batchOpenedAtBlock(bytes32) public view returns (uint256)",
  "function BATCH_BLOCK_WINDOW() public view returns (uint256)",
  "function keeper() public view returns (address)",
  "function settlementRouter() public view returns (address)",
  "function nextIntentId() public view returns (uint256)",
  "function batches(bytes32, uint64) public view returns (bytes32 sellFlow, bytes32 buyFlow, uint256 intentCount, bool closed, bytes32 residualAmountHandle, bytes32 residualIsBuyHandle, uint256 residualAmount, bool residualIsBuy, bool residualRevealed)",
  "event IntentSubmitted(uint256 indexed intentId, address indexed user, bytes32 indexed pairKey, uint64 batchId)",
  "event BatchClosed(bytes32 indexed pairKey, uint64 indexed batchId, uint256 intentCount)",
  "event ResidualRevealed(bytes32 indexed pairKey, uint64 indexed batchId, uint256 amount, bool isBuy)",
] as const;

// A couple of well-known Sepolia test tokens for the intent form.
// VERIFY these addresses are still live test deployments before the demo.
//
// ⚠️ KNOWN LIMITATION, not yet fixed at the contract level: DuskpoolIntent's
// netting math compares sellFlow (accumulated in token0 units) against
// buyFlow (accumulated in token1 units) directly, with no price conversion.
// For WETH/USDC specifically that means comparing raw 18-decimal WETH
// amounts against raw 6-decimal USDC amounts as if they were the same
// number -- the residual will not be economically meaningful with this pair
// until the contract applies a real price ratio (e.g. via Uniswap's own
// getReserves() + Nox.mul/div) before comparing. Safe to use for exercising
// the encryption/reveal pipeline; NOT safe to treat the resulting residual
// amount as correct for an actual demo of "netting saves you money."
export const DEMO_TOKENS = [
  { symbol: "WETH", address: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14", decimals: 18 },
  { symbol: "USDC", address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", decimals: 6 },
] as const;

export type DemoToken = (typeof DEMO_TOKENS)[number];

/// Real canonical token0/token1 ordering -- matches DuskpoolIntent.pairKey()'s
/// own logic exactly (lower address value = token0), via BigInt comparison
/// rather than assuming array order. This is what was actually wrong before:
/// the UI assumed DEMO_TOKENS[0] (WETH) was always token0, but WETH's address
/// is numerically LARGER than USDC's, making USDC the real token0 for this
/// specific pair.
export function canonicalOrder(a: DemoToken, b: DemoToken): [DemoToken, DemoToken] {
  return BigInt(a.address) < BigInt(b.address) ? [a, b] : [b, a];
}
