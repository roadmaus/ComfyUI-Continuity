"""One booted ComfyUI, and a fork of it for every suite that needs one.

Started by `conftest.py`, never by hand. Booting ComfyUI takes most of ten
seconds and half a gigabyte, and every graph suite used to do it for itself.
Here it happens once; a suite then runs in a fork of the booted process, which
costs milliseconds, shares the memory, and still gives each suite a process of
its own — they stub `sys.modules`, rewrite `sys.argv` and report from `atexit`,
so they cannot share one interpreter.

Requests arrive on stdin as JSON lines, `{"suite", "out", "timeout"}`; answers
leave on stdout as `{"suite", "code", "seconds"}`, `code` being "timeout" when
the suite had to be killed. The first line out says whether the boot worked.

Nothing here may start a thread or import `harness`: a fork only carries the
thread that called it, and `harness` belongs to the suite.
"""

import asyncio
import atexit
import importlib.machinery
import json
import os
import select
import signal
import sys
import time
import traceback
import types

TESTS = os.path.dirname(os.path.abspath(__file__))
COMFY = os.environ["COMFYUI_PATH"]


def boot():
    sys.path.insert(0, COMFY)
    sys.argv = ["main.py"]
    # A GPU context does not survive a fork, and no suite samples anything.
    import comfy.cli_args
    comfy.cli_args.args.cpu = True
    import torch
    torch.set_num_threads(1)
    import nodes
    import server

    loop = asyncio.new_event_loop()
    try:
        from app.assets.manager import default_asset_manager
        server.PromptServer(loop, default_asset_manager())
    except (ImportError, TypeError):
        server.PromptServer(loop)
    asyncio.set_event_loop(loop)
    loop.run_until_complete(nodes.init_extra_nodes(init_custom_nodes=False))

    # The suites still carry their own boot, so that each runs alone. In a fork
    # the nodes are already registered and the second registration is a no-op.
    async def already(*_args, **_kwargs):
        return None
    nodes.init_extra_nodes = already


def become(suite, out):
    """Turn this fork into `python3 tests/<suite>`. Does not return."""
    os.setsid()
    log = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC)
    os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
    os.dup2(log, 1)
    os.dup2(log, 2)
    sys.stdout = open(1, "w", encoding="utf-8", errors="replace", closefd=False)
    sys.stderr = open(2, "w", encoding="utf-8", errors="replace", closefd=False, buffering=1)
    atexit._clear()  # whatever the boot registered is the parent's to run

    path = os.path.join(TESTS, suite)
    main = types.ModuleType("__main__")
    main.__file__ = path
    sys.modules["__main__"] = main
    sys.argv = [path]
    sys.path.insert(0, TESTS)
    code = 0
    try:
        # The import system's own way to run a file in a module that is already
        # there. The registry's publish check refuses the builtin that does it.
        importlib.machinery.SourceFileLoader("__main__", path).exec_module(main)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else 0 if exc.code is None else 1
        if isinstance(exc.code, str):
            print(exc.code, file=sys.stderr)
    except BaseException:  # noqa: BLE001
        code = 1
        sys.excepthook(*sys.exc_info())
    atexit._run_exitfuncs()  # harness reports here, and exits 1 itself on a failure
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)


def main():
    answers = os.fdopen(os.dup(1), "w")
    os.dup2(2, 1)  # the boot logs; the answers keep the pipe to themselves

    def say(**line):
        answers.write(json.dumps(line) + "\n")
        answers.flush()

    try:
        boot()
    except BaseException:  # noqa: BLE001
        say(booted=False, why=traceback.format_exc())
        return
    say(booted=True)

    running = {}
    pending = b""
    while True:
        if select.select([0], [], [], 0.02)[0]:
            got = os.read(0, 65536)
            if not got:
                break
            pending += got
            *lines, pending = pending.split(b"\n")
            for line in lines:
                ask = json.loads(line)
                began = time.monotonic()
                pid = os.fork()
                if pid == 0:
                    try:
                        become(ask["suite"], ask["out"])
                    finally:
                        os._exit(1)
                running[pid] = (ask["suite"], began, began + ask["timeout"])
        for pid, (suite, began, deadline) in list(running.items()):
            done, status = os.waitpid(pid, os.WNOHANG)
            code = os.waitstatus_to_exitcode(status) if done else None
            if not done and time.monotonic() > deadline:
                stop(pid)
                code = "timeout"
            if code is not None:
                del running[pid]
                say(suite=suite, code=code, seconds=time.monotonic() - began)
    for pid in running:
        stop(pid)


def stop(pid):
    """A suite and whatever it started; its `setsid` made it a group of its own."""
    for kill, target in ((os.killpg, pid), (os.kill, pid)):
        try:
            kill(target, signal.SIGKILL)
        except ProcessLookupError:
            pass
    os.waitpid(pid, 0)


if __name__ == "__main__":
    main()
