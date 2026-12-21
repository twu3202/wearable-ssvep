# SPDX-License-Identifier: Apache-2.0

import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import call, patch

STAGE = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(STAGE)] + sys.path):
    import decoder


class DecoderTest(unittest.TestCase):
    def setUp(self):
        self.state = dict(running=True, run="abc", input="decoder", lastSeq=-1,
                          version=1, scene="drums", output="Offline cuts")
        self.config = json.loads((STAGE / "public/scenes.json").read_text())
        self.events = []
        self.reason = None
        http = patch.object(decoder, "HTTPConnection")
        self.addCleanup(http.stop)
        self.http = http.start()
        self.conn = self.http.return_value
        self.conn.getresponse.side_effect = self.response

    def response(self):
        method, path, *args = self.conn.request.call_args.args
        if method == "GET":
            data = {"/v1/state": self.state, "/scenes.json": self.config}[path]
        else:
            body, headers = args
            self.assertEqual((method, path), ("POST", "/v1/select"))
            self.assertEqual(headers["Content-Type"], "application/json")
            event = json.loads(body)
            self.events.append(event)
            reason = self.reason or ("released" if event["slot"] is None else None)
            data = dict(accepted=not reason, reason=reason, state=self.state)
        response = io.BytesIO(json.dumps(data).encode())
        response.status = 200
        return response

    def test_json_lines_preserve_window_and_low_confidence(self):
        self.state["input"] = "linked"
        self.config["pads"].reverse()
        lines = '\n{"slot":0,"confidence":0.1,"atMs":123}\n  \n{"slot":null,"confidence":0,"atMs":456}\n'
        with patch("sys.stdin", io.StringIO(lines)), patch("sys.stdout", io.StringIO()) as out:
            decoder.main([])
        self.http.assert_called_with("127.0.0.1", 18765, timeout=2)
        self.assertEqual(self.events, [
            dict(version=1, run="abc", seq=0, atMs=123, slot="right", confidence=0.1),
            dict(version=1, run="abc", seq=1, atMs=456, slot=None, confidence=0),
        ])
        self.assertEqual(len(out.getvalue().splitlines()), 2)

    def test_bad_input_never_releases(self):
        stage = decoder.Stage()
        for slot, confidence, at in [(-1, 1, 1), (4, 1, 1), (True, 1, 1), ("", 1, 1),
                                     (None, 0.1, 1), (None, False, 1), (0, float("nan"), 1),
                                     (0, 1, 1.2), (0, 1, True)]:
            with self.assertRaises(ValueError):
                stage.send(slot, confidence, at_ms=at)
        for line in ['{"slot":0,"confidence":1}', '{"atMs":1,"confidence":0}', 'null', '{']:
            with patch("sys.stdin", io.StringIO(line)), patch("sys.stderr", io.StringIO()), \
                    self.assertRaises(SystemExit):
                decoder.main([])
        self.assertFalse(self.events)

    def test_pinned_take_and_no_retry(self):
        stage = decoder.Stage()
        self.state["run"] = "different"
        self.reason = "stale"
        self.assertEqual(stage.send("up", 1, at_ms=1), dict(accepted=False, reason="stale"))
        self.reason = "wrong-run"
        with self.assertRaisesRegex(RuntimeError, "wrong-run"):
            stage.send("up", 1, at_ms=2)
        with self.assertRaisesRegex(RuntimeError, "closed"):
            stage.send("up", 1, at_ms=3)
        self.assertEqual([(e["run"], e["seq"]) for e in self.events], [("abc", 0), ("abc", 1)])

    def test_failed_delivery_disables_sender(self):
        stage = decoder.Stage()
        self.conn.getresponse.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            stage.send(1, 1, at_ms=1)
        with self.assertRaisesRegex(RuntimeError, "closed"):
            stage.send(1, 1, at_ms=2)

    def test_existing_sender_or_simultaneous_start(self):
        stage = decoder.Stage()
        self.state["lastSeq"] = 0
        with self.assertRaisesRegex(RuntimeError, "already has a sender"):
            decoder.Stage()
        self.reason = "out-of-order"
        with self.assertRaisesRegex(RuntimeError, "out-of-order"):
            stage.send(1, 1, at_ms=1)
        with self.assertRaisesRegex(RuntimeError, "closed"):
            stage.send(1, 1, at_ms=2)
        self.assertEqual(len(self.events), 1)

    def test_unsafe_demo(self):
        for change in [dict(input="linked"), dict(output="OBS program ready"), dict(output=None),
                       dict(input="manual"), dict(running=False)]:
            with patch.dict(self.state, change), patch("sys.stderr", io.StringIO()), \
                    self.assertRaises(SystemExit):
                decoder.main(["--demo"])
        self.assertFalse(self.events)

    @patch("decoder.time.sleep")
    def test_ensemble_waits_for_both_bars(self, sleep):
        self.state.update(scene="ensemble", barMs=4000)
        with patch("sys.stdout", io.StringIO()):
            decoder.main(["--demo"])
        self.assertEqual([e["slot"] for e in self.events], ["left", None, "right", None])
        self.assertEqual(sleep.call_args_list, [call(0.3), call(0.05), call(4.05), call(0.05), call(4.05)])
