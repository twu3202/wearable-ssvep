// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import android.os.SystemClock;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/** Read-only loopback mirror. No remote scene geometry, rates, phases or commands. */
final class DisplayClient {
    private static final String ENDPOINT = "http://127.0.0.1:18765/v1/display?";
    private static final Pattern RUN = Pattern.compile(
            "idle|[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}");
    private final byte[] buffer = new byte[4096];

    static final class Snapshot {
        final String run, scene, feedback;
        final boolean running;

        Snapshot(JSONObject data) throws JSONException {
            if (!Integer.valueOf(1).equals(data.get("version"))
                    || !(data.get("revision") instanceof Integer || data.get("revision") instanceof Long)
                    || !(data.get("run") instanceof String)
                    || !(data.get("running") instanceof Boolean)
                    || !(data.get("feedback") instanceof String)) {
                throw new JSONException("Invalid display state");
            }
            run = data.getString("run");
            scene = data.getString("scene");
            running = data.getBoolean("running");
            feedback = data.getString("feedback");
            if (!RUN.matcher(run).matches() || (running && run.equals("idle"))
                    || (!scene.equals("drums") && !scene.equals("ensemble"))) {
                throw new JSONException("Invalid run or scene");
            }
        }
    }

    Snapshot fetch(String heartbeat) {
        long deadline = SystemClock.elapsedRealtime() + StageSession.STALE_MS;
        HttpURLConnection connection = null;
        try {
            URL url = new URL(ENDPOINT + heartbeat);
            connection = (HttpURLConnection) url.openConnection(Proxy.NO_PROXY);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(300);
            connection.setReadTimeout(300);
            if (connection.getResponseCode() != 200) return null;
            try (InputStream in = connection.getInputStream()) {
                int count = 0;
                while (count < buffer.length && SystemClock.elapsedRealtime() < deadline
                        && !Thread.currentThread().isInterrupted()) {
                    int n = in.read(buffer, count, buffer.length - count);
                    if (n == -1) {
                        String body = new String(buffer, 0, count, StandardCharsets.UTF_8);
                        return new Snapshot(new JSONObject(body));
                    }
                    count += n;
                }
            }
        } catch (IOException | JSONException ignored) {
            // A missing adb reverse, timeout, or malformed status all invalidate the link.
        } finally {
            if (connection != null) connection.disconnect();
        }
        return null;
    }
}
