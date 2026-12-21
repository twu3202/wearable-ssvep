// SPDX-License-Identifier: Apache-2.0
package com.eegdrone.stage;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Display pixels in the native 480 x 640 profile. Keep text in y=[80,560). */
final class StageView extends View {
    private static final int STATIC_GREEN = 220;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Pad[] pads = new Pad[4];
    private final Scene drums, ensemble;
    private Scene scene;
    private boolean bench;
    private String status = "";

    private static final class Pad {
        final int x, y, size;
        final double hz, phase;
        int green = STATIC_GREEN;

        Pad(JSONObject item) throws JSONException {
            x = item.getInt("x");
            y = item.getInt("y");
            size = item.getInt("size");
            hz = item.getDouble("hz");
            phase = item.getDouble("phase");
        }
    }

    private static final class Scene {
        final String title;
        final String[] labels = new String[4];

        Scene(JSONObject item) throws JSONException {
            title = item.getString("name");
            JSONArray actions = item.getJSONArray("actions");
            for (int i = 0; i < labels.length; i++) {
                labels[i] = actions.getJSONObject(i).getString("label");
            }
        }
    }

    StageView(Context context) {
        super(context);
        paint.setTextAlign(Paint.Align.CENTER);
        try (InputStream in = context.getAssets().open("scenes.json")) {
            byte[] data = new byte[in.available()]; // Uncompressed length for AssetInputStream
            new java.io.DataInputStream(in).readFully(data);
            JSONObject spec = new JSONObject(new String(data, StandardCharsets.UTF_8));
            JSONArray layout = spec.getJSONArray("pads");
            String[] slots = {"up", "down", "left", "right"};
            if (spec.getInt("version") != 1 || layout.length() != pads.length) {
                throw new JSONException("Unsupported layout");
            }
            for (int i = 0; i < pads.length; i++) {
                JSONObject item = layout.getJSONObject(i);
                if (!slots[i].equals(item.getString("slot"))) throw new JSONException("Slot order");
                pads[i] = new Pad(item);
            }
            JSONObject scenes = spec.getJSONObject("scenes");
            drums = new Scene(scenes.getJSONObject("drums"));
            ensemble = new Scene(scenes.getJSONObject("ensemble"));
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("Invalid packaged scenes.json", e);
        }
    }

    void show(StageSession session) {
        show("ensemble".equals(session.scene) ? ensemble : drums, session.status(), session.bench());
    }

    void showEnsemble(String text) {
        show(ensemble, text, false);
    }

    private void show(Scene next, String text, boolean animate) {
        if (scene == next && status.equals(text) && bench == animate) return;
        bench = animate;
        scene = next;
        status = text;
        if (!bench) {
            for (Pad pad : pads) pad.green = STATIC_GREEN;
        }
        invalidate();
    }

    void sample(long elapsedNs) {
        for (Pad pad : pads) {
            pad.green = StageSession.green(pad.hz, pad.phase, elapsedNs);
        }
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        canvas.drawColor(Color.BLACK);
        float scale = Math.min(getWidth() / 480f, getHeight() / 640f);
        canvas.translate((getWidth() - 480 * scale) / 2, (getHeight() - 640 * scale) / 2);
        canvas.scale(scale, scale);
        paint.setColor(Color.rgb(0, 150, 0));
        paint.setTextSize(20);
        canvas.drawText(scene.title, 240, 124, paint);
        canvas.drawText(status, 240, 530, paint);
        paint.setTextSize(22);
        for (int i = 0; i < pads.length; i++) {
            Pad pad = pads[i];
            int x = pad.x, y = pad.y, end = x + pad.size, bottom = y + pad.size;
            paint.setColor(Color.rgb(0, pad.green, 0));
            canvas.drawRect(x, y, end, bottom, paint);
            paint.setColor(Color.rgb(0, 204, 0));
            float cx = (x + end) / 2f, cy = (y + bottom) / 2f;
            switch (i) {
                case 0: canvas.drawText(scene.labels[i], cx, y - 13, paint); break;
                case 1: canvas.drawText(scene.labels[i], cx, bottom + 29, paint); break;
                case 2: canvas.drawText(scene.labels[i], x / 2f, cy + 8, paint); break;
                case 3: canvas.drawText(scene.labels[i], (480 + end) / 2f, cy + 8, paint); break;
            }
        }
    }
}
