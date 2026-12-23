"""How pytest runs the suites here.

    <comfy-venv>/bin/python3 -m pytest                 everything
    <comfy-venv>/bin/python3 -m pytest -k keystone     the ones with that in their name

Each `test_*.py` is a script that reports through `harness.py`, and is one
pytest item. They run several at a time: all of them are started when the
session starts, and an item then waits for its own to end. The ones that need
ComfyUI run in forks of a single booted one (`zygote.py`); the rest are
ordinary child processes.

Two limits keep the run honest, both in `pyproject.toml`: `suite_timeout` for
one suite and `run_budget` for all of them. A suite over either one fails and
says which.
"""

import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor

import pytest

TESTS = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(TESTS)

TOOK = "suites/seconds"  # in pytest's cache
NEEDS_COMFY = re.compile(r"COMFYUI_PATH")


def find_comfy():
    """The ComfyUI to test against, or None: the one named, the one this
    checkout sits in, or where the desktop app installs it."""
    named = os.environ.get("COMFYUI_PATH")
    for path in [named] if named else [
            os.path.dirname(os.path.dirname(ROOT)),
            os.path.expanduser("~/ComfyUI-Installs/ComfyUI/ComfyUI"),
            os.path.expanduser("~/ComfyUI")]:
        if os.path.isfile(os.path.join(path, "folder_paths.py")):
            return path
    return None


def pytest_addoption(parser):
    parser.addini("suite_timeout", "seconds one suite may take", default="30")
    parser.addini("run_budget", "seconds the whole run may take", default="60")
    parser.addoption("--jobs", type=int, default=min(6, os.cpu_count() or 1), help="suites at once")
    parser.addoption("--budget", type=float, default=None, help="override run_budget, in seconds")


class PlainDirectories:
    """The checkout's root has an `__init__.py`, ComfyUI's way in. To pytest that
    makes it a package to import before any test under it, which needs a server."""

    @staticmethod
    def pytest_collect_directory(path, parent):
        return pytest.Dir.from_parent(parent, path=path)


def pytest_configure(config):
    # Registered rather than defined here: a conftest is not asked about the
    # directories above its own.
    config.pluginmanager.register(PlainDirectories())


def pytest_pycollect_makemodule(module_path, parent):
    """In place of pytest's own module, which would import the script to look inside."""
    return SuiteFile.from_parent(parent, path=module_path)


class SuiteFile(pytest.File):
    def collect(self):
        yield Suite.from_parent(self, name=self.path.stem)


class SuiteFailed(Exception):
    pass


class Suite(pytest.Item):
    def runtest(self):
        code, said, _ = self.config.suites.result(self.path.name)
        if code == 0:
            skipped = [line for line in said.splitlines() if line.startswith("skipped: ")]
            if skipped:
                pytest.skip(skipped[0].removeprefix("skipped: "))
            return
        why = code if isinstance(code, str) else f"exit code {code}"
        raise SuiteFailed("\n".join([*said.rstrip().splitlines()[-40:], f"[{why}]"]))

    def repr_failure(self, excinfo):
        if isinstance(excinfo.value, SuiteFailed):
            return str(excinfo.value)
        return super().repr_failure(excinfo)

    def reportinfo(self):
        return self.path, 0, self.name


class Zygote:
    """The booted ComfyUI, from this side of the pipe."""

    def __init__(self, comfy, work):
        self.waiting, self.lock = {}, threading.Lock()
        self.log = os.path.join(work, "zygote.log")
        with open(self.log, "w") as log:
            self.proc = subprocess.Popen(
                [sys.executable, os.path.join(TESTS, "zygote.py")], cwd=ROOT,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, text=True,
                env={**os.environ, "COMFYUI_PATH": comfy,
                     # macOS aborts a fork of a process that has touched Objective-C.
                     "OBJC_DISABLE_INITIALIZE_FORK_SAFETY": "YES",
                     # And its BLAS hands work to threads a fork does not have.
                     "VECLIB_MAXIMUM_THREADS": "1", "OMP_NUM_THREADS": "1"})
        self.booted = Future()
        threading.Thread(target=self._listen, daemon=True).start()

    def _listen(self):
        for line in self.proc.stdout:
            answer = json.loads(line)
            if "booted" in answer:
                self.booted.set_result(None if answer["booted"] else answer["why"])
            else:
                with self.lock:
                    asked = self.waiting.pop(answer["suite"])
                asked.set_result((answer["code"], answer["seconds"]))
        if not self.booted.done():
            self.booted.set_result("ComfyUI died while booting; it printed:\n" + self._tail())
        with self.lock:
            for asked in self.waiting.values():
                asked.set_result(("the shared ComfyUI died", 0.0))
            self.waiting.clear()

    def _tail(self):
        with open(self.log, errors="replace") as log:
            return log.read()[-2000:]

    def run(self, suite, out, timeout):
        asked = Future()
        with self.lock:
            self.waiting[suite] = asked
            self.proc.stdin.write(json.dumps({"suite": suite, "out": out, "timeout": timeout}) + "\n")
            self.proc.stdin.flush()
        return asked.result()

    def close(self):
        self.proc.stdin.close()
        try:
            self.proc.wait(5)
        except subprocess.TimeoutExpired:
            self.proc.kill()


