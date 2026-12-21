// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import java.util.UUID;

/** Main-thread state. Only a matching local down/up pair can start a bench interval. */
final class StageSession {
    static final int LIMIT_MS = 15_000;
    static final int STALE_MS = 900;
    final boolean linked;
    final boolean allowBench;
    String scene;
    String feedback = "";
    String lastRun;
    private boolean running;
    private long freshnessDeadline;
    private long stopAt;
    private String trial;
    private int key;
    private long pressedAt;

    StageSession(String scene, boolean linked, boolean allowBench) {
        this.scene = "ensemble".equals(scene) ? "ensemble" : "drums";
        this.linked = linked;
        this.allowBench = allowBench;
    }

    void update(String nextRun, String nextScene, boolean active, String message, long now) {
        tick(now);
        if (!active || !nextRun.equals(lastRun) || !nextScene.equals(scene)) stop();
        lastRun = nextRun;
        scene = nextScene;
        running = active;
        feedback = message;
        freshnessDeadline = now + STALE_MS;
    }

    void disconnect() {
        stop();
        freshnessDeadline = 0; // Keep the run ID so a retry cannot join a new show implicitly.
        running = false;
        feedback = "";
    }

    void switchScene() {
        stop();
        if (!linked) scene = "drums".equals(scene) ? "ensemble" : "drums";
    }

    boolean bench() { return trial != null; }

    // Snapshot on the UI thread. A fresh ID distinguishes restarts between two polls.
    String heartbeat(boolean frameStarted) {
        if (lastRun == null) return "mode=preview";
        if (!frameStarted || !bench()) return "mode=preview&run=" + lastRun;
        return "mode=bench&run=" + lastRun + "&trial=" + trial;
    }

    void stop() {
        key = 0;
        trial = null;
        stopAt = 0;
    }

    void tick(long now) {
        if (linked && now >= freshnessDeadline) disconnect();
        if (bench() && now >= stopAt) stop();
    }

    void press(int code, long downTime, boolean repeat, long now) {
        boolean wasActive = bench();
        stop(); // A second press stops immediately, even if held.
        tick(now);
        if (!wasActive && !repeat && allowBench && (!linked || running)) {
            key = code;
            pressedAt = downTime;
        }
    }

    void release(int code, long downTime, long eventTime, boolean canceled, long now) {
        tick(now);
        if (key != 0 && code == key && !canceled && downTime == pressedAt
                && eventTime >= downTime && eventTime - downTime < 500) {
            trial = UUID.randomUUID().toString();
            stopAt = now + LIMIT_MS;
        }
        key = 0;
    }

    String status() {
        if (bench()) return "BENCH   /   Press to stop" + action();
        if (linked && freshnessDeadline == 0) return "Offline   /   Preview";
        if (linked && !running) return "Paused" + action();
        if (allowBench) return "Bench ready   /   Press to start" + action();
        return linked ? "Preview" + action() : "Preview";
    }

    private String action() {
        return feedback.isEmpty() ? "" : "   /   " + feedback;
    }

    static int green(double hz, double phase, long elapsedNs) {
        return 150 + (int) Math.round(105 * Math.sin(2 * Math.PI * hz * (elapsedNs * 1e-9) + phase));
    }
}
