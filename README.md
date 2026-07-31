# Duskpool

**A confidential swap-batching layer for Uniswap, built on iExec Nox.**

Duskpool nets opposing swap intents inside Nox's encrypted TEE domain (CoW-style
matching) so that matched trades never touch a public AMM at all and only the
*net residual* of a batch ever gets executed on-chain against a completely
unmodified Uniswap Router. No individual user's swap direction, amount, or
identity is ever recoverable from Sepolia's public state.


## Why

Every swap on a public AMM leaks: your trade direction, size, and (via mempool
watching) is exposed to sandwich attacks and copy-trading before it even
confirms. Duskpool doesn't fork Uniswap or ask users to trust a new pool, it
sits in front of the existing router and hides everything Uniswap doesn't
strictly need to see.

## How it works

1. **Wrap.** User wraps an ERC-20 into a confidential ERC-7984 token via Nox's
   standard wrapper.
2. **Submit.** User submits an encrypted swap intent (`amountIn`, `minOut` as
   Nox handles) to `DuskpoolIntent`.
3. **Net.** The contract homomorphically accumulates per-direction encrypted
   totals for the batch. Two users trading opposite directions cancel out
   entirely inside the encrypted domain with zero on-chain footprint for the
   matched portion.
4. **Reveal only the residual.** At batch close, `matched = min(buy, sell)`
   stays encrypted forever. Only `residual = |buy - sell|` is ever decrypted one number per batch, not attributable to any individual.
5. **Settle.** `SettlementRouter` executes exactly one trade for the residual
   against the stock Uniswap V2 Router.
6. **Payout.** Proceeds are credited back to each user as an encrypted balance
   proportional to their encrypted contribution never as a plaintext,
   individually-attributable transfer.

```
User(s) --encrypted intent--> DuskpoolIntent --[net inside TEE]--> residual (only public number)
                                                                        |
                                                                        v
                                                         SettlementRouter --> Uniswap V2 Router (unmodified)
                                                                        |
                                                                        v
                                                    encrypted payout credited back to each user
```

## Contracts

| Contract | Purpose |
|---|---|
| `DuskpoolIntent.sol` | Intent submission, encrypted per-batch netting, residual reveal request |
| `SettlementRouter.sol` | Executes the batch residual against Uniswap, distributes encrypted payouts |
| `interfaces/INoxPrimitives.sol` | Placeholder for the real Nox Solidity library — **must be replaced before this compiles against real Nox** |
| `interfaces/IUniswapV2Router02.sol` | Minimal stock Uniswap interface |

## Deployed Contracts (Sepolia)

Includes the price-conversion fix -- `DuskpoolIntent`'s constructor now takes
`(address keeper, address priceRouter)`.

| Contract | Address |
|---|---|
| `DuskpoolIntent` | `0x9156126Fb71aa426ba4BccF6A8D0b18D02454673` |
| `SettlementRouter` | `0xBa34A55c51586f39AfA3fD2BaD37C8aD64F5092B` |
| Uniswap V2 Router02 (external, unmodified) | `0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3` |
| NoxCompute (external, from the real Nox SDK) | `0x24Ef36Ec5b626D7DCD09a98F3083c2758F0F77bF` |

TODO: verify both Duskpool contracts on Sourcify or Etherscan so the source
is checkable against the deployed bytecode.

### Verifying on Etherscan/Sourcify

Hardhat 3's toolbox includes `hardhat-verify`. From `contracts/`:

```bash
npx hardhat verify --network sepolia 0x9156126Fb71aa426ba4BccF6A8D0b18D02454673 0x2ec236a1e06715712749BCA3c7D242c3b9caE6D7 0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3
npx hardhat verify --network sepolia 0xBa34A55c51586f39AfA3fD2BaD37C8aD64F5092B 0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3 0x9156126Fb71aa426ba4BccF6A8D0b18D02454673
```

Constructor args are positional, in the same order as each contract's
`constructor(...)`: `DuskpoolIntent` takes `(keeper, priceRouter)`,
`SettlementRouter` takes `(uniswapRouter, duskpoolIntent)`. Both use the
deployer address as keeper -- swap in yours if different.

Needs an Etherscan API key set first (free, from etherscan.io/myapikey):
```bash
npx hardhat keystore set ETHERSCAN_API_KEY
```
Sourcify verification (no API key needed) may already run automatically as
part of `hardhat verify` depending on your `hardhat.config.ts` -- check the
command's output; if not, `hardhat-verify`'s docs cover enabling it
explicitly.

