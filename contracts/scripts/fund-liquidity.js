// Funds SettlementRouter with test WETH AND USDC so revealResidual() can
// execute a trade regardless of which direction the residual ends up --
// depending on the relative size of two opposing intents, the pool could
// need to trade either token0->token1 or token1->token0. Per the documented
// stopgap in SettlementRouter.sol (depositLiquidity()) -- NOT the final
// design, just what unblocks testing until real IERC20ToERC7984Wrapper
// custody exists.
//
// USDC can't be "wrapped" the way WETH can -- get some free Sepolia USDC
// first from Circle's official faucet (https://faucet.circle.com, 20 USDC
// per address per 2 hours) before running this, or the USDC funding step
// below will just tell you to and skip itself.
//
// Usage: npx hardhat run scripts/fund-liquidity.js --network sepolia

import { network } from "hardhat";

const WETH_ADDRESS = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14";
const USDC_ADDRESS = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"; // real Circle Sepolia USDC, confirmed against developers.circle.com/stablecoins/usdc-contract-addresses

// Amounts to fund. Comfortably above what a small manual test would need,
// with room for a few runs before refunding.
const WETH_FUND_AMOUNT = 10n ** 16n; // 0.01 WETH
const USDC_FUND_AMOUNT = 10n * 10n ** 6n; // 10 USDC (6 decimals)

const WETH_ABI = [
  "function deposit() payable",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
];
const USDC_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
];

const DUSKPOOL_INTENT_ABI = ["function settlementRouter() view returns (address)"];
const SETTLEMENT_ROUTER_ABI = ["function depositLiquidity(address token, uint256 amount)"];

async function main() {
  const { ethers } = await network.getOrCreate();
  const [keeper] = await ethers.getSigners();

  // Price-conversion-fix Sepolia deployment.
  const DUSKPOOL_INTENT_ADDRESS = "0x9156126Fb71aa426ba4BccF6A8D0b18D02454673";

  const intent = new ethers.Contract(DUSKPOOL_INTENT_ADDRESS, DUSKPOOL_INTENT_ABI, keeper);
  const settlementRouterAddress = await intent.settlementRouter();
  console.log("SettlementRouter:", settlementRouterAddress);

  const router = new ethers.Contract(settlementRouterAddress, SETTLEMENT_ROUTER_ABI, keeper);

  // --- WETH ---
  const weth = new ethers.Contract(WETH_ADDRESS, WETH_ABI, keeper);
  const wethBalance = await weth.balanceOf(keeper.address);
  if (wethBalance < WETH_FUND_AMOUNT) {
    console.log(`Wrapping ${WETH_FUND_AMOUNT} wei of ETH into WETH...`);
    const wrapTx = await weth.deposit({ value: WETH_FUND_AMOUNT });
    await wrapTx.wait();
    console.log("Wrapped:", wrapTx.hash);
  } else {
    console.log("Keeper already holds enough WETH, skipping wrap.");
  }
  console.log("Approving SettlementRouter for WETH...");
  const wethApproveTx = await weth.approve(settlementRouterAddress, WETH_FUND_AMOUNT);
  await wethApproveTx.wait();
  console.log("Depositing WETH liquidity...");
  const wethDepositTx = await router.depositLiquidity(WETH_ADDRESS, WETH_FUND_AMOUNT);
  await wethDepositTx.wait();
  console.log("WETH deposited:", wethDepositTx.hash);

  // --- USDC ---
  const usdc = new ethers.Contract(USDC_ADDRESS, USDC_ABI, keeper);
  const usdcBalance = await usdc.balanceOf(keeper.address);
  if (usdcBalance < USDC_FUND_AMOUNT) {
    console.log(
      `\nKeeper only holds ${usdcBalance} of the ${USDC_FUND_AMOUNT} USDC (6 decimals) needed.\n` +
      `Get free testnet USDC from https://faucet.circle.com for address ${keeper.address},\n` +
      `then re-run this script -- the WETH funding above already went through and won't repeat.`
    );
    return;
  }
  console.log("Approving SettlementRouter for USDC...");
  const usdcApproveTx = await usdc.approve(settlementRouterAddress, USDC_FUND_AMOUNT);
  await usdcApproveTx.wait();
  console.log("Depositing USDC liquidity...");
  const usdcDepositTx = await router.depositLiquidity(USDC_ADDRESS, USDC_FUND_AMOUNT);
  await usdcDepositTx.wait();
  console.log("USDC deposited:", usdcDepositTx.hash);

  console.log(`\nDone. SettlementRouter now holds WETH and USDC -- ready for either trade direction.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
