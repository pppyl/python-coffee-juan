package cn.goodgifts.local;

import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import org.json.JSONObject;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class CouponImages {
    private static final Pattern AMOUNT = Pattern.compile("(?<![\\d.])(8|10|15|20|30)(?:\\.0+)?\\s*元(?![\\d])");

    static boolean matches(JSONObject row, String category) throws Exception {
        if ("all".equals(category)) return true;
        if (!category.matches("8|10|15|20|30")) throw new ApiException("不支持的面额分类", "invalid_category");
        Matcher matcher = AMOUNT.matcher(row.optString("title", ""));
        while (matcher.find()) if (matcher.group(1).equals(category)) return true;
        return false;
    }

    static Bitmap qr(String payload, int desired) { return CouponPng.qr(payload, desired); }
    static Bitmap named(JSONObject row) throws Exception { return CouponPng.named(row); }
    static String dataUrl(String payload) { return CouponPng.dataUrl(payload); }
    static Uri save(Context context, JSONObject row) throws Exception { return CouponPng.save(context, row); }
}
