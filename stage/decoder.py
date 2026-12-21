# SPDX-License-Identifier: Apache-2.0

"""Forward decoded choices to one running Wearable Stage take (Python 3.9+).

    from decoder import Stage  # with stage/ on the import path
    stage = Stage()  # once per take, one sender
    stage.send(0, 0.91, at_ms=window_end_ms)
    stage.send(None, 0, at_ms=rest_window_end_ms)

Or pipe one JSON object per line to python3 stage/decoder.py
    {"slot":"up","confidence":0.91,"atMs":1797850000123}
    {"slot":null,"confidence":0,"atMs":1797850000456}

Replace atMs with each window's end in integer Unix milliseconds on the host.
Use indices 0..3 in scenes.json pad order or slot names. Only null with
confidence 0 releases. Blank lines are ignored. Each reply is JSON.
Bad input, a lost connection or a changed take stops the CLI. No retries.
"""

import argparse
from http.client import HTTPConnection, HTTPException
import json
import sys
import time


def _request(path, event=None):
    conn = HTTPConnection("127.0.0.1", 18765, timeout=2)
    try:
        if event is None:
            conn.request("GET", path)
        else:
            conn.request("POST", path, json.dumps(event), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"{path} returned HTTP {response.status}")
        return json.load(response)
    finally:
        conn.close()


class Stage:
    def __init__(self):
        state = _request("/v1/state")
        if not state["running"] or state["input"] not in ("decoder", "linked"):
            raise RuntimeError("Start a decoder or linked take first")
        if state["lastSeq"] != -1:
            raise RuntimeError("This take already has a sender. Start a fresh take")
        config = _request("/scenes.json")
        if config["version"] != state["version"] or config["version"] != 1:
            raise RuntimeError("Unsupported scene version")
        self.slots = tuple(pad["slot"] for pad in config["pads"])
        self._take = state
        self._seq = 0

    def send(self, slot, confidence, *, at_ms):
        """Return the decision, including normal rejections like stale or held.

        Invalid arguments raise ValueError before sending. A transport error
        or lost take raises and disables this sender. Start a new take to resume.
        """
        if self._seq is None:
            raise RuntimeError("Sender closed")
        if type(slot) is int and 0 <= slot < len(self.slots):
            slot = self.slots[slot]
        if slot is not None and slot not in self.slots:
            raise ValueError("Expected a pad index, slot name or null")
        if type(confidence) not in (int, float) or not 0 <= confidence <= 1:
            raise ValueError("Expected confidence in [0, 1]")
        if slot is None and confidence != 0:
            raise ValueError("Release requires confidence 0")
        if type(at_ms) is not int or not 0 <= at_ms < 2**53:
            raise ValueError("Expected an integer Unix timestamp in milliseconds")

        seq = self._seq
        self._seq = None  # A timeout leaves delivery uncertain.
        event = dict(version=1, run=self._take["run"], seq=seq,
                     atMs=at_ms, slot=slot, confidence=confidence)
        reply = _request("/v1/select", event)
        reply.pop("state", None)
        if reply.get("reason") in ("wrong-run", "stopped", "wrong-input", "out-of-order", "invalid"):
            raise RuntimeError(reply["reason"])
        self._seq = seq + 1
        return reply


def _demo(stage):
    take = stage._take
    if take["input"] != "decoder" or take.get("output") != "Offline cuts":
        raise RuntimeError("Demo requires a decoder take with OBS disabled")
    ensemble = take["scene"] == "ensemble"
    if ensemble:
        time.sleep(0.3)  # The first bar starts 250 ms after the take opens.
    slots = (2, 3) if ensemble else (0, 1, 3, 2)
    for slot in slots:
        for choice, confidence in ((slot, 1), (None, 0)):
            if choice is None:
                time.sleep(0.05)  # A later synthetic rest window.
            reply = stage.send(choice, confidence, at_ms=time.time_ns() // 1_000_000)
            print(json.dumps(reply), flush=True)
            if not reply["accepted"] and reply.get("reason") != "released":
                raise RuntimeError(reply["reason"])
        if ensemble:
            time.sleep(take["barMs"] / 1000 + 0.05)
        elif slot != slots[-1]:
            time.sleep(0.7)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--demo", action="store_true", help="send synthetic choices offline")
    args = parser.parse_args(argv)
    try:
        stage = Stage()
        if args.demo:
            return _demo(stage)
        for number, line in enumerate(sys.stdin, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                if not isinstance(row, dict) or set(row) != {"slot", "confidence", "atMs"}:
                    raise ValueError("Expected slot, confidence and atMs")
                reply = stage.send(row["slot"], row["confidence"], at_ms=row["atMs"])
            except ValueError as exc:
                raise ValueError(f"line {number}: {exc}") from exc
            print(json.dumps(reply), flush=True)
    except (OSError, HTTPException, KeyError, ValueError, RuntimeError) as exc:
        parser.exit(1, f"decoder: {exc}\n")


if __name__ == "__main__":
    main()
