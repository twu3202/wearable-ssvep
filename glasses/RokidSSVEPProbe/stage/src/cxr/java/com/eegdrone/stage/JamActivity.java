// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

/** A static ensemble display. Only a local, explicit run link can select the session. */
public final class JamActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::refresh;
    private StageView board;
    private SharedPreferences checkpoints;
    private JamSession session;
    private JamBridge bridge;
    private boolean resumed;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        board = new StageView(this);
        setContentView(board);
        checkpoints = getSharedPreferences("jam-sequences", MODE_PRIVATE);
        configure(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        unbind();
        configure(intent);
    }

    private void configure(Intent intent) {
        String run = JamSession.runFromLink(intent.getDataString());
        session = run == null ? null : new JamSession(run, checkpoints.getInt(run, 0));
        refresh();
        bindIfFocused();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        bindIfFocused();
    }

    @Override protected void onPause() {
        resumed = false;
        unbind();
        super.onPause();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) bindIfFocused();
        else unbind();
    }

    private void bindIfFocused() {
        if (!resumed || !hasWindowFocus() || session == null || bridge != null) return;
        try {
            bridge = JamBridge.get(this);
            bridge.attach(this);
        } catch (RuntimeException | LinkageError e) {
            board.showEnsemble("CXR unavailable");
        }
    }

    private void unbind() {
        if (bridge != null) bridge.detach(this);
        bridge = null;
        resetDisplay();
    }

    void resetDisplay() {
        if (session != null) session.clear();
        refresh();
    }

    boolean applyFrame(JamSession.Frame frame, long receivedAt) {
        if (bridge == null || !resumed || !hasWindowFocus()
                || !session.accept(frame, receivedAt, SystemClock.elapsedRealtime())) return false;
        checkpoints.edit().putInt(session.run, session.checkpoint()).apply();
        refresh();
        return true;
    }

    private void refresh() {
        ui.removeCallbacks(expire);
        long now = SystemClock.elapsedRealtime();
        board.showEnsemble(session == null ? "Open a valid jam link" : session.status(now));
        if (session != null && session.remaining(now) > 0) {
            ui.postDelayed(expire, session.remaining(now));
        }
    }
}
