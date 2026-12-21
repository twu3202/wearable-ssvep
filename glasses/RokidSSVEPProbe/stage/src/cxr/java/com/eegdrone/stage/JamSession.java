// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Wire format and foreground HUD state. No input or stimulus control. */
final class JamSession {
    static final String CHANNEL = "rk_custom_client";
    static final int STALE_MS = 5_000;
    private static final int ENDED = -1;
    private static final String UUID =
            "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    private static final Pattern LINK = Pattern.compile("wearable-stage://jam\\?run=(" + UUID + ")");
    private static final Pattern WIRE = Pattern.compile("W1\\|(" + UUID + ")\\|([1-9][0-9]{0,9})"
            + "\\|(0|[6-9][0-9]|1[0-7][0-9]|180)\\|(0|[1-9]|[1-5][0-9]|6[0-4])"
            + "\\|([0-7])\\|(wait|live|end)");

    static String runFromLink(String link) {
        if (link == null) return null;
        Matcher match = LINK.matcher(link);
        return match.matches() ? match.group(1) : null;
    }

    static final class Frame {
        final String run, state, status;
        final int sequence;

        private Frame(Matcher match, int sequence) {
            this.sequence = sequence;
            run = match.group(1);
            state = match.group(6);
            String bpm = "0".equals(match.group(3)) ? "--" : match.group(3);
            int mask = Integer.parseInt(match.group(5));
            String parts = mask == 0 ? " Rest" : ((mask & 1) != 0 ? " Drums" : "")
                    + ((mask & 2) != 0 ? " Bass" : "") + ((mask & 4) != 0 ? " Chords" : "");
            status = state + " · Bar " + match.group(4) + " · " + bpm + " BPM ·" + parts;
        }

        byte[] receipt() {
            return ("A1|" + run + "|" + sequence).getBytes(StandardCharsets.UTF_8);
        }
    }

    static Frame decode(String channel, byte[] data, int offset, int length) {
        // A maximal W1 is 64 ASCII bytes. The grammar rejects UTF-8 replacement characters.
        if (!CHANNEL.equals(channel) || data == null || offset < 0 || length <= 0
                || length > 64 || offset > data.length - length) return null;
        Matcher match = WIRE.matcher(new String(data, offset, length, StandardCharsets.UTF_8));
        if (!match.matches()) return null;
        long sequence = Long.parseLong(match.group(2));
        return sequence > Integer.MAX_VALUE ? null : new Frame(match, (int) sequence);
    }

    final String run;
    private int checkpoint;
    private Frame current;
    private long expiresAt;

    JamSession(String run, int checkpoint) {
        this.run = run;
        this.checkpoint = checkpoint;
    }

    // Keep ordering and terminal state across timeouts, link loss and Activity restarts.
    int checkpoint() { return checkpoint; }

    boolean accept(Frame frame, long receivedAt, long now) {
        if (frame == null || !run.equals(frame.run) || checkpoint == ENDED
                || frame.sequence <= checkpoint || receivedAt > now
                || now - receivedAt >= STALE_MS) return false;
        checkpoint = "end".equals(frame.state) ? ENDED : frame.sequence;
        current = frame;
        expiresAt = receivedAt + STALE_MS;
        return true;
    }

    void clear() { current = null; }

    long remaining(long now) {
        return current == null ? 0 : Math.max(0, expiresAt - now);
    }

    String status(long now) {
        if (remaining(now) == 0) clear();
        if (current != null) return current.status;
        return checkpoint == ENDED ? "Ended" : "Waiting for phone";
    }
}
