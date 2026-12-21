// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import com.rokid.cxr.CXRServiceBridge;
import com.rokid.cxr.Caps;

/**
 * CXR-S 1.13 exposes no unsubscribe. Subscribe once with application context and
 * route only to the focused Activity. Never retain a paused Activity in posted work.
 */
final class JamBridge implements CXRServiceBridge.StatusListener, CXRServiceBridge.MsgCallback {
    private static JamBridge instance;
    private final CXRServiceBridge service;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private JamActivity target;
    private boolean connected;
    private int generation;
    private boolean subscribed;

    // Called on the main thread. Retry a failed subscription without creating another bridge.
    static JamBridge get(Context context) {
        if (instance == null) instance = new JamBridge(context.getApplicationContext());
        if (!instance.subscribed) {
            instance.service.setStatusListener(instance);
            int result = instance.service.subscribe(JamSession.CHANNEL, instance);
            if (result < 0) throw new IllegalStateException("CXR subscription failed: " + result);
            instance.subscribed = true;
        }
        return instance;
    }

    private JamBridge(Context application) {
        service = new CXRServiceBridge(application);
    }

    synchronized void attach(JamActivity activity) {
        generation++;
        target = activity;
    }

    synchronized void detach(JamActivity activity) {
        if (target == activity) {
            generation++;
            target = null;
        }
    }

    @Override public synchronized void onConnected(String mac, String name, int type) {
        connected = true;
    }

    @Override public synchronized void onDisconnected() {
        connected = false;
        int epoch = ++generation;
        ui.post(() -> {
            JamActivity activity = resolve(epoch);
            if (activity != null) activity.resetDisplay();
        });
    }

    @Override public void onConnecting(String mac, String name, int type) { onDisconnected(); }
    @Override public void onARTCStatus(float level, boolean active) {}
    @Override public void onRokidAccountChanged(String account) {}
    @Override public void onAudioNoise(float level) {}

    private synchronized JamActivity resolve(int epoch) {
        return generation == epoch ? target : null;
    }

    @Override public void onReceive(String channel, Caps caps, byte[] ignored) {
        final long receivedAt = SystemClock.elapsedRealtime();
        final int epoch;
        synchronized (this) {
            if (!connected || target == null) return;
            epoch = generation;
        }
        if (!JamSession.CHANNEL.equals(channel) || caps == null) return;
        try {
            // Decode before returning to the SDK. Do not retain the native buffer.
            if (caps.size() < 1) return;
            Caps.Value value = caps.at(0);
            if (value == null || value.type() != Caps.Value.TYPE_BINARY) return;
            Caps.Binary bytes = value.getBinary();
            if (bytes == null) return;
            JamSession.Frame frame = JamSession.decode(channel, bytes.data, bytes.offset, bytes.length);
            if (frame != null) ui.post(() -> deliver(epoch, frame, receivedAt));
        } catch (RuntimeException e) {
            Log.w("JamBridge", "Invalid CXR payload");
        }
    }

    private void deliver(int epoch, JamSession.Frame frame, long receivedAt) {
        JamActivity activity = resolve(epoch);
        if (activity == null || !activity.applyFrame(frame, receivedAt) || resolve(epoch) == null) return;
        // Acknowledges local HUD state, not a completed scanout or delivery to the phone.
        try {
            Caps reply = new Caps();
            reply.write("jam");
            reply.write(frame.receipt());
            if (service.sendMessage("rk_custom_key", reply) < 0) {
                Log.w("JamBridge", "CXR receipt rejected");
            }
        } catch (RuntimeException | LinkageError e) {
            Log.w("JamBridge", "CXR receipt unavailable");
        }
    }
}
