# SPDX-License-Identifier: Apache-2.0

"""Choreographer callback intervals. Optical timing requires a light sensor."""

import argparse
import re
from decimal import Decimal
from pathlib import Path
from statistics import mean, median_high, pstdev


def read_intervals(lines):
    """Read MainActivity.dumpFrames output, preserving integer nanoseconds."""
    intervals = []
    frames = None
    header = False
    for number, line in enumerate(lines, 1):
        row = line.strip()
        if not row:
            continue
        if not header:
            if row.startswith("# frames,"):
                count = row.split(",", 1)[1]
                if not count.isdecimal():
                    raise ValueError(f"line {number}: invalid frame count")
                frames = int(count)
            elif row == "interval_ms":
                header = True
            elif not row.startswith("#"):
                raise ValueError(f"line {number}: expected interval_ms header")
            continue
        # Legacy locale-dependent dumps used a decimal comma with six digits.
        if not re.fullmatch(r"\d{1,13}(?:\.\d{1,6}|,\d{6})?", row):
            raise ValueError(f"line {number}: invalid interval_ms")
        ns = int(Decimal(row.replace(",", ".")) * 1_000_000)
        if not 0 < ns < 2**63:
            raise ValueError(f"line {number}: interval out of range")
        intervals.append(ns)
    if not header:
        raise ValueError("missing interval_ms header")
    if not intervals:
        raise ValueError("no intervals")
    if frames is not None and frames != len(intervals) + 1:
        raise ValueError(f"{frames} frames but {len(intervals)} intervals")
    return intervals


def timing(xs):
    base = median_high(xs)
    long_count = sum(x > base * 3 // 2 for x in xs)
    avg = mean(xs)
    return (f"n={len(xs)}  mean={avg / 1e6:.6f} ms  callback={1e9 / avg:.4f} Hz  "
            f"population SD={pstdev(xs) / 1e6:.4f} ms  worst={max(xs) / 1e6:.6f} ms  "
            f"long (>1.5x upper median)={long_count}")


def histogram(xs):
    """Match ProbeView.histogram. Off-grid intervals also count in rounded bins."""
    base = median_high(xs)
    bins = [0] * 6
    off_grid = 0
    for x in xs:
        ratio = x / base
        multiple = int(ratio + 0.5)
        bins[min(multiple, 5)] += 1
        if abs(ratio - multiple) > 0.15:
            off_grid += 1

    def share(count):
        return f"{count} ({count / len(xs):.2%})"

    labels = ("0x", "1x", "2x", "3x", "4x", "5x+")
    counts = "  ".join(f"{k}={share(n)}" for k, n in zip(labels, bins))
    return (f"Full-session histogram (upper median={base / 1e6:.6f} ms)\n{counts}\n"
            f"Off-grid (>0.15 periods from nearest multiple, overlaps bins)={share(off_grid)}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="frames_<timestamp>.csv from the Android probe")
    args = parser.parse_args(argv)
    try:
        with args.csv.open(encoding="utf-8-sig") as source:
            xs = read_intervals(source)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))

    print(__doc__)
    print("Full session  ", timing(xs))
    print("HUD window (last up to 600)  ", timing(xs[-600:]) if len(xs) >= 2 else "too short")
    print(histogram(xs))
    if len(xs) < 30:
        print("The HUD hides the histogram below 30 intervals.")


if __name__ == "__main__":
    main()
