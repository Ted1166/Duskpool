// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

/// @notice Minimal ERC-20 slice - just what SettlementRouter needs to
/// approve Uniswap and pull demo liquidity in from the keeper's wallet.
interface IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(
        address owner,
        address spender
    ) external view returns (uint256);
    function transferFrom(
        address from,
        address to,
        uint256 amount
    ) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}
