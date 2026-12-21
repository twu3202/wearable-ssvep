// SPDX-License-Identifier: Apache-2.0

package com.eegdrone.ssvepprobe

/** A display-space target. Coordinates refer to the current 480 x 640 device profile. */
internal data class Target(val x: Int, val y: Int, val width: Int, val height: Int)

/** Decide what to show before opening the camera or drawing the first frame. */
internal data class SessionPlan(
    val wave: String,
    val boxes: List<Target>,
    val allowCamera: Boolean,
    val flashMs: Long,
    val frequencies: List<Double> = List(12) { 8.0 + 0.7 * it },
) {
    fun targetStyle(requested: String?): String = when (requested?.trim()?.lowercase()) {
        "fill" -> "fill"
        "ring" -> "ring"
        else -> if (wave == "preview") "ring" else "fill"
    }

    companion object {
        private val preview = listOf(Target(112, 292, 56, 56), Target(312, 292, 56, 56))
        private val idle = SessionPlan("idle", emptyList(), false, 0)

        fun parse(waveParam: String?, boxSpec: String?, detector: String?, flashMs: Int,
                  freqSpec: String? = null): SessionPlan {
            val wave = waveParam?.trim()?.lowercase() ?: "preview"
            if (wave == "idle") return idle
            // Reject a whole malformed snapshot. Dropping a single box would shift the
            // frequency-to-object mapping for every box after it.
            val boxes = boxSpec?.split(';')?.map { spec ->
                val p = spec.split(',').map { it.trim().toIntOrNull() ?: return idle }
                if (p.size != 4) return idle
                val (x, y, w, h) = p
                if (x !in 0..479 || y !in 80..559 || w !in 1..(480 - x) || h !in 1..(560 - y))
                    return idle
                Target(x, y, w, h)
            }.orEmpty()
            if (boxes.size > 12) return idle
            if (wave == "preview") return SessionPlan(wave, boxes.ifEmpty { preview }, false, 0)
            if (wave == "ramp") return SessionPlan(wave, emptyList(), false, 0)
            if (wave !in listOf("square", "sine", "aim")) return idle
            val camera = boxes.isEmpty() && detector != null
            if (camera && detector?.trim()?.lowercase() !in listOf("hw", "yunet")) return idle
            if (wave == "aim" && !camera) return idle
            val plan = SessionPlan(wave, boxes, camera, flashMs.coerceAtLeast(0).toLong())
            if (freqSpec == null) return plan
            val freqs = freqSpec.split(',').map {
                val f = it.trim().toDoubleOrNull() ?: return idle
                if (!f.isFinite() || f <= 0.0) return idle
                f
            }
            if (freqs.size < boxes.size || freqs.distinct().size != freqs.size) return idle
            return plan.copy(frequencies = freqs)
        }
    }
}
