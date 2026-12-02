package cn.goodgifts.local;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import java.util.List;
import java.util.Properties;

/** Offline oracle runner: configuration is supplied in a local ignored file. */
public final class ProtocolSignerOracle {
    private static void check(boolean value, String label) {
        if (!value) throw new AssertionError(label);
    }

    private static String decode(String value) {
        return new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8);
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("local-config.properties native-vectors.tsv");
        Properties config = new Properties();
        try (InputStream input = Files.newInputStream(Paths.get(args[0]))) { config.load(input); }
        PrivateKey key = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(
            Base64.getDecoder().decode(config.getProperty("key_pkcs8_b64"))));
        ProtocolSigner signer = new ProtocolSigner(key, decode(config.getProperty("channel_prefix_b64")),
            decode(config.getProperty("delimiter_b64")), ProtocolSigner.decodeSuffix(config.getProperty("suffix_b64")));
        int passed = 0;
        List<String> lines = Files.readAllLines(Paths.get(args[1]), StandardCharsets.UTF_8);
        for (String line : lines) {
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] values = line.split("\t", -1);
            if (values.length != 4 && values.length != 8) throw new IllegalArgumentException("Invalid native vector row");
            int version = Integer.parseInt(values[1]);
            check(signer.signMessage(decode(values[2]), version).equals(values[3]), "Native vector mismatch: " + values[0]);
            passed++;
            if (values.length == 8) {
                check(signer.sign(decode(values[4]), decode(values[5]), values[6], "10.32.0", version).equals(decode(values[7])),
                    "Native request header mismatch: " + values[0]);
                passed++;
            }
        }
        String v1Header = signer.sign("/app-bff-api/sms/send", "{\"cellPhone\":\"test-phone\",\"pin\":\"0000\"}",
            "0123456789ABCDEFGHIJKLMNOPQRSTUV", "10.32.0", 1);
        byte[] v1Digest = MessageDigest.getInstance("SHA-256").digest(v1Header.split(",sign=", 2)[1].getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder();
        for (byte value : v1Digest) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
        check(hex.toString().equals("c867ba5717ed470bc297e5cfb99c650a56f0816b54d7b22f72a7602a844928de"), "Independent legacy v1 oracle");
        passed++;
        check(java.util.Arrays.equals(ProtocolSigner.nativeMessageBytes("\u0000\ud83d\ude00"),
            new byte[]{(byte)0xc0,(byte)0x80,(byte)0xf0,(byte)0x9f,(byte)0x98,(byte)0x80}), "Native Unicode encoding");
        passed++;
        try {
            ProtocolSigner.nativeMessageBytes(new String(new char[]{'\ud800'}));
            throw new AssertionError("Unpaired surrogate accepted");
        } catch (IllegalArgumentException expected) { passed++; }
        long before = System.currentTimeMillis();
        String automatic = signer.sign("/app-bff-api/sms/send", "{}", null, "10.32.0", 0);
        long after = System.currentTimeMillis();
        check(automatic.matches("version=2,channel=[^,]+,nonce=[0-9]+,sign=.+"), "Automatic v2 header");
        long nonce = Long.parseLong(automatic.split(",nonce=", 2)[1].split(",sign=", 2)[0]);
        check(nonce >= before && nonce <= after, "Nonce is the current millisecond timestamp");
        passed++;
        ProtocolSigner legacy = new ProtocolSigner(key, decode(config.getProperty("channel_prefix_b64")),
            decode(config.getProperty("delimiter_b64")), null);
        check(legacy.sign("/x", "{}", null, "10.32.0", 0).startsWith("version=1,"), "Missing suffix preserves v1");
        passed++;
        try {
            legacy.sign("/x", "{}", "1796192530200", "10.32.0", 2);
            throw new AssertionError("Explicit v2 accepted missing suffix");
        } catch (IllegalArgumentException expected) { passed++; }
        try {
            ProtocolSigner.decodeSuffix("invalid!");
            throw new AssertionError("Invalid suffix accepted");
        } catch (IllegalArgumentException expected) { passed++; }
        try {
            ProtocolSigner.decodeSuffix("YQ==");
            throw new AssertionError("Incorrect suffix length accepted");
        } catch (IllegalArgumentException expected) { passed++; }
        try {
            signer.sign("/x", "{}", "01796192530200", "10.32.0", 2);
            throw new AssertionError("Noncanonical timestamp accepted");
        } catch (IllegalArgumentException expected) { passed++; }
        try {
            signer.sign("/x", "{}", "W" + new String(new char[31]).replace('\0', 'A'), "10.32.0", 1);
            throw new AssertionError("Non-source v1 nonce accepted");
        } catch (IllegalArgumentException expected) { passed++; }
        System.out.println("{\"ok\":true,\"passed\":" + passed + "}");
    }
}
