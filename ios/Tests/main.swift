// SPDX-License-Identifier: Apache-2.0
// Run with JamWire.swift on macOS. No CXR SDK or phone needed.
import Foundation

let run = "01234567-89ab-4cde-8fab-0123456789ab"
let frame = JamFrame(run: run, bpm: 108, bar: 2, mask: 6, state: "live")
precondition(frame.valid)
precondition(!JamFrame(run: run.uppercased(), bpm: 108, bar: 2, mask: 6, state: "live").valid)
precondition(!JamFrame(run: run, bpm: 181, bar: 1, mask: 7, state: "live").valid)
precondition(!JamFrame(run: run, bpm: 100, bar: 1, mask: 7, state: "bench").valid)
var link = JamReceipts()
let first = link.issue(frame, at: 0)
precondition(String(decoding: first, as: UTF8.self) == "W1|\(run)|1|108|2|6|live")
let ack = Data("A1|\(run)|1".utf8)
precondition(!link.confirmed(at: 0.2))
precondition(!link.accept(Data("A1|\(run)|2".utf8), at: 0.3))
precondition(link.accept(ack, at: 0.4))
precondition(!link.accept(ack, at: 0.5))
precondition(link.confirmed(at: 4.99))
precondition(!link.confirmed(at: 5))
_ = link.issue(frame, at: 6)
precondition(!link.accept(Data("A1|\(run)|2".utf8), at: 11))
_ = link.issue(frame, at: 12)
link.invalidate()
precondition(!link.accept(Data("A1|\(run)|3".utf8), at: 12.1))
precondition(link.sequence == 3)
print("Swift wire and receipt checks passed")
