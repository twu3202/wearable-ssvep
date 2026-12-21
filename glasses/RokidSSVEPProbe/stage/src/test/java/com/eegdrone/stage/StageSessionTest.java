// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import org.junit.Test;

import java.util.UUID;

import static org.junit.Assert.*;

public final class StageSessionTest {
    private static void tap(StageSession s, long start) {
        s.press(66, start, false, start);
        s.release(66, start, start + 50, false, start + 50);
    }

    @Test public void offlinePreviewDoesNotPermitFlicker() {
        StageSession s = new StageSession("missing", false, false);
        assertEquals("drums", s.scene);
        tap(s, 1);
        assertFalse(s.bench());
        s.switchScene();
        assertEquals("ensemble", s.scene);
        s.switchScene();
        assertEquals("drums", s.scene);
    }

    @Test public void invalidKeysOrFocusLossCannotConfirm() {
        StageSession s = new StageSession("drums", false, true);
        s.release(66, 0, 50, false, 50);
        assertFalse(s.bench());
        s.press(66, 100, false, 100);
        s.release(66, 100, 600, false, 600);
        assertFalse(s.bench());
        s.press(66, 700, false, 700);
        s.press(66, 700, true, 760);
        s.release(66, 700, 780, false, 780);
        assertFalse(s.bench());
        s.press(66, 800, false, 800);
        s.release(66, 800, 830, true, 830);
        assertFalse(s.bench());
        s.press(66, 900, false, 900);
        s.release(23, 900, 950, false, 950);
        assertFalse(s.bench());
        s.press(66, 1000, false, 1000);
        s.stop();
        s.release(66, 1000, 1050, false, 1050);
        assertFalse(s.bench());
    }

    @Test public void secondPressStopsOnDownAndReleaseDoesNotRestart() {
        StageSession s = new StageSession("drums", false, true);
        tap(s, 0);
        assertTrue(s.bench());
        s.press(23, 100, false, 100);
        assertFalse(s.bench());
        s.release(23, 100, 150, false, 150);
        assertFalse(s.bench());
    }

    @Test public void rapidRestartChangesTrialEvenWhenHostMissesPreview() {
        StageSession s = new StageSession("drums", true, true);
        assertEquals("mode=preview", s.heartbeat(false));
        s.update("a", "drums", true, "", 0);
        tap(s, 0);
        assertEquals("mode=preview&run=a", s.heartbeat(false));
        String prefix = "mode=bench&run=a&trial=";
        String first = s.heartbeat(true);
        assertTrue(first.startsWith(prefix));
        assertEquals(4, UUID.fromString(first.substring(prefix.length())).version());
        s.update("a", "drums", true, "Kick", 100);
        assertEquals(first, s.heartbeat(true));

        tap(s, 120); // Stop and start again before the next 400 ms poll.
        assertEquals("mode=preview&run=a", s.heartbeat(true));
        tap(s, 190);
        assertEquals("mode=preview&run=a", s.heartbeat(false));
        s.tick(400);
        String second = s.heartbeat(true);
        assertTrue(second.startsWith(prefix));
        assertNotEquals(first, second);
        assertEquals(4, UUID.fromString(second.substring(prefix.length())).version());
        s.disconnect();
        assertEquals("mode=preview&run=a", s.heartbeat(true));
    }

    @Test public void statusUpdatesCannotExtendHardLimit() {
        StageSession s = new StageSession("drums", true, true);
        s.update("a", "drums", true, "", 0);
        tap(s, 0);
        for (int i = 400; i <= 15_000; i += 400) {
            s.update("a", "drums", true, "Kick", i);
        }
        s.tick(15_049);
        assertTrue(s.bench());
        s.tick(15_050);
        assertFalse(s.bench());
        assertTrue(s.status().endsWith("Kick"));
    }

    @Test public void linkedBenchRequiresTwoIndependentGates() {
        StageSession locked = new StageSession("drums", true, false);
        locked.update("a", "drums", true, "", 1);
        tap(locked, 10);
        assertFalse(locked.bench());
        StageSession s = new StageSession("drums", true, true);
        tap(s, 1);
        assertFalse(s.bench());
        s.update("a", "drums", false, "", 100);
        tap(s, 110);
        assertFalse(s.bench());
        s.update("a", "drums", true, "", 200);
        assertFalse(s.bench());
        tap(s, 210);
        assertTrue(s.bench());
        s.update("a", "drums", false, "", 300);
        s.update("a", "drums", true, "", 400);
        assertFalse(s.bench());
    }

    @Test public void runOrSceneChangesCancelHeldKeysAndActiveIntervals() {
        StageSession s = new StageSession("drums", true, true);
        s.update("a", "drums", true, "", 1);
        s.press(66, 10, false, 10);
        s.update("b", "drums", true, "", 20);
        s.release(66, 10, 25, false, 25);
        assertFalse(s.bench());
        tap(s, 50);
        assertTrue(s.bench());
        s.update("c", "drums", true, "", 110);
        assertFalse(s.bench());
        tap(s, 150);
        assertTrue(s.bench());
        s.update("c", "ensemble", true, "", 210);
        assertFalse(s.bench());
        s.switchScene();
        assertEquals("ensemble", s.scene);
        assertFalse(s.bench());
    }

    @Test public void lostStalledOrRestoredLinkNeedsNewConfirmation() {
        StageSession s = new StageSession("drums", true, true);
        s.update("a", "drums", true, "", 1);
        tap(s, 10);
        s.disconnect();
        assertFalse(s.bench());
        assertEquals("a", s.lastRun);
        s.update("a", "drums", true, "", 100);
        assertFalse(s.bench());
        tap(s, 110);
        s.tick(999);
        assertTrue(s.bench());
        s.tick(1000);
        assertFalse(s.bench());
        tap(s, 1010);
        assertFalse(s.bench());
        s.update("a", "drums", true, "", 1100);
        tap(s, 1110);
        s.update("a", "drums", true, "", 2000);
        assertFalse(s.bench());
    }

    @Test public void sampledSineUsesRadiansAndElapsedTimeEvenAfterSkippedFrames() {
        assertEquals(150, StageSession.green(8, 0, 0));
        assertEquals(255, StageSession.green(8, Math.PI / 2, 0));
        assertEquals(45, StageSession.green(8, 0, 93_750_000));
        assertEquals(255, StageSession.green(8, 0, 1_031_250_000));
    }
}
