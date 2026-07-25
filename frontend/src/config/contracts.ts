// Addresses from the actual Sepolia deployment (see ../../README.md).
export const DUSKPOOL_INTENT_ADDRESS = "0xe05e2Bb4EB80BfdcdDdBBd856050a5281fF7d3a3";
export const SETTLEMENT_ROUTER_ADDRESS = "0xa642387Da0768fa6E6A52e668Dc2BB307bE0c073";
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

// A couple of well-known Sepolia test tokens for the intent form. Swap these
// for whatever pair you actually want to demo -- WETH/USDC is just a
// reasonable, recognizable default. VERIFY these addresses are still live
// test deployments before the actual demo.
export const DEMO_TOKENS = [
  { symbol: "WETH", address: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14", decimals: 18 },
  { symbol: "USDC", address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", decimals: 6 },
] as const;
