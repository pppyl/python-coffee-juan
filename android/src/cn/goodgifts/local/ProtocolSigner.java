package cn.goodgifts.local;

import java.net.URI;
import java.net.URLDecoder;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.util.Base64;
import java.util.Map;
import java.util.TreeMap;

/** Request signatures verified against the official 10.32.0 implementation. */
final class ProtocolSigner {
    private static final String ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._~";
    private final PrivateKey signingKey;
    private final String channelPrefix;
    private final String delimiter;
    private final byte[] suffix;
    private final SecureRandom random = new SecureRandom();

    ProtocolSigner(PrivateKey signingKey, String channelPrefix, String delimiter, byte[] suffix) {
        if (signingKey == null || channelPrefix == null || channelPrefix.isEmpty() || delimiter == null || delimiter.isEmpty()) {
            throw new IllegalArgumentException("客户端签名配置不完整");
        }
        this.signingKey = signingKey;
        this.channelPrefix = channelPrefix;
        this.delimiter = delimiter;
        if (suffix != null && suffix.length != 0 && suffix.length != 48) {
            throw new IllegalArgumentException("当前版本的客户端 v2 签名配置必须为 48 字节");
        }
        this.suffix = suffix == null || suffix.length == 0 ? null : suffix.clone();
    }

    static byte[] decodeSuffix(String encoded) {
        if (encoded == null || encoded.isEmpty()) return null;
        byte[] decoded;
        try {
            if (encoded.length() % 4 != 0 || !encoded.matches("[A-Za-z0-9+/]*={0,2}")) {
                throw new IllegalArgumentException("Invalid Base64 format");
            }
            decoded = Base64.getDecoder().decode(encoded);
        } catch (IllegalArgumentException error) {
            throw new IllegalArgumentException("客户端 v2 签名配置不是有效的 Base64", error);
        }
        if (decoded.length != 48) throw new IllegalArgumentException("当前版本的客户端 v2 签名配置必须为 48 字节");
        return decoded;
    }

    int preferredVersion() { return suffix == null ? 1 : 2; }

    private int resolveVersion(int requested) {
        int version = requested == 0 ? preferredVersion() : requested;
        if (version != 1 && version != 2) throw new IllegalArgumentException("不支持的签名版本");
        if (version == 2 && suffix == null) throw new IllegalArgumentException("缺少客户端 v2 签名配置");
        return version;
    }

    private String nonce(int version) {
        if (version == 2) return Long.toString(System.currentTimeMillis());
        StringBuilder value = new StringBuilder();
        for (int i = 0; i < 32; i++) value.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        return value.toString();
    }

    private static void validateNonce(String nonce, int version) {
        if (version == 1) {
            if (nonce.length() != 32) throw new IllegalArgumentException("v1 签名 nonce 长度必须为 32");
            for (int i = 0; i < nonce.length(); i++) {
                if (ALPHABET.indexOf(nonce.charAt(i)) < 0) throw new IllegalArgumentException("v1 签名 nonce 字符无效");
            }
            return;
        }
        if (nonce.isEmpty() || nonce.length() > 19) throw new IllegalArgumentException("v2 签名 nonce 必须为毫秒时间戳");
        for (int i = 0; i < nonce.length(); i++) {
            if (nonce.charAt(i) < '0' || nonce.charAt(i) > '9') throw new IllegalArgumentException("v2 签名 nonce 必须为毫秒时间戳");
        }
        try {
            long value = Long.parseLong(nonce);
            if (value < 0 || !Long.toString(value).equals(nonce)) throw new NumberFormatException();
        } catch (NumberFormatException error) {
            throw new IllegalArgumentException("v2 签名 nonce 超出时间戳范围", error);
        }
    }

    private static String canonicalQuery(URI uri) throws Exception {
        String query = uri.getRawQuery();
        if (query == null || query.isEmpty()) return "";
        TreeMap<String, String> values = new TreeMap<>();
        for (String item : query.split("&", -1)) {
            int equals = item.indexOf('=');
            String name = equals < 0 ? item : item.substring(0, equals);
            String value = equals < 0 ? null : URLDecoder.decode(item.substring(equals + 1), "UTF-8");
            values.put(URLDecoder.decode(name, "UTF-8"), value);
        }
        StringBuilder result = new StringBuilder();
        for (Map.Entry<String, String> entry : values.entrySet()) {
            if (result.length() > 0) result.append('&');
            result.append(entry.getKey()).append('=').append(entry.getValue() == null ? "null" : entry.getValue());
        }
        return result.toString();
    }

    static byte[] nativeMessageBytes(String message) {
        for (int i = 0; i < message.length(); i++) {
            char current = message.charAt(i);
            if (Character.isHighSurrogate(current)) {
                if (i + 1 >= message.length() || !Character.isLowSurrogate(message.charAt(i + 1))) {
                    throw new IllegalArgumentException("签名文本含未配对的 Unicode 代理字符");
                }
                i++;
            } else if (Character.isLowSurrogate(current)) {
                throw new IllegalArgumentException("签名文本含未配对的 Unicode 代理字符");
            }
        }
        byte[] encoded = message.getBytes(StandardCharsets.UTF_8);
        // The shipped runtime emits ordinary UTF-8 for supplementary code points,
        // while U+0000 uses the JNI C0 80 representation. Both were probed using
        // Java-created UTF-16 strings, avoiding Frida's JS string conversion.
        ByteArrayOutputStream result = new ByteArrayOutputStream(encoded.length);
        for (byte value : encoded) {
            if (value == 0) { result.write(0xc0); result.write(0x80); }
            else result.write(value);
        }
        return result.toByteArray();
    }

    String signMessage(String message, int requestedVersion) throws Exception {
        int version = resolveVersion(requestedVersion);
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(signingKey);
        signature.update(version == 2 ? nativeMessageBytes(message) : message.getBytes(StandardCharsets.UTF_8));
        if (version == 2) signature.update(suffix);
        return Base64.getEncoder().encodeToString(signature.sign());
    }

    String sign(String path, String body, String suppliedNonce, String appVersion, int requestedVersion) throws Exception {
        int version = resolveVersion(requestedVersion);
        String nonce = suppliedNonce == null ? nonce(version) : suppliedNonce;
        validateNonce(nonce, version);
        StringBuilder versionChannel = new StringBuilder();
        for (String part : appVersion.split("\\.")) versionChannel.append(part.length() == 1 ? "0" + part : part);
        String channel = channelPrefix + versionChannel;
        URI uri = URI.create(path);
        String requestPath = uri.getRawPath();
        if (requestPath == null || requestPath.isEmpty()) requestPath = "/";
        String message = version + delimiter + channel + delimiter + nonce + delimiter + requestPath
            + delimiter + canonicalQuery(uri) + delimiter + body;
        return "version=" + version + ",channel=" + channel + ",nonce=" + nonce + ",sign="
            + signMessage(message, version);
    }
}