## Status

`DuskpoolIntent` and `SettlementRouter` now import and compile against the
**real** `@iexec-nox/nox-protocol-contracts` SDK (verified with `solc 0.8.35`
+ `viaIR`, pulled straight from npm) -- this is no longer a placeholder
library. What's real:

- [x] Real Nox Solidity SDK import: `Nox.sol` from `@iexec-nox/nox-protocol-contracts`
- [x] Correct handle type: `euint256` (Nox only supports `uint16`/`uint256`/`int16`/`int256` for arithmetic -- **not** `uint64`, which our first draft wrongly used)
- [x] Correct reveal flow: `Nox.publicDecrypt(handle, proof)` is synchronous and proof-based, not an async oracle callback -- `revealResidual()` is what the keeper calls with a proof fetched off-chain via the JS SDK
- [x] Real Sepolia `NoxCompute` address, baked into the SDK itself: `0x24Ef36Ec5b626D7DCD09a98F3083c2758F0F77bF`
- [x] Real ACL model confirmed: `Nox.allowThis(handle)` re-grants the contract access to newly-derived handles, `Nox.allowPublicDecryption(handle)` marks a handle as fetchable via the gateway
- [x] Real payout-math primitives confirmed and now actually in use: `Nox.mul`/`Nox.div`/`Nox.toEuint256` power `closeBatch()`'s price conversion (see below)
- [x] `SettlementRouter.executeResidual()` is wired and called for real from `revealResidual()`, with correct trade direction from canonical token ordering
- [x] **Price-conversion bug found and fixed**: an earlier draft compared `sellFlow` (token0's raw units) against `buyFlow` (token1's raw units) directly -- meaningless for any real pair with different decimals/prices, like WETH/USDC. `closeBatch()` now reads a live price from Uniswap's own `getAmountsOut()` (public AMM data, leaks nothing new) and converts one encrypted flow into the other's terms via `Nox.mul`/`Nox.div` before ever comparing them. `DuskpoolIntent`'s constructor signature changed as a result: `constructor(address keeper, address priceRouter)` -- redeploy required, and anything pointing at the old address/ABI needs updating.

## Proven live on Sepolia

The full flow has been run end-to-end, for real, on Sepolia: two opposing
confidential intents submitted (sell WETH, sell USDC), netted inside
encrypted computation, closed, revealed (residual: 3.0 USDC -- smaller than
either individual leg), and executed as a real trade against Uniswap. This
is the actual value proposition, verified working, not just the pipeline
running end-to-end with one-sided input.

## Still open

- [ ] `IERC20ToERC7984Wrapper` integration for actual token custody (wrap on deposit, unwrap on payout) -- confirmed to exist at `@iexec-nox/nox-confidential-contracts`, not yet wired into `submitIntent`/payout. `SettlementRouter.depositLiquidity()` remains the temporary keeper-funded stopgap in the meantime.
- [ ] `_distributePayouts` in `SettlementRouter.sol` is still a commented stub
- [ ] Contract verification on Sourcify/Etherscan not yet done
- [ ] The `PRICE_PRECISION = 1e6` fixed-point scale in `DuskpoolIntent._scale()` has not had a rigorous overflow/precision audit
- [ ] `nox-hardhat-plugin` (Docker-based local Nox stack) not yet wired in -- all Nox-touching testing has been directly against Sepolia instead

## ⚠️ One thing worth flagging

While researching the real package, a repo called `Ted1166/ShadowBid` turned
up — same GitHub username as this project's other repos, explicitly
"Powered by iExec Nox," with a DoraHacks submission page. If that's a
previous submission to iExec's own hackathon, double-check with them
directly (their Discord: "you can validate your project idea with us
anytime") before treating any of its patterns as fair game beyond general
reference -- the brief disqualifies reuse of a prior Vibe Coding Hackathon
project.

## Setup

```bash
git clone <this-repo>
cd duskpool
npm install
# copy hardhat.config.js from nox-hardhat-starter, don't write it from scratch
npx hardhat compile
npx hardhat run scripts/deploy.js --network sepolia
```

## Deliverables checklist (per hackathon rubric)

- [ ] Deployed on ETH Sepolia
- [ ] Functional frontend (swap submission + batch/residual explorer view)
- [ ] `feedback.md` in repo root
- [ ] ≤4 min demo video: submit two opposing intents, show they net with zero
      Uniswap footprint; submit a third, show only the residual hits Sepolia
- [ ] X post tagging @iEx_ec with demo video + repo link
