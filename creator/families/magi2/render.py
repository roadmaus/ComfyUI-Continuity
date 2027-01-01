"""How MAGI-2 renders: the family's half of the loop in `core/emit.py`."""

from ... import compile as compiler
from ... import models as core
from ... import raylight
from .. import base
from . import declare, grammar, models, pack, sampling as sampling_mod


class MAGI2(base.Family):
    """MAGI-2, behind the family contract. See the package docstring."""

    id = declare.ID
    label = declare.LABEL
    produces = declare.PRODUCES
    output_stem = declare.OUTPUT_STEM
    rules = declare.RULES
    compile_error = compiler.CompileError

    def weights_from_blob(self, data):
        return core.Weights.from_blob(data, models.SLOTS)

    def resolve_sampling(self, data, widgets):
        return sampling_mod.resolve(data, widgets)

    def run_context(self, data):
        # The piece's own switches are seen here and nowhere later.
        grammar.refuse_piece(data)
        return None

    def preflight(self, sampling, acceleration, weights):
        if raylight.enabled(weights):
            raise ValueError(
                "MAGI-2 runs each clip on one card, so the multi-GPU backend has "
                "nothing to split. Set the backend back to one GPU in the "
                "node's 'weights' control.")
        pack.require()
        offered = pack.options(pack.FOR_KSAMPLER, "quality")
        if offered and sampling.quality not in offered:
            raise sampling_mod.SamplingError(
                f"sampling.quality is {sampling.quality!r}, and the installed "
                f"{pack.NAME} offers {', '.join(map(str, offered))}")
        missing = pack.missing_sound_file()
        if missing:
            raise ValueError(missing)

    def compile(self, payload, image_size):
        grammar.refuse_payload(payload)
        return compiler.compile_segment(payload, image_size, family=self.id)

    def padding_frames(self, compiled):
        return declare.PADDING

    def routes(self, compiled, labels):
        return {}

    def check(self, weights, where, audio=True, face=False):
        core.check(weights, models.REQUIRED)
        if core.is_gguf(weights.dit):
            raise ValueError(
                f"{weights.dit} is a GGUF file, which MAGI-2 cannot load as its "
                f"model. Pick a safetensors file in the node's 'weights' control.")


FAMILY = MAGI2()
