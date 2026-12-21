// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

import static org.junit.Assert.*;

public final class JamSessionTest {
    private static final String RUN = "01234567-89ab-4cde-8fab-0123456789ab";
    private static final String OTHER = "11234567-89ab-4cde-8fab-0123456789ab";
    private static final String LINK = "wearable-stage://jam?run=";
    private static final String HEADER = "W1|" + RUN + "|";

    private static JamSession.Frame decode(String wire) {
        byte[] data = wire.getBytes(StandardCharsets.UTF_8);
        return JamSession.decode("rk_custom_client", data, 0, data.length);
    }

    @Test public void requiresAnUnambiguousCanonicalRun() {
        assertEquals(RUN, JamSession.runFromLink(LINK + RUN));
        for (String link : new String[] {null, LINK, LINK + "1-2-3-4-5", LINK + RUN + "\n",
                LINK + RUN.toUpperCase(Locale.ROOT), LINK + RUN + "&run=" + OTHER,
                LINK + RUN + "&bench=1", "wearable-stage://show?run=" + RUN}) {
            assertNull(link, JamSession.runFromLink(link));
        }
    }

    @Test public void respectsBinarySliceAndRejectsOtherChannels() {
        byte[] data = ("__" + HEADER + "2147483647|180|64|7|live_").getBytes(StandardCharsets.UTF_8);
        int size = data.length - 3;
        String channel = "rk_custom_client";
        JamSession.Frame frame = JamSession.decode(channel, data, 2, size);
        assertEquals(Integer.MAX_VALUE, frame.sequence);
        assertEquals("live · Bar 64 · 180 BPM · Drums Bass Chords", frame.status);
        assertArrayEquals(("A1|" + RUN + "|2147483647").getBytes(StandardCharsets.UTF_8), frame.receipt());
        assertNull(JamSession.decode("rk_custom_key", data, 2, size));
        assertNull(JamSession.decode(channel, null, 2, size));
        assertNull(JamSession.decode(channel, data, -1, size));
        assertNull(JamSession.decode(channel, data, Integer.MAX_VALUE, size));
        assertNull(JamSession.decode(channel, data, 2, -1));
        assertNull(JamSession.decode(channel, data, 2, size + 1));
        data[2] = (byte) 0xff;
        assertNull(JamSession.decode(channel, data, 2, size));
    }

    @Test public void rejectsNonCanonicalAndOutOfRangeFields() {
        for (String suffix : new String[] {"0|60|1|0|wait", "01|60|1|0|wait", "+1|60|1|0|wait",
                "2147483648|60|1|0|wait", "99999999999|60|1|0|wait", "1|59|0|0|wait",
                "1|181|0|0|wait", "1|60|65|0|wait", "1|60|-1|0|wait", "1|60|1|8|wait",
                "1|60|1|1|bench", "1|60|1|1|live\n", "1|60|1|1|live|", "1|60|1|1"}) {
            assertNull(suffix, decode(HEADER + suffix));
        }
        assertNull(decode("W2|" + RUN + "|1|60|1|1|live"));
        assertNull(decode("W1|" + RUN.toUpperCase(Locale.ROOT) + "|1|60|1|1|live"));
    }

    @Test public void mapsAllThreePartsAndUnknownTempo() {
        assertEquals("wait · Bar 0 · -- BPM · Rest", decode(HEADER + "1|0|0|0|wait").status);
        assertEquals("live · Bar 1 · 60 BPM · Drums", decode(HEADER + "1|60|1|1|live").status);
        assertEquals("live · Bar 2 · 99 BPM · Bass", decode(HEADER + "1|99|2|2|live").status);
        assertEquals("live · Bar 3 · 100 BPM · Chords", decode(HEADER + "1|100|3|4|live").status);
    }

    @Test public void staleAndForeignFramesCannotReplaceOrExtendTheDisplay() {
        JamSession session = new JamSession(RUN, 0);
        JamSession.Frame live = decode(HEADER + "3|120|8|3|live");
        assertTrue(session.accept(live, 100, 200));
        assertFalse(session.accept(decode("W1|" + OTHER + "|4|120|8|2|live"), 300, 301));
        assertFalse(session.accept(decode(HEADER + "2|120|7|2|end"), 400, 401));
        assertFalse(session.accept(live, 5000, 5001));
        assertEquals(live.status, session.status(5099));
        assertEquals("Waiting for phone", session.status(5100));
        JamSession.Frame next = decode(HEADER + "4|120|9|7|live");
        assertFalse(session.accept(next, 100, 5100));
        assertTrue(session.accept(next, 5101, 5102));
        session.clear();
        assertEquals("Waiting for phone", session.status(5103));
        assertFalse(session.accept(next, 5104, 5105));
        assertFalse(new JamSession(RUN, session.checkpoint()).accept(next, 5104, 5105));
    }

    @Test public void terminalStateSurvivesDisconnectAndReopeningTheSameRun() {
        JamSession session = new JamSession(RUN, 0);
        JamSession.Frame end = decode(HEADER + "5|120|9|3|end");
        JamSession.Frame live = decode(HEADER + "6|120|9|3|live");
        assertTrue(session.accept(end, 1, 2));
        assertEquals(end.status, session.status(2));
        assertFalse(session.accept(live, 3, 4));
        session.clear();
        assertEquals("Ended", session.status(5));
        assertFalse(session.accept(live, 6, 7));
        assertFalse(new JamSession(RUN, session.checkpoint()).accept(live, 8, 9));
        assertTrue(new JamSession(OTHER, 0).accept(decode("W1|" + OTHER + "|1|0|0|0|wait"), 10, 11));
    }
}
