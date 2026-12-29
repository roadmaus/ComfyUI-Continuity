"""Independent PyTorch reference for the recovered neural-rendering graph.

The module contains only locally reviewed tensor operations. External logical
weights remain user-supplied data and are never bundled with MLX-DLSS.
"""

from __future__ import annotations

import math
import os

import torch
from torch import nn
from torch.nn import functional

from . import topology as _topology

COSINE_NORM_FLOOR = 0.00006198883056640625


def recovered_window_origin(
    block_index: int, topology: _topology.Topology = _topology.HT
) -> tuple[int, int]:
    """Return the vendor window origin as ``(y, x)`` for one graph block."""
    return topology.window_origin(block_index)


# Token-local work (feed-forward branches, residuals) and window attention are
# evaluated in chunks of at most this many tokens, so the temporaries of a
# block scale with the chunk and not with the frame: a 2560x2880 frame at
# block 0 otherwise materialises 28k windows of 256x256 scores at once (tens of
# GB). Every token and window sees the same operations; a BLAS may still round
# a GEMM differently for a different row count, which the E4M3 publish turns
# into rare one-quantum flips (max 2e-4 on the output in the tests).
# ``MLXDLSS_TORCH_CHUNK_TOKENS=0`` disables it.
CHUNK_TOKENS = int(os.environ.get("MLXDLSS_TORCH_CHUNK_TOKENS", str(1 << 18)))



def quadratic_gate(value: torch.Tensor) -> torch.Tensor:
    clamped = value.to(torch.float16).clamp(-4, 4)
    linear = (
        clamped.abs().to(torch.float32) * -0.055908203125 + 0.447265625
    ).to(torch.float16)
    gate = (
        clamped.to(torch.float32) * linear.to(torch.float32) + 0.89453125
    ).to(torch.float16)
    return gate.to(value.dtype)


def quadratic_gate_activation(value: torch.Tensor) -> torch.Tensor:
    return (
        value.to(torch.float16) * quadratic_gate(value).to(torch.float16)
    ).to(value.dtype)


def e4m3_round_trip(value: torch.Tensor) -> torch.Tensor:
    """Round to the nearest E4M3 value (round-half-even, saturating at 448).

    CPU and CUDA use PyTorch's float8 conversion; tracing (Core ML export) and
    devices without float8 support (MPS) use an exact bit-level equivalent.
    """
    if torch.jit.is_tracing():
        magnitude = torch.minimum(value.abs(), torch.full_like(value, 448.0))
        normal_floor = torch.full_like(magnitude, 2**-6)
        exponent = torch.floor(torch.log2(torch.maximum(magnitude, normal_floor)))
        normal_step = torch.pow(torch.full_like(magnitude, 2.0), exponent - 3)
        step = torch.where(
            magnitude < normal_floor,
            torch.full_like(magnitude, 2**-9),
            normal_step,
        )
        rounded = torch.round(magnitude / step) * step
        return torch.where(value < 0, -rounded, rounded)
    if value.device.type in _FLOAT8_CAST_DEVICES and value.dtype == torch.float32:
        return value.clamp(-448, 448).to(torch.float8_e4m3fn).to(value.dtype)
    if CHUNK_TOKENS > 0 and value.numel() > 8 * CHUNK_TOKENS:
        # The bit-level path builds several int32/float32 temporaries per element;
        # on a whole frame that is a multi-GB spike, so publish in slices.
        flat = value.reshape(-1)
        out = torch.empty_like(flat)
        step = 8 * CHUNK_TOKENS
        for start in range(0, flat.shape[0], step):
            out[start : start + step] = e4m3_round_trip_bitwise(flat[start : start + step])
        return out.reshape(value.shape)
    return e4m3_round_trip_bitwise(value)


_FLOAT8_CAST_DEVICES = frozenset({"cpu", "cuda"})


def e4m3_round_trip_bitwise(value: torch.Tensor) -> torch.Tensor:
    """Exact E4M3 rounding without float8 tensors (any device, any float dtype).

    The step below a value is 2^(floor(log2 |v|) - 3) for normals and 2^-9 in
    the subnormal range; floor(log2) comes from the float32 exponent bits, so
    no transcendental is involved and the result is bit-identical to the
    float8 cast (round-half-even via ``torch.round``).
    """
    single = value.to(torch.float32)
    magnitude = single.abs().clamp(max=448.0)
    normal_floor = torch.full_like(magnitude, 2**-6)
    normal_magnitude = torch.maximum(magnitude, normal_floor)
    exponent_bits = (normal_magnitude.view(torch.int32) >> 23) & 0xFF
    step_bits = (exponent_bits - 3) << 23
    normal_step = step_bits.view(torch.float32)
    step = torch.where(
        magnitude < normal_floor, torch.full_like(magnitude, 2**-9), normal_step
    )
    rounded = _round_half_even(magnitude / step) * step
    return torch.where(single < 0, -rounded, rounded).to(value.dtype)


def _round_half_even(value: torch.Tensor) -> torch.Tensor:
    """Round-half-even for non-negative inputs (MPS rounds ties away from zero)."""
    floor = torch.floor(value)
    fraction = value - floor
    odd = torch.remainder(floor, 2) == 1
    return torch.where(
        fraction > 0.5, floor + 1, torch.where(fraction < 0.5, floor, torch.where(odd, floor + 1, floor))
    )


