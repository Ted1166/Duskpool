// Deploy script -- real ESM this time, matching Hardhat 3's own architecture
// (it's an ESM package internally, which is exactly why the earlier .cjs +
// require("hardhat") approach failed with ERR_REQUIRE_ASYNC_MODULE: you
// cannot require() a module that uses top-level await, regardless of your
// script's own file extension).
//
// Usage: npx hardhat run scripts/deploy.js --network sepolia

import { network } from "hardhat";

async function main() {
    const { ethers } = await network.getOrCreate();
    const [deployer] = await ethers.getSigners();
    console.log("Deploying with:", deployer.address);

    // Real Uniswap V2 Router02 on Sepolia, confirmed against Uniswap's own
    // deployments page (developers.uniswap.org/docs/protocols/v2/deployments).
    const UNISWAP_V2_ROUTER_SEPOLIA = "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3";

    const intent = await ethers.deployContract("DuskpoolIntent", [deployer.address, UNISWAP_V2_ROUTER_SEPOLIA]); // deployer as keeper for the hackathon demo; same router used for pricing and settlement
    await intent.waitForDeployment();
    console.log("DuskpoolIntent deployed:", await intent.getAddress());

    const router = await ethers.deployContract("SettlementRouter", [
        UNISWAP_V2_ROUTER_SEPOLIA,
        await intent.getAddress(),
    ]);
    await router.waitForDeployment();
    console.log("SettlementRouter deployed:", await router.getAddress());

    const tx = await intent.setSettlementRouter(await router.getAddress());
    await tx.wait();
    console.log("Wired SettlementRouter into DuskpoolIntent");
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
