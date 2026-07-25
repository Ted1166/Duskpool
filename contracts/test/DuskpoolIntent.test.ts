import { expect } from "chai";
import { network } from "hardhat";

// SCOPE NOTE: these tests deliberately avoid submitIntent(), and avoid
// letting closeBatch()/revealResidual() get past their guard requires.
// Every one of those three functions calls into the real Nox SDK
// (Nox.fromExternal / Nox.ge / Nox.select / Nox.publicDecrypt), which needs
// an actual NoxCompute contract deployed at the address Nox.sol hardcodes
// per chain ID. That doesn't exist on a plain Hardhat network -- getting it
// requires @iexec-nox/nox-hardhat-plugin's Docker-based offchain stack
// (Option A, deferred for now). What's tested here is everything that is
// genuinely independent of Nox: constructor state, access control, the
// pairKey helper, and the two require()s in closeBatch/revealResidual that
// fire before either function ever touches a Nox call.
//
// Uses `network.getOrCreate()` to obtain `ethers` -- `network.connect()`
// (used in an earlier draft of this file) is deprecated as of the Hardhat
// version this project is pinned to; getOrCreate()/create() replace it.
describe("DuskpoolIntent", async function () {
  const { ethers } = await network.getOrCreate();

  async function deployFixture() {
    const [keeper, other] = await ethers.getSigners();
    const intent = await ethers.deployContract("DuskpoolIntent", [keeper.address]);
    // Two arbitrary, distinct addresses to stand in for tokenA/tokenB --
    // pairKey() and the guard-only tests below never touch real ERC-20s.
    const tokenA = "0x0000000000000000000000000000000000A11cE";
    const tokenB = "0x0000000000000000000000000000000000B0B00";
    return { intent, keeper, other, tokenA, tokenB };
  }

  describe("deployment", function () {
    it("sets the deployer-specified keeper", async function () {
      const { intent, keeper } = await deployFixture();
      expect(await intent.keeper()).to.equal(keeper.address);
    });

    it("starts with settlementRouter unset", async function () {
      const { intent } = await deployFixture();
      expect(await intent.settlementRouter()).to.equal(ethers.ZeroAddress);
    });

    it("exposes the expected batch window constant", async function () {
      const { intent } = await deployFixture();
      expect(await intent.BATCH_BLOCK_WINDOW()).to.equal(20n);
    });
  });

  describe("pairKey()", function () {
    it("is canonical regardless of argument order", async function () {
      const { intent, tokenA, tokenB } = await deployFixture();
      const keyAB = await intent.pairKey(tokenA, tokenB);
      const keyBA = await intent.pairKey(tokenB, tokenA);
      expect(keyAB).to.equal(keyBA);
    });

    it("differs for different pairs", async function () {
      const { intent, tokenA, tokenB } = await deployFixture();
      const keyAB = await intent.pairKey(tokenA, tokenB);
      const keyAA = await intent.pairKey(tokenA, tokenA);
      expect(keyAB).to.not.equal(keyAA);
    });
  });

  describe("access control", function () {
    it("setSettlementRouter: reverts for non-keeper", async function () {
      const { intent, other } = await deployFixture();
      await expect(
        intent.connect(other).setSettlementRouter(other.address)
      ).to.be.revertedWith("Duskpool: not keeper");
    });

    it("setSettlementRouter: succeeds for keeper and updates state", async function () {
      const { intent, keeper, other } = await deployFixture();
      await intent.connect(keeper).setSettlementRouter(other.address);
      expect(await intent.settlementRouter()).to.equal(other.address);
    });

    it("closeBatch: reverts for non-keeper before touching Nox", async function () {
      const { intent, other, tokenA, tokenB } = await deployFixture();
      await expect(
        intent.connect(other).closeBatch(tokenA, tokenB)
      ).to.be.revertedWith("Duskpool: not keeper");
    });

    it("closeBatch: keeper hits 'empty batch' guard before any Nox call", async function () {
      const { intent, keeper, tokenA, tokenB } = await deployFixture();
      // No intents were ever submitted for this pair, so intentCount == 0.
      // This require() fires before the function reaches Nox.ge/Nox.select,
      // so it's safe to assert without a live NoxCompute deployment.
      await expect(
        intent.connect(keeper).closeBatch(tokenA, tokenB)
      ).to.be.revertedWith("Duskpool: empty batch");
    });

    it("revealResidual: reverts for non-keeper before touching Nox", async function () {
      const { intent, other, tokenA, tokenB } = await deployFixture();
      await expect(
        intent.connect(other).revealResidual(tokenA, tokenB, 1, "0x", "0x")
      ).to.be.revertedWith("Duskpool: not keeper");
    });

    it("revealResidual: keeper hits 'batch not closed' guard before any Nox call", async function () {
      const { intent, keeper, tokenA, tokenB } = await deployFixture();
      // Batch 1 for this pair was never opened/closed, so b.closed == false.
      // This require() fires before Nox.publicDecrypt is ever called.
      await expect(
        intent.connect(keeper).revealResidual(tokenA, tokenB, 1, "0x", "0x")
      ).to.be.revertedWith("Duskpool: batch not closed");
    });
  });
});
