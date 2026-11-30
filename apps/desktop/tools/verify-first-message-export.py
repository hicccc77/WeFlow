"""Measure the owner's SQLCipher test or check its synthetic conversation's product JSON export."""

import argparse
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time


MAX_DOCUMENT_BYTES = 1_048_576
FIXTURE_MESSAGES = {
    "seconds": 1700000000000,
    "milliseconds": 1700000000000,
    "microseconds": 1700000000000,
    "next-ms": 1700000000001,
}
FIXTURE_ROLES = {
    "native_fixture": "alpha_wcdb_direct_adapter_test.exe",
    "reader": "alpha_export_sqlcipher_fixture.dll",
    "writer": "alpha_sqlcipher_test_provider.dll",
}
SUMMARY_PREFIX = b"EXPORT_BATCH_60K:"
SUMMARY_FIELDS = {b"chat_pages_ms", b"export_pages_ms", b"ratio", b"exact_rows"}
READ_CONTROL_PROOF = b"EXPORT_FIXTURE_READ_CONTROL: cancellation, budget and cleared callback passed"
POSITIVE_DECIMAL = re.compile(rb"[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")


class VerificationError(Exception):
    pass


def require(condition, code):
    if not condition:
        raise VerificationError(code)


def verify_result(path):
    require(path.is_file() and not path.is_symlink(), "EXPORT_DOCUMENT_MISSING")
    with path.open("rb") as stream:
        data = stream.read(MAX_DOCUMENT_BYTES + 1)
    verify_result_bytes(data)


def verify_result_bytes(data):
    require(0 < len(data) <= MAX_DOCUMENT_BYTES, "EXPORT_DOCUMENT_SIZE_INVALID")
    document = json.loads(data)
    require(isinstance(document, dict) and type(document.get("version")) is int and document["version"] == 1,
            "EXPORT_SCHEMA_INVALID")
    conversation = document.get("conversation")
    require(isinstance(conversation, dict) and conversation.get("id") == "alice", "FIXTURE_CONVERSATION_MISMATCH")
    messages = document.get("messages")
    require(isinstance(messages, list) and len(messages) == len(FIXTURE_MESSAGES), "FIXTURE_MESSAGE_COUNT_MISMATCH")
    require(all(isinstance(row, dict) and row.get("conversation_id") == "alice"
                and isinstance(row.get("text"), str) and type(row.get("sent_at_unix_ms")) is int for row in messages),
            "EXPORT_ROW_INVALID")
    actual = {row["text"]: row["sent_at_unix_ms"] for row in messages}
    require(actual == FIXTURE_MESSAGES, "FIXTURE_CONTENT_MISMATCH")


def export_pages_ms(output):
    summaries = [line for line in output.splitlines() if line.startswith(SUMMARY_PREFIX)]
    require(len(summaries) == 1, "NATIVE_FIXTURE_SUMMARY_INVALID")
    fields = summaries[0].removeprefix(SUMMARY_PREFIX).split()
    pairs = dict(field.split(b"=", 1) for field in fields if field.count(b"=") == 1)
    require(len(fields) == len(SUMMARY_FIELDS) and pairs.keys() == SUMMARY_FIELDS and pairs[b"exact_rows"] == b"60000",
            "NATIVE_FIXTURE_SUMMARY_INVALID")
    for name in SUMMARY_FIELDS - {b"exact_rows"}:
        value = pairs[name]
        require(POSITIVE_DECIMAL.fullmatch(value), "NATIVE_FIXTURE_TIMING_INVALID")
        number = float(value)
        require(math.isfinite(number) and number > 0, "NATIVE_FIXTURE_TIMING_INVALID")
    return float(pairs[b"export_pages_ms"])


def measure_native_fixture(args):
    modules = {}
    for role, name in FIXTURE_ROLES.items():
        path = getattr(args, role)
        require(path is not None and path.is_file() and not path.is_symlink() and path.name == name,
                "NATIVE_FIXTURE_ROLE_INVALID")
        modules[role] = path.resolve(strict=True)
    require(len({path.parent for path in modules.values()}) == 1, "NATIVE_FIXTURE_BUILD_MISMATCH")

    with tempfile.TemporaryDirectory(prefix="weflow-export-fixture-") as name:
        root = Path(name)
        environment = {k: v for k, v in os.environ.items() if not k.upper().startswith(("ALPHA_", "LITE_", "WEFLOW_"))}
        for variable, name in (("TEMP", "temp"), ("APPDATA", "appdata"), ("LOCALAPPDATA", "localappdata")):
            path = root / name
            path.mkdir()
            environment[variable] = str(path)
        environment["TMP"] = environment["TMPDIR"] = environment["TEMP"]

        with tempfile.TemporaryFile(dir=root) as stdout:
            command = [str(modules["native_fixture"]), "--page-order-only", str(modules["reader"]), str(modules["writer"])]
            started = time.monotonic_ns()
            try:
                process = subprocess.run(command, cwd=root, env=environment, stdout=stdout, stderr=subprocess.DEVNULL,
                                         timeout=args.timeout, creationflags=subprocess.CREATE_NO_WINDOW, check=False)
            except subprocess.TimeoutExpired:
                return {"passed": False, "code": "FIXTURE_TIMEOUT", "elapsed_ms": milliseconds_since(started)}
            elapsed = milliseconds_since(started)
            stdout.seek(0)
            if process.returncode:
                return {"passed": False, "code": "NATIVE_FIXTURE_FAILED", "elapsed_ms": elapsed}
            try:
                evidence = stdout.read(MAX_DOCUMENT_BYTES + 1)
                require(len(evidence) <= MAX_DOCUMENT_BYTES, "NATIVE_FIXTURE_OUTPUT_TOO_LARGE")
                pages_ms = export_pages_ms(evidence)
                require(evidence.splitlines().count(READ_CONTROL_PROOF) == 1, "NATIVE_FIXTURE_READ_CONTROL_UNVERIFIED")
            except VerificationError as error:
                return {"passed": False, "code": str(error), "elapsed_ms": elapsed}
            return {"passed": True, "rows": 60000, "elapsed_ms": elapsed, "export_pages_ms": pages_ms, "read_control": True}


def milliseconds_since(started):
    return round((time.monotonic_ns() - started) / 1_000_000, 3)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--verify-json", type=Path, help="Synthetic JSON export produced by an isolated, authorized product run")
    mode.add_argument("--native-fixture", type=Path, help="Owner's test-only direct WCDB adapter executable")
    parser.add_argument("--writer", type=Path, help="Owner's test-only SQLCipher fixture provider")
    parser.add_argument("--reader", type=Path, help="Owner's test-only read-only SQLCipher fixture module")
    parser.add_argument("--timeout", type=float, default=120)
    args = parser.parse_args()
    scope = "native-fixture-message-read" if args.native_fixture else "synthetic-json-content"
    try:
        if args.native_fixture:
            require(sys.platform == "win32", "FIXTURE_PLATFORM_UNSUPPORTED")
            require(0 < args.timeout <= 3600, "TIMEOUT_INVALID")
            result = measure_native_fixture(args)
        else:
            require(not args.reader and not args.writer, "FIXTURE_ARGUMENTS_INVALID")
            verify_result(args.verify_json)
            result = {"passed": True}
    except VerificationError as error:
        result = {"passed": False, "code": str(error)}
    except (OSError, ValueError, RecursionError):
        result = {"passed": False, "code": "FIXTURE_VERIFICATION_FAILED"}
    print(json.dumps({"scope": scope, **result}, ensure_ascii=True))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