class Suites:
    def __init__(self, names, jobs, timeout, budget, took):
        self.work = tempfile.TemporaryDirectory(prefix="mmc-suites-")
        self.timeout, self.budget = timeout, budget
        self.began = time.monotonic()
        self.stopping = False
        self.comfy = find_comfy()
        booted = []
        for name in names:
            with open(os.path.join(TESTS, name), encoding="utf-8") as handle:
                if NEEDS_COMFY.search(handle.read()):
                    booted.append(name)
        self.booted = set(booted)
        self.zygote = (Zygote(self.comfy, self.work.name)
                       if booted and self.comfy and hasattr(os, "fork") else None)
        # The plain ones first: they fill the seconds ComfyUI spends booting. Then
        # whatever took longest last time, so the run does not end waiting on one.
        self.pool = ThreadPoolExecutor(jobs)
        self.futures = {name: self.pool.submit(self._run, name)
                        for name in sorted(names, key=lambda name: (name in self.booted, -took.get(name, 0.0), name))}

    def result(self, name):
        return self.futures[name].result()

    def _left(self):
        return self.budget - (time.monotonic() - self.began)

    def _run(self, name):
        if self.stopping:
            return "stopped", "", 0.0
        if name in self.booted and not self.comfy:
            return 0, "skipped: no ComfyUI found; set COMFYUI_PATH", 0.0
        shared = name in self.booted and self.zygote
        if shared:
            why = self.zygote.booted.result()
            if why:
                return "ComfyUI did not boot", why, 0.0
        left = self._left()
        if left <= 0:
            return f"not started: the run is over its {self.budget:g} s", "", 0.0
        limit = min(self.timeout, left)
        out = os.path.join(self.work.name, name + ".log")
        code, seconds = (self.zygote.run(name, out, limit) if shared
                         else self._child(name, out, limit))
        with open(out, encoding="utf-8", errors="replace") as handle:
            said = handle.read()
        if code == "timeout":
            code = (f"killed after {seconds:.0f} s, the limit for one suite" if limit == self.timeout
                    else f"killed after {seconds:.0f} s: the run is over its {self.budget:g} s")
        return code, said, seconds

    def _child(self, name, out, limit):
        env = {**os.environ, **({"COMFYUI_PATH": self.comfy} if self.comfy else {})}
        began = time.monotonic()
        with open(out, "w") as log:
            proc = subprocess.Popen([sys.executable, os.path.join(TESTS, name)], cwd=ROOT, env=env,
                                    stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                    start_new_session=True)
        try:
            code = proc.wait(limit)
        except subprocess.TimeoutExpired:
            if hasattr(os, "killpg"):
                os.killpg(proc.pid, signal.SIGKILL)
            else:
                proc.kill()
            proc.wait()
            code = "timeout"
        return code, time.monotonic() - began

    def close(self):
        self.stopping = True
        if self.zygote:
            self.zygote.close()
        self.pool.shutdown(cancel_futures=True)
        self.work.cleanup()


def pytest_collection_finish(session):
    config = session.config
    names = [item.path.name for item in session.items if isinstance(item, Suite)]
    if names and not config.option.collectonly:
        budget = config.option.budget or float(config.getini("run_budget"))
        config.suites = Suites(names, config.option.jobs, float(config.getini("suite_timeout")), budget,
                               config.cache.get(TOOK, {}))


def pytest_sessionfinish(session):
    suites = getattr(session.config, "suites", None)
    if suites:
        took = {name: future.result()[2] for name, future in suites.futures.items()
                if future.done() and not future.cancelled() and not future.exception()}
        cache = session.config.cache
        cache.set(TOOK, {**cache.get(TOOK, {}), **took})
        session.config.slowest = sorted(((s, name) for name, s in took.items()), reverse=True)[:10]
        suites.close()


def pytest_terminal_summary(terminalreporter, config):
    slowest = getattr(config, "slowest", None)
    if slowest:
        terminalreporter.write_sep("-", "slowest suites")
        for seconds, name in slowest:
            terminalreporter.write_line(f"{seconds:6.1f} s  {name}")
