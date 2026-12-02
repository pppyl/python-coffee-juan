"""Run the Android pure-Java signer against the recorded official-app vectors.

Uses a desktop JDK only. Does not connect to a phone or send HTTP requests.
"""
from pathlib import Path
import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile

from cryptography.hazmat.primitives import serialization


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from private_paths import client_config_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jdk", help="JDK root (defaults to GOODGIFTS_JDK or JAVA_HOME)")
    args = parser.parse_args()
    jdk = args.jdk or os.environ.get("GOODGIFTS_JDK") or os.environ.get("JAVA_HOME")
    suffix = ".exe" if os.name == "nt" else ""
    java = str(Path(jdk) / "bin" / ("java" + suffix)) if jdk else shutil.which("java")
    javac = str(Path(jdk) / "bin" / ("javac" + suffix)) if jdk else shutil.which("javac")
    if not java or not javac:
        parser.error("Set GOODGIFTS_JDK/JAVA_HOME or pass --jdk pointing to a JDK")
    config = json.loads(client_config_path().read_text(encoding="utf-8"))
    fixtures = json.loads((ROOT / "protocol/signature-v2-vectors.json").read_text(encoding="utf-8"))
    key = serialization.load_der_private_key(
        base64.b64decode(config["signing_private_key_b64"].replace("\\n", "")), password=None)
    pkcs8 = key.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8,
                              serialization.NoEncryption())

    def encoded(text):
        return base64.b64encode(text.encode("utf-8")).decode("ascii")

    with tempfile.TemporaryDirectory(prefix="goodgifts-v2-oracle-") as temp:
        workspace = Path(temp)
        properties = {
            "key_pkcs8_b64": base64.b64encode(pkcs8).decode("ascii"),
            "channel_prefix_b64": encoded(config["channel_prefix"]),
            "delimiter_b64": encoded(config["signature_delimiter"]),
            "suffix_b64": config.get("signature_v2_suffix_b64", ""),
        }
        config_file = workspace / "oracle.private.properties"
        config_file.write_text("\n".join(f"{key}={value}" for key, value in properties.items()), encoding="ascii")
        rows = []
        for vector in fixtures["vectors"]:
            rows.append("\t".join((vector["id"], "2", encoded(vector["canonical_message"]),
                vector["signature"], encoded(vector["path"]), encoded(vector["body"]), vector["nonce"],
                encoded(vector["header"]))))
        vector_file = workspace / "vectors.tsv"
        vector_file.write_text("\n".join(rows) + "\n", encoding="utf-8")
        classes = workspace / "classes"
        classes.mkdir()
        source = ROOT / "android/src/cn/goodgifts/local/ProtocolSigner.java"
        oracle = ROOT / "android/testhost/cn/goodgifts/local/ProtocolSignerOracle.java"
        subprocess.run([javac, "-encoding", "UTF-8", "-source", "8", "-target", "8", "-Xlint:-options",
                        "-d", str(classes), str(source), str(oracle)], check=True)
        subprocess.run([java, "-cp", str(classes), "cn.goodgifts.local.ProtocolSignerOracle",
                        str(config_file), str(vector_file)], check=True)


if __name__ == "__main__":
    main()
