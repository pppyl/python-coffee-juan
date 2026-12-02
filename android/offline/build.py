"""Build the in-place offline APK with Android SDK 35, JDK 21 and the original signing key."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile

HERE = Path(__file__).resolve().parent
ANDROID = HERE.parent
ROOT = ANDROID.parent
sys.path.insert(0, str(ROOT))
from private_paths import private_dir


def build():
    sdk = Path(os.environ["GOODGIFTS_SDK"]).resolve()
    jdk = Path(os.environ.get("GOODGIFTS_JDK") or os.environ["JAVA_HOME"]).resolve() / "bin"
    signing = Path(os.environ.get("GOODGIFTS_SIGNING_DIR", private_dir() / "android-signing")).resolve()
    if not all((signing / name).is_file() for name in ("release.jks", "password")):
        raise SystemExit("覆盖升级需要原发布签名")
    tools = sdk / "build-tools/35.0.0"
    platform = sdk / "platforms/android-35/android.jar"
    exe = ".exe" if os.name == "nt" else ""
    version = ET.parse(HERE / "AndroidManifest.xml").getroot().get("{http://schemas.android.com/apk/res/android}versionName")
    output = ROOT / "dist" / f"StarbucksTool-{version}.apk"
    output.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="goodgifts-offline-") as tmp:
        work = Path(tmp)

        def run(tool, *args):
            subprocess.run([str(arg) for arg in (tool, *args)], cwd=work, check=True)

        shutil.copyfile(platform, work / "android.jar")
        shutil.copyfile(HERE / "AndroidManifest.xml", work / "AndroidManifest.xml")
        shutil.copytree(ANDROID / "res", work / "res")
        shutil.copytree(HERE / "assets", work / "assets")
        source = work / "src"
        shutil.copytree(HERE / "src", source)
        for name in ("CouponPng.java", "CouponText.java"):
            shutil.copyfile(ANDROID / "src/cn/goodgifts/local" / name, source / name)
        shutil.copytree(ANDROID / "vendor/io/nayuki/qrcodegen", source / "qrcodegen")
        license_text = (source / "qrcodegen/QrCode.java").read_text(encoding="utf-8").split("package io.nayuki")[0]
        (work / "assets/third-party.txt").write_text(license_text, encoding="utf-8")
        run(tools / ("aapt2" + exe), "compile", "--dir", "res", "-o", "res.zip")
        run(tools / ("aapt2" + exe), "link", "-I", "android.jar", "--manifest", "AndroidManifest.xml",
            "-A", "assets", "-o", "base.apk", "res.zip")
        (work / "classes").mkdir()
        (work / "dex").mkdir()
        sources = sorted(path.relative_to(work) for path in source.rglob("*.java"))
        run(jdk / ("javac" + exe), "-encoding", "UTF-8", "-source", "8", "-target", "8", "-Xlint:-options",
            "-classpath", "android.jar", "-d", "classes", *sources)
        with zipfile.ZipFile(work / "classes.jar", "w") as jar:
            for path in sorted((work / "classes").rglob("*.class")):
                jar.write(path, path.relative_to(work / "classes").as_posix())
        run(jdk / ("java" + exe), "-cp", tools / "lib/d8.jar", "com.android.tools.r8.D8",
            "--lib", "android.jar", "--min-api", "29", "--output", "dex", "classes.jar")
        with zipfile.ZipFile(work / "base.apk", "a") as apk:
            apk.write(work / "dex/classes.dex", "classes.dex")
        run(tools / ("zipalign" + exe), "-f", "4", "base.apk", "aligned.apk")
        signer = [jdk / ("java" + exe), "-jar", tools / "lib/apksigner.jar"]
        run(*signer, "sign", "--ks", signing / "release.jks", "--ks-key-alias", "goodgifts",
            "--ks-pass", "file:" + str(signing / "password"), "--v4-signing-enabled", "false",
            "--out", "signed.apk", "aligned.apk")
        run(*signer, "verify", "--verbose", "signed.apk")
        shutil.copyfile(work / "signed.apk", output)
    return output


if __name__ == "__main__":
    print(build())
