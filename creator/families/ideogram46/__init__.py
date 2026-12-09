"""Ideogram 4.6 Dev: Ideogram 4.0's 9.3B single-stream DiT behind the same
Qwen3-VL-8B encoder and Flux 2 VAE file, retrained to read reference pictures,
to sample without CFG in 12 steps, and to edit its first picture in place.

A family of its own rather than an edition of `ideogram4`, for the reason Qwen
Image 2.1 is not an edition of Qwen Image Edit: the guider is different (one
model, no polish tail), the schedule's numbers are different, the reference
story is the opposite one (refused there, native here), and there is a pass
after the decode (`Ideogram46Snapback`). What the two share — the scheduler's
arithmetic, the JSON caption's key order — is imported from `ideogram4`, not
copied.

No imports here, for the reason `families/__init__.py` gives.
"""