# The global (`vit_1d`) attention kernels saturate their logits at +3. Verified
# teacher-forced on every global block with the 2026-09-02 per-launch captures
# (standard controls): rel 0.144/0.125/0.106/0.073/0.088/0.071/0.046/0.058 ->
# 0.032/0.093/0.052/0.041/0.037/0.035/0.033/0.034 for blocks 31-38, optimum 3.0
# on each block (2.5 and 3.5 are worse); window-block kernels show no cap.
GLOBAL_ATTENTION_LOGIT_CAP = 3.0
EXPERIMENTAL_GLOBAL_ATTENTION_LOGIT_CAP = GLOBAL_ATTENTION_LOGIT_CAP

def _per_token(function, value: torch.Tensor) -> torch.Tensor:
    """Apply a token-local ``function`` to ``[..., C]`` in chunks of ``CHUNK_TOKENS`` tokens."""
    channels = value.shape[-1]
    flat = value.reshape(-1, channels)
    if CHUNK_TOKENS <= 0 or flat.shape[0] <= CHUNK_TOKENS:
        return function(value)
    parts = [function(part) for part in flat.split(CHUNK_TOKENS, dim=0)]
    return torch.cat(parts, dim=0).reshape(*value.shape[:-1], parts[0].shape[-1])


def vendor_approximate_softmax(value: torch.Tensor) -> torch.Tensor:
    """Reproduce the fused kernels' half bit-affine softmax approximation."""
    if value.ndim == 0 or value.shape[-1] <= 0:
        raise ValueError("vendor softmax expects a non-empty row")
    if value.shape[-1] % 2:
        raise ValueError("vendor softmax expects an even token count")
    if torch.jit.is_tracing():
        return e4m3_round_trip(value.softmax(dim=-1))
    affine = (value.to(torch.float16).to(torch.float32) * 0.044921875 + 1.30078125).to(
        torch.float16
    )
    affine = affine.clamp(1.03125, 1.5693359375)
    bits = affine.view(torch.int16).to(torch.int32) & 0xFFFF
    pairs = bits.reshape(*bits.shape[:-1], bits.shape[-1] // 2, 2)
    packed = pairs[..., 0] | (pairs[..., 1] << 16)
    transformed = (packed << 5) + 0x7FF88000
    weight_bits = torch.stack(
        (transformed & 0xFFFF, (transformed >> 16) & 0xFFFF),
        dim=-1,
    ).reshape(bits.shape)
    weights = weight_bits.to(torch.int16).view(torch.float16)
    totals = weights.sum(dim=-1, keepdim=True, dtype=torch.float16)
    reciprocal = totals.to(torch.float32).reciprocal().to(torch.float16)
    probabilities = (weights * reciprocal).to(value.dtype)
    return e4m3_round_trip(probabilities)


def cosine_residual(
    skip: torch.Tensor,
    branch: torch.Tensor,
    cosine: torch.Tensor,
) -> torch.Tensor:
    return branch + skip * cosine


def _half_multiply(left: torch.Tensor, right: torch.Tensor) -> torch.Tensor:
    return (left.to(torch.float32) * right.to(torch.float32)).to(torch.float16)


def _half_add(left: torch.Tensor, right: torch.Tensor) -> torch.Tensor:
    return (left.to(torch.float32) + right.to(torch.float32)).to(torch.float16)


def _half_fma(
    left: torch.Tensor,
    right: torch.Tensor,
    accumulator: torch.Tensor,
) -> torch.Tensor:
    return (
        left.to(torch.float32) * right.to(torch.float32)
        + accumulator.to(torch.float32)
    ).to(torch.float16)


def vendor_cosine_normalize(value: torch.Tensor) -> torch.Tensor:
    """Apply the fused kernels' half fragment-tree cosine normalization."""
    half = value.to(torch.float16)
    if half.shape[-1] != 32:
        squared_norm = half.square().sum(
            dim=-1,
            keepdim=True,
            dtype=torch.float16,
        )
        return (
            half * squared_norm.clamp_min(COSINE_NORM_FLOOR).rsqrt()
        ).to(value.dtype)
    partial = []
    for lane in range(4):
        lane_partial = []
        for parity in range(2):
            channel = lane * 2 + parity
            first = _half_fma(
                half[..., channel + 8],
                half[..., channel + 8],
                _half_multiply(half[..., channel], half[..., channel]),
            )
            second = _half_fma(
                half[..., channel + 24],
                half[..., channel + 24],
                _half_multiply(half[..., channel + 16], half[..., channel + 16]),
            )
            lane_partial.append(_half_add(first, second))
        partial.append(torch.stack(lane_partial, dim=-1))
    partial_tensor = torch.stack(partial, dim=-2)
    xor_two = torch.stack(
        [
            _half_add(partial_tensor[..., lane, :], partial_tensor[..., lane ^ 2, :])
            for lane in range(4)
        ],
        dim=-2,
    )
    xor_one = torch.stack(
        [
            _half_add(xor_two[..., lane, :], xor_two[..., lane ^ 1, :])
            for lane in range(4)
        ],
        dim=-2,
    )
    norm = _half_add(xor_one[..., 0, 0], xor_one[..., 0, 1])
    norm = torch.maximum(
        norm,
        torch.full_like(norm, COSINE_NORM_FLOOR),
    )
    reciprocal = norm.to(torch.float32).rsqrt().to(torch.float16).unsqueeze(-1)
    return _half_multiply(half, reciprocal).to(value.dtype)


def vendor_cosine_publish(
    value: torch.Tensor,
    scale: torch.Tensor | None = None,
) -> torch.Tensor:
    normalized = vendor_cosine_normalize(value).to(torch.float16)
    if scale is not None:
        normalized = _half_multiply(
            normalized,
            scale.to(torch.float16).reshape(1, scale.shape[0], 1, 1),
        )
    return e4m3_round_trip(normalized.to(value.dtype))


def _fragment_swizzle_indices() -> list[int]:
    """Stored offset of every logical ``(query, key)`` window-bias entry."""
    indices: list[int] = []
    for entry in range(64 * 64):
        query, key = divmod(entry, 64)
        query_y, query_x = divmod(query, 8)
        key_y, key_x = divmod(key, 8)

        def bit(value: int, position: int) -> int:
            return (value >> position) & 1

        indices.append(
            (bit(query_y, 2) << 11)
            | (bit(query_x, 2) << 10)
            | (bit(key_y, 2) << 9)
            | (bit(key_x, 2) << 8)
            | (bit(query_y, 0) << 7)
            | (bit(query_x, 1) << 6)
            | (bit(query_x, 0) << 5)
            | (bit(key_y, 0) << 4)
            | (bit(key_x, 1) << 3)
            | (bit(key_y, 1) << 2)
            | (bit(query_y, 1) << 1)
            | bit(key_x, 0)
        )
    return indices


FRAGMENT_SWIZZLE_INDICES = _fragment_swizzle_indices()


def recover_attention_bias_layout(bias: torch.Tensor) -> torch.Tensor:
    """Undo the fused kernel's ``mma`` fragment order of a stored ``[heads, 64, 64]`` bias.

    The single-head window blocks (1-4 and 66-70) store their relative bias in
    fragment order; read row-major it mixes unrelated token pairs. The map is a
    pure permutation of the twelve ``(query, key)`` token-index bits, fitted on
    vendor stage captures of blocks 1 and 3 and confirmed on blocks 2 and 4.
    The 2/4/8-head window blocks are already logical while the 16-head split
    blocks use the fragment order again, so ``uses_fragment_swizzle`` gates
    the call. The index table is a
    Python constant so tracing (Core ML conversion) sees a plain gather.
    """
    if bias.ndim != 3 or bias.shape[1] != 64 or bias.shape[2] != 64:
        raise ValueError("attention bias must be [heads, 64, 64]")
    heads = bias.shape[0]
    flat = bias.reshape(heads, 64 * 64)
    index = torch.tensor(FRAGMENT_SWIZZLE_INDICES, dtype=torch.long, device=bias.device)
    return flat.index_select(1, index).reshape(heads, 64, 64)


def uses_fragment_swizzle(block_index: int, head_count: int) -> bool:  # noqa: ARG001
    """Single-head window blocks (block 0 included) and the 16-head split blocks.

    The 2/4/8-head window blocks store a logical bias (remapping them puts the
    teacher-forced error at 0.15-0.33); the 16-head split blocks 23-30 and
    40-47 store the fragment order like the single-head blocks (0.001-0.01
    remapped versus 0.03-0.30 raw on DLL captures, sharp-attention blocks
    worst).
    """
    return head_count in (1, 16)


def cosine_attention(
    value: torch.Tensor,
    *,
    qkv_weight: torch.Tensor,
    attention_scale: torch.Tensor,
    attention_bias: torch.Tensor,
    projection_weight: torch.Tensor,
    head_count: int,
    logit_cap: float | None = None,
    symmetric_logit_cap: bool = False,
) -> torch.Tensor:
    if value.ndim != 3:
        raise ValueError("attention input must be rank 3")
    batch_count, token_count, channels = value.shape
    if head_count <= 0 or channels % head_count:
        raise ValueError("channels must be divisible by a positive head count")
    projected = value @ qkv_weight
    query, key, projected_value = projected.chunk(3, dim=-1)
    head_channels = channels // head_count
    head_shape = (batch_count, token_count, head_count, head_channels)
    query = query.reshape(head_shape).permute(0, 2, 1, 3)
    key = key.reshape(head_shape).permute(0, 2, 1, 3)
    projected_value = projected_value.reshape(head_shape).permute(0, 2, 1, 3)

    query = vendor_cosine_publish(query, attention_scale)
    key = vendor_cosine_publish(key)
    projected_value = e4m3_round_trip(projected_value)
    scores = query @ key.transpose(-2, -1) + attention_bias.reshape(
        1, head_count, token_count, token_count
    )
    if logit_cap is not None:
        # The global ``vit_1d`` attention kernels clamp their logits to
        # ``[-cap, cap]``: on DLL captures the symmetric clamp puts every
        # global block at 0.017-0.024 where the one-sided cap leaves
        # 0.019-0.087 (window blocks must not be clamped at all).
        scores = (
            scores.clamp(-logit_cap, logit_cap)
            if symmetric_logit_cap
            else scores.clamp(max=logit_cap)
        )
    probabilities = vendor_approximate_softmax(scores)
    attended = (probabilities @ projected_value).permute(0, 2, 1, 3)
    attended = e4m3_round_trip(attended.reshape(batch_count, token_count, channels))
    return attended @ projection_weight


def partition_windows(value: torch.Tensor, window_size: int) -> torch.Tensor:
    if value.ndim != 4:
        raise ValueError("window input must be rank-4 NHWC")
    batch_count, height, width, channels = value.shape
    if height % window_size or width % window_size:
        raise ValueError("spatial dimensions must be divisible by window size")
    return (
        value.reshape(
            batch_count,
            height // window_size,
            window_size,
            width // window_size,
            window_size,
            channels,
        )
        .permute(0, 1, 3, 2, 4, 5)
        .reshape(-1, window_size * window_size, channels)
    )


def reverse_windows(
    windows: torch.Tensor,
    *,
    batch_count: int,
    height: int,
    width: int,
    window_size: int,
) -> torch.Tensor:
    channels = windows.shape[-1]
    return (
        windows.reshape(
            batch_count,
            height // window_size,
            width // window_size,
            window_size,
            window_size,
            channels,
        )
        .permute(0, 1, 3, 2, 4, 5)
        .reshape(batch_count, height, width, channels)
    )


def window_attention(
    value: torch.Tensor,
    *,
    qkv_weight: torch.Tensor,
    attention_scale: torch.Tensor,
    attention_bias: torch.Tensor,
    projection_weight: torch.Tensor,
    head_count: int,
    window_size: int,
    window_origin: tuple[int, int] = (0, 0),
    logit_cap: float | None = None,
) -> torch.Tensor:
    if len(window_origin) != 2 or any(
        origin > 0 or origin <= -window_size for origin in window_origin
    ):
        raise ValueError("window origin must lie within one non-positive window")
    pad_top, pad_left = (-window_origin[0], -window_origin[1])
    pad_bottom = (-(value.shape[1] + pad_top)) % window_size
    pad_right = (-(value.shape[2] + pad_left)) % window_size
    padded_value = (
        value
        if not (pad_top or pad_left or pad_bottom or pad_right)
        else functional.pad(value, (0, 0, pad_left, pad_right, pad_top, pad_bottom))
    )
    def attend(strip: torch.Tensor) -> torch.Tensor:
        """Window attention of a strip of whole window rows, back in NHWC."""
        windows = partition_windows(strip, window_size)
        attended = cosine_attention(
            windows,
            qkv_weight=qkv_weight,
            attention_scale=attention_scale,
            attention_bias=attention_bias,
            projection_weight=projection_weight,
            head_count=head_count,
            logit_cap=logit_cap,
        )
        return reverse_windows(
            attended,
            batch_count=strip.shape[0],
            height=strip.shape[1],
            width=strip.shape[2],
            window_size=window_size,
        )

    # Strips of whole window rows keep the temporaries (the window copy, the
    # scores, the attended windows) bounded by CHUNK_TOKENS instead of the frame.
    padded_height, padded_width = padded_value.shape[1], padded_value.shape[2]
    window_rows = padded_height // window_size
    tokens_per_window_row = padded_width * window_size
    rows_per_strip = max(1, CHUNK_TOKENS // tokens_per_window_row) if CHUNK_TOKENS > 0 else window_rows
    if window_rows <= rows_per_strip:
        attention = attend(padded_value)
    else:
        attention = torch.empty_like(padded_value)
        for first in range(0, window_rows, rows_per_strip):
            y0 = first * window_size
            y1 = min(first + rows_per_strip, window_rows) * window_size
            attention[:, y0:y1] = attend(padded_value[:, y0:y1])
    return attention[
        :,
        pad_top : pad_top + value.shape[1],
        pad_left : pad_left + value.shape[2],
        :,
    ]


def window_block(
    value: torch.Tensor,
    *,
    expansion_weight: torch.Tensor,
    feed_forward_projection_weight: torch.Tensor,
    feed_forward_cosine: torch.Tensor,
    qkv_weight: torch.Tensor,
    attention_scale: torch.Tensor,
    attention_bias: torch.Tensor,
    attention_projection_weight: torch.Tensor,
    attention_cosine: torch.Tensor,
    head_count: int,
    window_size: int,
    window_origin: tuple[int, int] = (0, 0),
) -> torch.Tensor:
    def feed_forward(tokens: torch.Tensor) -> torch.Tensor:
        branch = (
            e4m3_round_trip(quadratic_gate_activation(tokens @ expansion_weight))
            @ feed_forward_projection_weight
        )
        return cosine_residual(tokens, branch, feed_forward_cosine)

    feed_forward_output = _per_token(feed_forward, value)
    attention_branch = window_attention(
        feed_forward_output,
        qkv_weight=qkv_weight,
        attention_scale=attention_scale,
        attention_bias=attention_bias,
        projection_weight=attention_projection_weight,
        head_count=head_count,
        window_size=window_size,
        window_origin=window_origin,
    )
    return _residual_per_token(feed_forward_output, attention_branch, attention_cosine)


def _rows(function, *tensors: torch.Tensor) -> torch.Tensor:
    """Apply a token-local ``function`` of several NHWC tensors in row chunks, into one output."""
    lead = tensors[0]
    if CHUNK_TOKENS <= 0 or lead.ndim != 4 or lead.shape[0] * lead.shape[1] * lead.shape[2] <= CHUNK_TOKENS:
        return function(*tensors)
    rows = max(1, CHUNK_TOKENS // (lead.shape[0] * lead.shape[2]))
    out = None
    for y0 in range(0, lead.shape[1], rows):
        part = function(*(t[:, y0 : y0 + rows] for t in tensors))
        if out is None:
            out = torch.empty((lead.shape[0], lead.shape[1], lead.shape[2], part.shape[-1]), dtype=part.dtype, device=part.device)
        out[:, y0 : y0 + rows] = part
    return out


def _residual_per_token(value: torch.Tensor, branch: torch.Tensor, cosine: torch.Tensor) -> torch.Tensor:
    """``cosine_residual`` in row chunks, written into ``branch`` (a fresh attention output the block owns)."""
    if CHUNK_TOKENS <= 0 or branch.ndim != 4 or branch.shape != value.shape:
        return cosine_residual(value, branch, cosine)
    rows = max(1, CHUNK_TOKENS // (branch.shape[0] * branch.shape[2]))
    for y0 in range(0, branch.shape[1], rows):
        branch[:, y0 : y0 + rows] = cosine_residual(value[:, y0 : y0 + rows], branch[:, y0 : y0 + rows], cosine)
    return branch


def branched_feed_forward(
    value: torch.Tensor,
    *,
    expansion_weight: torch.Tensor,
    branch_projection_weight: torch.Tensor,
    output_projection_weight: torch.Tensor,
) -> torch.Tensor:
    channels = value.shape[-1]
    if channels < 64 or channels % 32:
        raise ValueError("branched feed-forward input must have 32-aligned channels")
    channel_groups = channels // 32
    if expansion_weight.shape != (
        channel_groups,
        4,
        channel_groups,
        32,
        32,
    ):
        raise ValueError("invalid branched expansion weight shape")
    if branch_projection_weight.shape != (channel_groups, 4, 32, 32):
        raise ValueError("invalid branch projection weight shape")
    if output_projection_weight.shape != (channels, channels):
        raise ValueError("invalid branched output projection weight shape")

    input_heads = value.split(32, dim=-1)
    output_heads = []
    for output_head in range(channel_groups):
        branches = []
        for branch in range(4):
            expanded = sum(
                input_heads[input_head]
                @ expansion_weight[output_head, branch, input_head]
                for input_head in range(channel_groups)
            )
            branches.append(
                e4m3_round_trip(quadratic_gate_activation(expanded))
                @ branch_projection_weight[output_head, branch]
            )
        output_heads.append(e4m3_round_trip(sum(branches)))
    return torch.cat(output_heads, dim=-1) @ output_projection_weight


def split_group_feed_forward(
    value: torch.Tensor,
    *,
    first_projection_weight: torch.Tensor,
    expand_weight: torch.Tensor,
    project_weight: torch.Tensor,
) -> torch.Tensor:
    """Split-family feed-forward core: ``e4m3(x @ first)`` followed by a per
    64-channel-group ``64 -> 256 -> 64`` MLP with the quadratic-gate activation.

    The vendor ``ffwd_512_chained`` kernel publishes both the first projection
    and the concatenated group outputs as E4M3; ``weight3`` and the cosine
    residual are applied by the following ``ffwd_proj`` kernel.
    """
    channels = value.shape[-1]
    if channels % 64:
        raise ValueError("split feed-forward channels must be divisible by 64")
    groups = channels // 64
    if first_projection_weight.shape != (channels, channels):
        raise ValueError("invalid split first projection shape")
    if expand_weight.shape != (groups, 64, 256):
        raise ValueError("invalid split group expansion shape")
    if project_weight.shape != (groups, 256, 64):
        raise ValueError("invalid split group projection shape")

    hidden = e4m3_round_trip(value @ first_projection_weight)
    outputs = [
        quadratic_gate_activation(group_hidden @ expand_weight[group])
        @ project_weight[group]
        for group, group_hidden in enumerate(hidden.split(64, dim=-1))
    ]
    return e4m3_round_trip(torch.cat(outputs, dim=-1))


def branched_window_block(
    value: torch.Tensor,
    *,
    expansion_weight: torch.Tensor,
    branch_projection_weight: torch.Tensor,
    output_projection_weight: torch.Tensor,
    feed_forward_cosine: torch.Tensor,
    qkv_weight: torch.Tensor,
    attention_scale: torch.Tensor,
    attention_bias: torch.Tensor,
    attention_projection_weight: torch.Tensor,
    attention_cosine: torch.Tensor,
    head_count: int,
    window_size: int,
    window_origin: tuple[int, int] = (0, 0),
) -> torch.Tensor:
    # The fused multi-head kernels publish the FFN residual as E4M3 before the
    # attention reads it (block-5 natural capture: 0.0386 -> 0.0077 MAE).
    def feed_forward(tokens: torch.Tensor) -> torch.Tensor:
        branch = branched_feed_forward(
            tokens,
            expansion_weight=expansion_weight,
            branch_projection_weight=branch_projection_weight,
            output_projection_weight=output_projection_weight,
        )
        return e4m3_round_trip(cosine_residual(tokens, branch, feed_forward_cosine))

    feed_forward_output = _per_token(feed_forward, value)
    attention_branch = window_attention(
        feed_forward_output,
        qkv_weight=qkv_weight,
        attention_scale=attention_scale,
        attention_bias=attention_bias,
        projection_weight=attention_projection_weight,
        head_count=head_count,
        window_size=window_size,
        window_origin=window_origin,
    )
    return _residual_per_token(feed_forward_output, attention_branch, attention_cosine)


def split_window_block(
    value: torch.Tensor,
    *,
    first_projection_weight: torch.Tensor,
    expand_weight: torch.Tensor,
    project_weight: torch.Tensor,
    feed_forward_projection_weight: torch.Tensor,
    feed_forward_cosine: torch.Tensor,
    qkv_weight: torch.Tensor,
    attention_scale: torch.Tensor,
    attention_bias: torch.Tensor,
    attention_projection_weight: torch.Tensor,
    attention_cosine: torch.Tensor,
    head_count: int,
    window_size: int,
    window_origin: tuple[int, int] = (0, 0),
) -> torch.Tensor:
    def feed_forward(tokens: torch.Tensor) -> torch.Tensor:
        branch = (
            split_group_feed_forward(
                tokens,
                first_projection_weight=first_projection_weight,
                expand_weight=expand_weight,
                project_weight=project_weight,
            )
            @ feed_forward_projection_weight
        )
        return cosine_residual(tokens, branch, feed_forward_cosine)

    feed_forward_output = _per_token(feed_forward, value)
    attention_branch = window_attention(
        feed_forward_output,
        qkv_weight=qkv_weight,
        attention_scale=attention_scale,
        attention_bias=attention_bias,
        projection_weight=attention_projection_weight,
        head_count=head_count,
        window_size=window_size,
        window_origin=window_origin,
    )
    return _residual_per_token(feed_forward_output, attention_branch, attention_cosine)


def global_block(
    value: torch.Tensor,
    *,
    expansion_weight: torch.Tensor,
    feed_forward_projection_weight: torch.Tensor,
    feed_forward_cosine: torch.Tensor,
    qkv_weight: torch.Tensor,
    attention_scale: torch.Tensor,
    attention_projection_weight: torch.Tensor,
    attention_cosine: torch.Tensor,
    head_count: int,
    logit_cap: float | None = GLOBAL_ATTENTION_LOGIT_CAP,
) -> torch.Tensor:
    shape = value.shape
    tokens = value.reshape(shape[0], shape[1] * shape[2], shape[3])
    feed_forward_branch = (
        e4m3_round_trip(quadratic_gate_activation(tokens @ expansion_weight))
        @ feed_forward_projection_weight
    )
    feed_forward_output = cosine_residual(
        tokens,
        feed_forward_branch,
        feed_forward_cosine,
    )
    attention_branch = cosine_attention(
        feed_forward_output,
        qkv_weight=qkv_weight,
        attention_scale=attention_scale
        * math.sqrt(feed_forward_output.shape[-1] // head_count),
        attention_bias=torch.zeros(
            head_count,
            tokens.shape[1],
            tokens.shape[1],
            dtype=value.dtype,
            device=value.device,
        ),
        projection_weight=attention_projection_weight,
        head_count=head_count,
        logit_cap=logit_cap,
        symmetric_logit_cap=True,
    )
    return cosine_residual(
        feed_forward_output,
        attention_branch,
        attention_cosine,
    ).reshape(shape)


def downsample(value: torch.Tensor, *, weight: torch.Tensor) -> torch.Tensor:
    return average_pool2(value) @ weight


def average_pool2(value: torch.Tensor) -> torch.Tensor:
    if value.ndim != 4 or value.shape[1] % 2 or value.shape[2] % 2:
        raise ValueError("average pool expects even rank-4 NHWC input")
    return (
        value[:, 0::2, 0::2, :]
        + value[:, 1::2, 0::2, :]
        + value[:, 0::2, 1::2, :]
        + value[:, 1::2, 1::2, :]
    ) * 0.25


def pad_spatial_end(value: torch.Tensor, multiple: int) -> torch.Tensor:
    if value.ndim != 4 or multiple <= 0:
        raise ValueError("spatial padding expects rank-4 NHWC and a positive multiple")
    pad_bottom = (-value.shape[1]) % multiple
    pad_right = (-value.shape[2]) % multiple
    return functional.pad(value, (0, 0, 0, pad_right, 0, pad_bottom))


def learned_upsample2(
    value: torch.Tensor,
    *,
    interpolation: torch.Tensor,
) -> torch.Tensor:
    if value.ndim != 4 or interpolation.shape != (value.shape[-1],):
        raise ValueError(
            "upsample expects NHWC input and one interpolation per channel"
        )
    batch_count, height, width, channels = value.shape
    right = torch.cat((value[:, :, 1:, :], value[:, :, -1:, :]), dim=2)
    horizontal_midpoint = value * (1 - interpolation) + right * interpolation
    horizontal = torch.stack((value, horizontal_midpoint), dim=3).reshape(
        batch_count, height, width * 2, channels
    )
    below = torch.cat((horizontal[:, 1:, :, :], horizontal[:, -1:, :, :]), dim=1)
    vertical_midpoint = horizontal * (1 - interpolation) + below * interpolation
    return torch.stack((horizontal, vertical_midpoint), dim=2).reshape(
        batch_count, height * 2, width * 2, channels
    )


def decoder_input_merge(
    value: torch.Tensor,
    *,
    skip: torch.Tensor,
    skip_sine: torch.Tensor,
) -> torch.Tensor:
    if value.ndim != 4 or skip.ndim != 4 or value.shape[0] != skip.shape[0]:
        raise ValueError("decoder input merge expects compatible NHWC tensors")
    if value.shape[-1] != skip.shape[-1] or skip_sine.shape != (value.shape[-1],):
        raise ValueError("decoder input merge channel mismatch")
    upsampled = nearest_upsample2_crop(
        value,
        height=skip.shape[1],
        width=skip.shape[2],
    )
    return upsampled + skip * skip_sine


def nearest_upsample2_crop(
    value: torch.Tensor,
    *,
    height: int,
    width: int,
) -> torch.Tensor:
    if value.ndim != 4 or height <= 0 or width <= 0:
        raise ValueError("nearest upsample expects rank-4 NHWC input and target extent")
    upsampled = value.repeat_interleave(2, dim=1).repeat_interleave(2, dim=2)
    if height > upsampled.shape[1] or width > upsampled.shape[2]:
        raise ValueError("target exceeds the doubled latent extent")
    return upsampled[:, :height, :width, :]


class NeuralRenderingModel(nn.Module):
    """Recovered U-Net graph (71-block HT or 31-block small preset) with external logical weights."""

    def __init__(
        self,
        weights: dict[str, torch.Tensor],
        topology: _topology.Topology | None = None,
    ):
        super().__init__()
        self.topology = topology or _topology.infer_logical(
            {name: tuple(value.shape) for name, value in weights.items()}
        )
        self._weight_attributes: dict[str, str] = {}
        for index, (name, value) in enumerate(sorted(weights.items())):
            attribute = f"weight_{index}"
            self.register_buffer(attribute, value.detach().to(dtype=torch.float32))
            self._weight_attributes[name] = attribute

    def weight(self, name: str) -> torch.Tensor:
        try:
            return getattr(self, self._weight_attributes[name])
        except KeyError as error:
            raise ValueError(f"missing logical weight: {name}") from error

    def _window(
        self,
        value: torch.Tensor,
        index: int,
        *,
        head_count: int,
        publish: bool = True,
    ) -> torch.Tensor:
        prefix = f"block{index}.layer0"
        origin = self.topology.window_origin(index)
        attention_bias = self.weight(f"{prefix}.attn_bias")
        if uses_fragment_swizzle(index, head_count):
            attention_bias = recover_attention_bias_layout(attention_bias)
        if f"{prefix}.ffn_expand_weight" in self._weight_attributes:
            output = branched_window_block(
                value,
                expansion_weight=self.weight(f"{prefix}.ffn_expand_weight"),
                branch_projection_weight=self.weight(
                    f"{prefix}.ffn_branch_projection_weight"
                ),
                output_projection_weight=self.weight(
                    f"{prefix}.ffn_output_projection_weight"
                ),
                feed_forward_cosine=self.weight(f"{prefix}.ffn_cos_skip"),
                qkv_weight=self.weight(f"{prefix}.qkv_weight"),
                attention_scale=self.weight(f"{prefix}.attn_scale"),
                attention_bias=attention_bias,
                attention_projection_weight=self.weight(f"{prefix}.projection_weight"),
                attention_cosine=self.weight(f"{prefix}.attn_cos_skip"),
                head_count=head_count,
                window_size=8,
                window_origin=origin,
            )
        else:
            output = window_block(
                value,
                expansion_weight=self.weight(f"{prefix}.weight1"),
                feed_forward_projection_weight=self.weight(f"{prefix}.weight2"),
                feed_forward_cosine=self.weight(f"{prefix}.ffn_cos_skip"),
                qkv_weight=self.weight(f"{prefix}.qkv_weight"),
                attention_scale=self.weight(f"{prefix}.attn_scale"),
                attention_bias=attention_bias,
                attention_projection_weight=self.weight(f"{prefix}.projection_weight"),
                attention_cosine=self.weight(f"{prefix}.attn_cos_skip"),
                head_count=head_count,
                window_size=8,
                window_origin=origin,
            )
        # The pre block is pooled before its publication and the post block
        # feeds the head; ``publish=False`` hands the half-precision output to
        # a fused transition.
        return output if index in (0, self.topology.post) or not publish else e4m3_round_trip(output)

    def _split_window(self, value: torch.Tensor, index: int) -> torch.Tensor:
        prefix = f"block{index}"
        return e4m3_round_trip(
            split_window_block(
                value,
                first_projection_weight=self.weight(
                    f"{prefix}.layer0.first_projection_weight"
                ),
                expand_weight=self.weight(f"{prefix}.layer0.group_expand_weight"),
                project_weight=self.weight(f"{prefix}.layer0.group_project_weight"),
                feed_forward_projection_weight=self.weight(f"{prefix}.layer1.weight3"),
                feed_forward_cosine=self.weight(f"{prefix}.layer1.ffn_cos_skip"),
                qkv_weight=self.weight(f"{prefix}.layer2.qkv_weight"),
                attention_scale=self.weight(f"{prefix}.layer2.attn_scale"),
                attention_bias=self._split_attention_bias(index),
                attention_projection_weight=self.weight(
                    f"{prefix}.layer3.projection_weight"
                ),
                attention_cosine=self.weight(f"{prefix}.layer3.attn_cos_skip"),
                head_count=16,
                window_size=8,
                window_origin=self.topology.window_origin(index),
            )
        )

    def _split_attention_bias(self, index: int) -> torch.Tensor:
        attention_bias = self.weight(f"block{index}.layer2.attn_bias")
        if uses_fragment_swizzle(index, 16):
            attention_bias = recover_attention_bias_layout(attention_bias)
        return attention_bias

    def _global(self, value: torch.Tensor, index: int) -> torch.Tensor:
        prefix = f"block{index}"
        return e4m3_round_trip(
            global_block(
                value,
                expansion_weight=self.weight(f"{prefix}.layer0.weight"),
                feed_forward_projection_weight=self.weight(f"{prefix}.layer1.weight"),
                feed_forward_cosine=self.weight(f"{prefix}.layer1.ffn_cos_skip"),
                qkv_weight=self.weight(f"{prefix}.layer2.qkv_weight"),
                attention_scale=self.weight(f"{prefix}.layer2.attn_scale"),
                attention_projection_weight=self.weight(
                    f"{prefix}.layer4.projection_weight"
                ),
                attention_cosine=self.weight(f"{prefix}.layer4.attn_cos_skip"),
                head_count=32,
            )
        )

    def _downsample_window(
        self,
        value: torch.Tensor,
        index: int,
        *,
        head_count: int,
    ) -> torch.Tensor:
        # The fused ``ds`` kernels pool the block's half-precision output before
        # its E4M3 publication (vendor transition captures: 0.025-0.028 versus
        # 0.026-0.031 when pooling the published tensor).
        transformed = self._window(
            value, index, head_count=head_count, publish=False
        )
        if index == self.topology.last_encoder_downsample:
            transformed = pad_spatial_end(transformed, 8)
        # The pooled tensor is published as E4M3 before the QMMA projection
        # (vendor transition captures: 0.010-0.021 versus 0.025-0.028 without).
        return e4m3_round_trip(
            e4m3_round_trip(average_pool2(transformed))
            @ self.weight(f"block{index}.layer0.weight0")
        )

    def _upsample_window(
        self,
        value: torch.Tensor,
        skip: torch.Tensor,
        index: int,
        *,
        head_count: int,
    ) -> torch.Tensor:
        prefix = f"block{index}.layer0"
        projected = value @ self.weight(f"{prefix}.weight0")
        skip_path = skip * self.weight(f"{prefix}.sin")
        upsampled = nearest_upsample2_crop(
            projected,
            height=skip.shape[1],
            width=skip.shape[2],
        )
        # The fused ``upsample`` kernels read the merged tensor as E4M3 (vendor
        # decoder captures: blocks 48/56/62 move from 0.037-0.041 to 0.019-0.022).
        return self._window(
            e4m3_round_trip(upsampled + skip_path), index, head_count=head_count
        )

    def forward(self, input_value: torch.Tensor, *, stages: dict[str, torch.Tensor] | None = None) -> torch.Tensor:
        """Optionally retain stage boundaries for the MLX parity tests."""
        topology = self.topology
        if stages is not None:
            stages["input"] = input_value
        adapter = self.weight("block0.layer0.input_adapter_weight")
        value = _per_token(lambda tokens: tokens @ adapter, input_value)
        # The fused pre kernel runs the block-0 window attention on the full
        # adapter output, then 2x2-average-pools and publishes once (vendor
        # block-0 capture: 0.0254 -> 0.0075 MAE versus pool-then-block).
        # The full-resolution skip the post block merges is that block-0
        # output (published E4M3), not the raw adapter output: the adapter
        # output carries the noise channels straight into the head and shows
        # up as pixel-level grain (four DLL goldens at 256: MAE 0.0118 -> 0.0055,
        # high-pass correlation 0.52 -> 0.94, spectral bands within 8%).
        block0_output = self._window(value, 0, head_count=1)
        del value
        full_resolution_skip = e4m3_round_trip(block0_output)
        if stages is not None:
            stages["full_skip"] = full_resolution_skip
        value = e4m3_round_trip(average_pool2(block0_output))
        del block0_output

        skips = []
        for stage, channels in enumerate(_topology.ENCODER_CHANNELS):
            head_count = _topology.HEADS[channels]
            blocks = topology.encoder_stage(stage)
            for index in blocks[:-1]:
                value = self._window(value, index, head_count=head_count)
            skips.append(value)
            if stages is not None:
                stages[f"skip{stage}"] = value
            value = self._downsample_window(value, blocks[-1], head_count=head_count)
            if stages is not None:
                stages[f"enc{stage + 1}_in" if stage < 3 else "enc_latent"] = value

        for index in topology.split_encoder:
            value = self._split_window(value, index)
        split_skip = value
        if stages is not None:
            stages["split_skip"] = value
        value = pad_spatial_end(value, 8)
        value = downsample(
            value,
            weight=self.weight(f"block{topology.split_encoder[-1]}.layer4.weight"),
        )
        value = e4m3_round_trip(value)
        if stages is not None:
            stages["split_latent"] = value
        for index in topology.global_stage:
            value = self._global(value, index)

        if stages is not None:
            stages["global_out"] = value
        bridge = f"block{topology.bridge}.layer0"
        value = decoder_input_merge(
            value @ self.weight(f"{bridge}.conv_weight"),
            skip=split_skip,
            skip_sine=self.weight(f"{bridge}.inp_upsample_sin"),
        )
        value = e4m3_round_trip(value)
        if stages is not None:
            stages["bridge_out"] = value
        for index in topology.split_decoder:
            value = self._split_window(value, index)

        if stages is not None:
            stages["split_decoder_out"] = value
        for stage in reversed(range(len(_topology.ENCODER_CHANNELS))):
            head_count = _topology.HEADS[_topology.ENCODER_CHANNELS[stage]]
            blocks = topology.decoder_stage(stage)
            value = self._upsample_window(value, skips[stage], blocks[0], head_count=head_count)
            for index in blocks[1:]:
                value = self._window(value, index, head_count=head_count)
            if stages is not None:
                stages[f"dec{stage}_out"] = value

        value = nearest_upsample2_crop(
            value,
            height=full_resolution_skip.shape[1],
            width=full_resolution_skip.shape[2],
        )
        post = f"block{topology.post}.layer0"
        merge_sin = self.weight(f"{post}.inp_merge_sin")
        merge_cos = self.weight(f"{post}.inp_merge_cos")
        value = _rows(lambda up, skip: up * merge_sin + skip * merge_cos, value, full_resolution_skip)
        del full_resolution_skip
        value = self._window(value, topology.post, head_count=1)
        out_gain = self.weight(f"{post}.out_gain")
        out_conv = self.weight(f"{post}.out_conv_weight")
        return _per_token(lambda tokens: tokens[..., :16] @ out_gain + tokens[..., 16:] @ out_conv, value)

    @property
    def blend_scale(self) -> float | None:
        """The network's temporal blend cap (``blockN.layer0.blend_scale`` of the post block), if packaged."""
        name = f"block{self.topology.post}.layer0.blend_scale"
        return float(self.weight(name).reshape(-1)[0]) if name in self._weight_attributes else None


def load_model(path: str | os.PathLike[str]) -> NeuralRenderingModel:
    from safetensors import safe_open

    with safe_open(str(path), framework="pt", device="cpu") as source:
        metadata = source.metadata() or {}
        if metadata.get("format") not in {
            "dlssnr-logical-v8",
            "dlssnr-logical-v9",
            "dlssnr-logical-v10",
            "dlssnr-logical-v11",
            "dlssnr-logical-v12",
            "dlssnr-logical-v13",
            "dlssnr-logical-v14",
            "dlssnr-logical-v15",
            "dlssnr-logical-v16",
            "dlssnr-logical-v17",
            "dlssnr-logical-v18",
        }:
            raise ValueError("source format must be dlssnr-logical-v8 through v18")
        if metadata.get("fully_logical") != "true":
            raise ValueError("source must declare fully_logical=true")
        names = source.keys()
        weights = {name: source.get_tensor(name) for name in names}
    return NeuralRenderingModel(weights)
