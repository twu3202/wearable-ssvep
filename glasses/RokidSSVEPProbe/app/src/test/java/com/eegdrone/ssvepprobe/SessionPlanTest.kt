// SPDX-License-Identifier: Apache-2.0

package com.eegdrone.ssvepprobe

import org.junit.Assert.*
import org.junit.Test

class SessionPlanTest {
    private val pair = "112,292,56,56;312,292,56,56"

    @Test fun launcherShowsStillRings() {
        val plan = SessionPlan.parse(null, null, null, 0)
        assertEquals("preview", plan.wave)
        assertEquals("ring", plan.targetStyle(null))
        assertEquals(listOf(112, 312), plan.boxes.map { it.x })
        assertFalse(plan.allowCamera)
    }

    @Test fun filledPreviewShowsOneRectangleWithoutStimulatingOrOpeningCamera() {
        val plan = SessionPlan.parse("preview", "136,284,208,72", "hw", 500)
        assertEquals("preview", plan.wave)
        assertEquals(listOf(Target(136, 284, 208, 72)), plan.boxes)
        assertEquals("fill", plan.targetStyle("fill"))
        assertEquals(0L, plan.flashMs)
        assertFalse(plan.allowCamera)
    }

    @Test fun fourDirectionPreviewPreservesOrderAndLeavesTheCenterClear() {
        val boxes = "222,236,36,36;222,368,36,36;96,302,36,36;348,302,36,36"
        val plan = SessionPlan.parse("preview", boxes, null, 0)
        assertEquals("preview", plan.wave)
        assertEquals("fill", plan.targetStyle("fill"))
        assertFalse(plan.allowCamera)
        assertEquals(0L, plan.flashMs)
        val centers = plan.boxes.map { (it.x + it.width / 2) to (it.y + it.height / 2) }
        assertEquals(listOf(240 to 254, 240 to 386, 114 to 320, 366 to 320), centers)
        // No pad enters the central 216 x 96 px region reserved for the object.
        for (box in plan.boxes) {
            assertTrue(box.x + box.width <= 132 || box.x >= 348 ||
                box.y + box.height <= 272 || box.y >= 368)
        }
    }

    @Test fun activeBoxesKeepTheirFillDefaultAndAcceptRingOverride() {
        val plan = SessionPlan.parse("sine", pair, null, 0)
        assertEquals("fill", plan.targetStyle(null))
        assertEquals("ring", plan.targetStyle("ring"))
    }

    @Test fun passiveLaunchesIgnoreFlashAndCamera() {
        for (wave in listOf(null, "preview", "idle", "ramp", "unknown")) {
            val plan = SessionPlan.parse(wave, null, "hw", 500)
            assertEquals(0L, plan.flashMs)
            assertFalse(plan.allowCamera)
        }
    }

    @Test fun phoneBoxesOverrideCameraEvenWithDetectorParameter() {
        val plan = SessionPlan.parse("sine", pair, "hw", 0)
        assertEquals("sine", plan.wave)
        assertEquals(2, plan.boxes.size)
        assertFalse(plan.allowCamera)
    }

    @Test fun brokenSnapshotNeverFallsBackToFlickeringGridOrChangesIndices() {
        for (bad in listOf("", "$pair;garbage", "10,90,oops,10,20", "0,79,20,20",
                "479,540,2,3", "20,90,2,2147483647", List(7) { pair }.joinToString(";"))) {
            assertEquals(SessionPlan("idle", emptyList(), false, 0),
                SessionPlan.parse("sine", bad, "yunet", 500))
        }
    }

    @Test fun gridAndCameraRequireDistinctRequests() {
        assertFalse(SessionPlan.parse("square", null, null, 0).allowCamera)
        for (detector in listOf("hw", "yunet")) {
            val plan = SessionPlan.parse("sine", null, detector, 120)
            assertTrue(plan.allowCamera)
            assertEquals(120L, plan.flashMs)
        }
    }

    @Test fun badFrequencyListCannotShiftOrReuseTags() {
        for (freqs in listOf("10,bad,12", "", "10", "10,10", "0,12", "NaN,12", "12,Infinity")) {
            assertEquals("idle", SessionPlan.parse("sine", pair, null, 250, freqs).wave)
        }
        val phone = SessionPlan.parse("sine", pair, null, 0, "8.549,9.500")
        assertEquals(listOf(8.549, 9.5), phone.frequencies)
        assertEquals("sine", phone.wave)
    }

    @Test fun unrecognizedDetectorCannotTurnIntoAGrid() {
        assertEquals("idle", SessionPlan.parse("sine", null, "blob", 500).wave)
        assertEquals("idle", SessionPlan.parse("aim", pair, null, 0).wave)
        assertTrue(SessionPlan.parse("aim", null, "hw", 0).allowCamera)
    }
}
