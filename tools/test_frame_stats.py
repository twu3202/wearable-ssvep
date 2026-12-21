# SPDX-License-Identifier: Apache-2.0

import io
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import frame_stats


class FrameStatsTest(unittest.TestCase):
    def test_legacy_decimal_comma(self):
        data = "# measured_fps,59,8000\n# frames,3\ninterval_ms\n16,710001\n33,420002\n"
        self.assertEqual(frame_stats.read_intervals(io.StringIO(data)), [16710001, 33420002])

    def test_invalid_intervals(self):
        for row in ("0", "-1", "NaN", "inf", "16,17", "16.1,17", "16.0000001", "1e3"):
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, "line 3"):
                frame_stats.read_intervals(["interval_ms", "16", row])

    def test_empty_or_incomplete_dump(self):
        for rows in ([], ["16"], ["interval_ms"], ["# frames,3", "interval_ms", "16"]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                frame_stats.read_intervals(rows)

    def test_upper_median_and_population_sd(self):
        xs = [10_000_000, 30_000_000]
        stats = frame_stats.timing(xs)
        self.assertIn("callback=50.0000 Hz", stats)
        self.assertIn("population SD=10.0000 ms", stats)
        self.assertIn("upper median)=0", stats)
        self.assertIn("upper median=30.000000 ms", frame_stats.histogram(xs))

    def test_half_up_bins_overlap_off_grid_and_strict_long_threshold(self):
        xs = [100] * 7 + [40, 115, 116, 150, 250, 600]
        hist = frame_stats.histogram(xs)
        self.assertIn("0x=1", hist)
        self.assertIn("1x=9 (69.23%)", hist)
        self.assertIn("2x=1", hist)
        self.assertIn("3x=1", hist)
        self.assertIn("5x+=1", hist)
        self.assertIn("overlaps bins)=4 (30.77%)", hist)
        self.assertIn("upper median)=2", frame_stats.timing(xs))

    def test_full_session_and_hud_window(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()) as out:
            path = Path(tmp) / "frames_123.csv"
            path.write_text("# frames,602\ninterval_ms\n50.000000\n" + "10.000000\n" * 600)
            frame_stats.main([str(path)])
        full, hud = out.getvalue().splitlines()[1:3]
        self.assertIn("n=601", full)
        self.assertIn("worst=50.000000 ms", full)
        self.assertIn("n=600", hud)
        self.assertIn("worst=10.000000 ms", hud)
        self.assertIn("5x+=1", out.getvalue())

    def test_cli_reports_bad_line(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stderr(io.StringIO()) as err:
            path = Path(tmp) / "bad.csv"
            path.write_text("interval_ms\nNaN\n")
            with self.assertRaises(SystemExit) as stop:
                frame_stats.main([str(path)])
        self.assertEqual(stop.exception.code, 2)
        self.assertIn("line 2", err.getvalue())
