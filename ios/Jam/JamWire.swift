// SPDX-License-Identifier: Apache-2.0
import Foundation

struct JamFrame: Decodable {
    let run: String
    let bpm: Int
    let bar: Int
    let mask: Int
    let state: String

    var valid: Bool {
        UUID(uuidString: run)?.uuidString.lowercased() == run
            && (bpm == 0 || (60...180).contains(bpm))
            && (0...64).contains(bar) && (0...7).contains(mask)
            && ["wait", "live", "end"].contains(state)
    }

    func data(sequence: Int) -> Data {
        Data("W1|\(run)|\(sequence)|\(bpm)|\(bar)|\(mask)|\(state)".utf8)
    }
}

// An SDK return code confirms neither the remote Activity nor its visible state.
// Match a recent application-level receipt for a frame we actually submitted.
struct JamReceipts {
    private(set) var sequence = 0
    private var sent: [Data: (Int, TimeInterval)] = [:]
    private var acknowledged = 0
    private var lastReceipt = -Double.infinity

    mutating func issue(_ frame: JamFrame, at now: TimeInterval) -> Data {
        sequence += 1
        sent = sent.filter { now - $0.value.1 < 5 }
        sent[Data("A1|\(frame.run)|\(sequence)".utf8)] = (sequence, now)
        return frame.data(sequence: sequence)
    }

    mutating func accept(_ payload: Data, at now: TimeInterval) -> Bool {
        guard let (id, time) = sent.removeValue(forKey: payload), id > acknowledged,
              now >= time, now - time < 5 else { return false }
        acknowledged = id
        lastReceipt = time
        return true
    }

    mutating func invalidate() {
        sent.removeAll()
        lastReceipt = -Double.infinity
    }

    func confirmed(at now: TimeInterval) -> Bool { now - lastReceipt < 5 }
}
