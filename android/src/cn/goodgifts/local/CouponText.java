package cn.goodgifts.local;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

final class CouponText {
    static String format(List<JSONObject> rows) throws JSONException {
        StringBuilder text = new StringBuilder();
        for (JSONObject row : rows) {
            if (text.length() > 0) text.append("\n\n");
            text.append(row.getString("title")).append("\n账号：")
                .append(row.getString("account_phone")).append('\n')
                .append(row.getString("qr_payload"));
        }
        return text.toString();
    }

    static Uri save(ContentResolver resolver, String name, String text) throws IOException {
        ContentValues entry = new ContentValues();
        entry.put(MediaStore.Downloads.DISPLAY_NAME, name);
        entry.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/好礼随行");
        entry.put(MediaStore.Downloads.MIME_TYPE, "text/plain");
        entry.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, entry);
        if (file == null) throw new IOException("无法创建文本文件");
        try {
            try (OutputStream out = resolver.openOutputStream(file)) {
                if (out == null) throw new IOException("无法写入文本文件");
                out.write(("\uFEFF" + text).getBytes(StandardCharsets.UTF_8));
            }
            entry.clear();
            entry.put(MediaStore.Downloads.IS_PENDING, 0);
            if (resolver.update(file, entry, null, null) != 1) throw new IOException("无法完成文本保存");
            return file;
        } catch (IOException | RuntimeException error) {
            resolver.delete(file, null, null);
            throw error;
        }
    }
}
