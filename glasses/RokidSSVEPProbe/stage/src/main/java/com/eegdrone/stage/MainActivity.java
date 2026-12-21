// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Choreographer;
import android.view.KeyEvent;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public final class MainActivity extends Activity implements Choreographer.FrameCallback {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final DisplayClient client = new DisplayClient();
    private final Runnable poll = this::request;
    private Future<?> pending;
    private StageView board;
    private StageSession session;
    private boolean foreground, animating;
    private long firstFrame;
    private int generation;
    private final Runnable expire = () -> {
        session.disconnect();
        refresh();
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        board = new StageView(this);
        setContentView(board);
        configure(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        suspend();
        configure(intent);
        if (foreground && session.linked) request();
    }

    private void configure(Intent intent) {
        Uri uri = intent.getData();
        boolean deepLink = uri != null && "wearable-stage".equals(uri.getScheme())
                && "show".equals(uri.getHost());
        String scene = deepLink ? uri.getQueryParameter("scene") : intent.getStringExtra("scene");
        boolean linked = deepLink ? "1".equals(uri.getQueryParameter("link"))
                : intent.getIntExtra("link", 0) == 1;
        boolean allowBench = uri == null && intent.getIntExtra("bench", 0) == 1;
        session = new StageSession(scene, linked, allowBench);
        refresh();
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        if (session.linked) request();
    }

    @Override protected void onPause() {
        foreground = false;
        suspend();
        super.onPause();
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }

    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (!focus && session != null) {
            session.stop();
            refresh();
        }
    }

    private void suspend() {
        generation++;
        if (pending != null) pending.cancel(true);
        ui.removeCallbacksAndMessages(null);
        session.disconnect();
        refresh();
    }

    // One in-flight request. Ignore completions crossing pause, resume or a new intent.
    private void request() {
        final int epoch = generation;
        final long started = SystemClock.elapsedRealtime();
        session.tick(started);
        refresh();
        final String heartbeat = session.heartbeat(firstFrame != 0);
        pending = io.submit(() -> {
            DisplayClient.Snapshot result = client.fetch(heartbeat);
            ui.post(() -> {
                if (generation != epoch) return;
                ui.removeCallbacks(expire);
                long now = SystemClock.elapsedRealtime();
                if (result == null || now - started >= StageSession.STALE_MS) {
                    session.disconnect();
                } else {
                    session.update(result.run, result.scene, result.running, result.feedback, now);
                    ui.postDelayed(expire, StageSession.STALE_MS);
                }
                refresh();
                ui.postDelayed(poll, Math.max(0, 400 - (now - started)));
            });
        });
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        if (!foreground || !hasWindowFocus()) return super.dispatchKeyEvent(event);
        if (key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                session.switchScene();
                refresh();
            }
            return true;
        }
        if (key != KeyEvent.KEYCODE_ENTER && key != KeyEvent.KEYCODE_DPAD_CENTER) {
            return super.dispatchKeyEvent(event);
        }
        long now = SystemClock.elapsedRealtime();
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            session.press(key, event.getDownTime(), event.getRepeatCount() != 0, now);
        } else if (event.getAction() == KeyEvent.ACTION_UP) {
            session.release(key, event.getDownTime(), event.getEventTime(), event.isCanceled(), now);
        }
        refresh();
        return true;
    }

    private void refresh() {
        board.show(session);
        if (animating == session.bench()) return;
        animating = session.bench();
        if (animating) {
            firstFrame = 0;
            Choreographer.getInstance().postFrameCallback(this);
        } else {
            Choreographer.getInstance().removeFrameCallback(this);
        }
    }

    @Override public void doFrame(long frameTimeNanos) {
        // Check wall time even if the network worker stalls. Phase uses vsync timestamps.
        session.tick(SystemClock.elapsedRealtime());
        if (!session.bench()) {
            refresh();
            return;
        }
        if (firstFrame == 0) firstFrame = frameTimeNanos;
        board.sample(frameTimeNanos - firstFrame);
        Choreographer.getInstance().postFrameCallback(this);
    }
}
