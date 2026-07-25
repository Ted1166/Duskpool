# Duskpool

**A confidential swap-batching layer for Uniswap, built on iExec Nox.**

Duskpool nets opposing swap intents inside Nox's encrypted TEE domain (CoW-style
matching) so that matched trades never touch a public AMM at all, and only the
*net residual* of a batch ever gets executed on-chain — against a completely
unmodified Uniswap Router. No individual user's swap direction, amount, or
identity is ever recoverable from Sepolia's public state.

Built for the iExec WTF Hackathon Summer Edition (Nox track).

## Why

Every swap on a public AMM leaks: your trade direction, size, and (via mempool
watching) is exposed to sandwich attacks and copy-trading before it even
confirms. Duskpool doesn't fork Uniswap or ask users to trust a new pool — it
sits in front of the existing router and hides everything Uniswap doesn't
strictly need to see.

## How it works

1. **Wrap.** User wraps an ERC-20 into a confidential ERC-7984 token via Nox's
   standard wrapper.
2. **Submit.** User submits an encrypted swap intent (`amountIn`, `minOut` as
   Nox handles) to `DuskpoolIntent`.
3. **Net.** The contract homomorphically accumulates per-direction encrypted
   totals for the batch. Two users trading opposite directions cancel out
   entirely inside the encrypted domain — zero on-chain footprint for the
   matched portion.
4. **Reveal only the residual.** At batch close, `matched = min(buy, sell)`
   stays encrypted forever. Only `residual = |buy - sell|` is ever decrypted —
   one number per batch, not attributable to any individual.
5. **Settle.** `SettlementRouter` executes exactly one trade for the residual
   against the stock Uniswap V2 Router.
6. **Payout.** Proceeds are credited back to each user as an encrypted balance
   proportional to their encrypted contribution — never as a plaintext,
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

| Contract | Address |
|---|---|
| `DuskpoolIntent` | `0x037A6b35B64Dc42512BE95885D87b8d54349e346` |
| `SettlementRouter` | `0x2CA428434D5a53ce561E0B6198948ac82497bAf7` |
| Uniswap V2 Router02 (external, unmodified) | `0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3` |
| NoxCompute (external, from the real Nox SDK) | `0x24Ef36Ec5b626D7DCD09a98F3083c2758F0F77bF` |

TODO: verify both Duskpool contracts on Sourcify or Etherscan so the source
is checkable against the deployed bytecode.

## Status

`DuskpoolIntent.sol` and `SettlementRouter.sol` now import and compile
against the **real** `@iexec-nox/nox-protocol-contracts` SDK (verified with
`solc 0.8.35` + `viaIR`, pulled straight from npm) — this is no longer a
placeholder library. What's real:

- [x] Real Nox Solidity SDK import: `Nox.sol` from `@iexec-nox/nox-protocol-contracts`
- [x] Correct handle type: `euint256` (Nox only supports `uint16`/`uint256`/`int16`/`int256` for arithmetic — **not** `uint64`, which our first draft wrongly used)
- [x] Correct reveal flow: `Nox.publicDecrypt(handle, proof)` is synchronous and proof-based, not an async oracle callback — `onResidualRevealed` is gone, replaced by `revealResidual()` which the keeper calls directly with a proof fetched off-chain via the JS SDK
- [x] Real Sepolia `NoxCompute` address, baked into the SDK itself: `0x24Ef36Ec5b626D7DCD09a98F3083c2758F0F77bF`
- [x] Real ACL model confirmed: `Nox.allowThis(handle)` re-grants the contract access to newly-derived handles (needed after every `add`/`sub`), `Nox.allowPublicDecryption(handle)` marks a handle as fetchable via the gateway
- [x] Real payout-math primitives confirmed: `Nox.mul(euint256, euint256)`, `Nox.div(euint256, euint256)`, `Nox.toEuint256(uint256)` for lifting a now-public scalar into encrypted form

## Still open

- [ ] `IERC20ToERC7984Wrapper` integration for actual token custody (wrap on deposit, unwrap on payout) — confirmed to exist at `@iexec-nox/nox-confidential-contracts`, not yet wired into `submitIntent`/payout
- [ ] `_distributePayouts` in `SettlementRouter.sol` is still a commented stub — math primitives are confirmed, implementation is next
- [ ] Confirm the exact off-chain call in `@iexec-nox/handle`'s JS SDK to fetch a decryption proof for a given handle (package downloaded, not yet read in detail)
- [ ] Confirm current Uniswap V2 Router02 address on Sepolia
- [ ] `nox-hardhat-plugin` (`@iexec-nox/nox-hardhat-plugin`) exists on npm — worth adding to spin up the Nox offchain stack for local end-to-end tests, not yet wired in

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

