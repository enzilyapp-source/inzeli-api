"""Security regression checks: an AI proposal cannot escape the source-only boundary."""
from pathlib import Path
import subprocess
import tempfile
root = Path(__file__).resolve().parents[1]
source = "src/main.ts" if (root / "src/main.ts").exists() else "lib/main.dart"
source_patch = f"diff --git a/{source} b/{source}\n--- a/{source}\n+++ b/{source}\n@@ -0,0 +1 @@\n+// repair fixture\n"
ci_patch = "--- a/.github/workflows/quality.yml\n+++ b/.github/workflows/quality.yml\n@@ -0,0 +1 @@\n+# escaped fixture\n"
cases = [
    ("empty proposal", "", True),
    ("existing source edit", source_patch, True),
    ("plain CI patch", ci_patch, False),
    ("source plus hidden plain CI patch", source_patch + ci_patch, False),
    ("source deletion", source_patch.replace("--- a/", "deleted file mode 100644\n--- a/"), False),
    ("quoted path", 'diff --git "a/lib/bad path.dart" "b/lib/bad path.dart"\n', False),
    ("oversized patch", source_patch + "x" * 60001, False),
]
with tempfile.TemporaryDirectory() as tmp:
    patch = Path(tmp) / "repair.patch"
    for name, content, expected in cases:
        patch.write_text(content)
        result = subprocess.run(["python3", "scripts/validate_repair_patch.py", str(patch)], cwd=root, capture_output=True)
        assert (result.returncode == 0) == expected, (name, result.stderr.decode())
        print("PASS:", name)
