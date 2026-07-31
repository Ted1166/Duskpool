# Feedback for iExec Nox

## What worked well

- The handle + ACL + TEE model itself is clean once understood: encrypting
  client-side, passing a handle+proof on-chain and letting `Nox.add`/`sub`/
  `ge`/`select`/`mul`/`div` operate on it directly inside normal Solidity
  syntax is a genuinely low-friction way to write confidential logic. No
  separate DSL, no circuit-writing.
- `Nox.allowPublicDecryption()` + proof-based `publicDecrypt()` is a good
  design: it makes "what becomes public and when" an explicit, auditable
  on-chain action (one line, one event) rather than something implicit.
- The real npm packages (`@iexec-nox/nox-protocol-contracts`,
  `@iexec-nox/handle`) were straightforward to install and inspect directly
  once found -- shipping real, readable Solidity source in the package (not
  just compiled artifacts) made it possible to verify our own usage against
  ground truth rather than guess from docs alone.

## What was confusing or hard to find

- The Solidity library and JS SDK method-reference pages on
  docs.noxprotocol.io render client-side (JS), so they can't be fetched or
  scraped without an actual browser -- this pushed us to reverse-engineer
  the real API from the npm package source instead, which worked, but
  shouldn't have been necessary for basic signature lookups.
- We initially assumed `euint64` was a supported handle type (a reasonable
  guess coming from other confidential-EVM libraries). The real SDK only
  supports `uint16`/`uint256`/`int16`/`int256`. This would have been a fast
  fix with one clear line in the getting-started guide.
- `publicDecrypt()` being synchronous and proof-based (verify a
  pre-fetched proof, return plaintext in the same call) rather than an
  async request/callback pattern wasn't obvious going in -- we initially
  built (and had to throw away) an on-chain callback design before finding
  the real signature in source.
- No `not`/negation primitive for `ebool` -- comparing "is A >= B" and
  needing the opposite required a second full `ge()` call in the other
  direction rather than negating the first result. Minor, but a
  `Nox.not(ebool)` would simplify a common pattern (branching on the
  opposite of an existing comparison).
- `nox-hardhat-plugin`'s local test stack requires Docker Compose -- useful,
  but meant we couldn't get fast local iteration on Nox-touching logic
  without that dependency, so most of our testing ended up being directly
  against Sepolia instead of local.

## What was missing

- No price/unit-conversion guidance for netting two different tokens'
  encrypted flows against each other -- we had to work out ourselves that
  comparing two `euint256` accumulators denominated in different tokens'
  raw units is meaningless without an explicit conversion step
  (`Nox.mul`/`div`/`toEuint256` against a live price ratio). This is a
  natural pattern for any confidential DeFi app trading between two assets;
  a worked example in the docs would help a lot.

## Suggestions

- A short "confidential DeFi" cookbook example (batching/netting two-sided
  demand, applying a price conversion, revealing only an aggregate) would
  have saved significant trial-and-error -- this is very close to what most
  hackathon submissions in this track are probably building.
- Static (non-JS-rendered) versions of the Solidity library and JS SDK
  method references would make the docs usable by tooling, not just humans
  in a browser.
