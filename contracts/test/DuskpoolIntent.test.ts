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
// FIX (previously broken): `network.getOrCreate()` was awaited *inside* an
// async describe() callback. Mocha never awaits describe() -- it runs the
// callback and immediately moves on to build its test tree synchronously.
// Every it() that came after that await was registering into a suite Mocha
// had already finished collecting, which is why the first real run reported
// "0 passing" with no errors at all rather than a visible failure. Fix:
// connect at the top of the module (a real top-level await, valid here since
// this project's ESM setup supports it), and keep describe()'s own callback
// plain and synchronous.
const { ethers } = await network.getOrCreate();

describe("DuskpoolIntent", function () {
  async function deployFixture() {
    const [keeper, other, tokenAWallet, tokenBWallet] = await ethers.getSigners();
    // priceRouter is passed as the zero address here -- fine, since none of
    // these tests exercise code paths that actually call it (that would
    // require a live NoxCompute deployment anyway, per the scope note above).
    const intent = await ethers.deployContract("DuskpoolIntent", [keeper.address, ethers.ZeroAddress]);
    // Two arbitrary, distinct, guaranteed-VALID addresses to stand in for
    // tokenA/tokenB -- pairKey() and the guard-only tests below never touch
    // real ERC-20s, they just need two real 20-byte addresses. Reusing extra
    // Hardhat signer addresses avoids hand-typed hex, which is exactly how
    // this ended up broken the first time (one character too long).
    const tokenA = tokenAWallet.address;
    const tokenB = tokenBWallet.address;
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
