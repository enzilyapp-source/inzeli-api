"""Reject changes outside the production source allowlist before applying an AI patch."""
import re
import subprocess
import sys
from pathlib import Path
patch = Path(sys.argv[1])
assert patch.stat().st_size <= 60000, "Proposal too large; requires manual investigation"
data = patch.read_text()
assert len(data.splitlines()) <= 600, "Proposal exceeds review limit"
assert not any(x in data for x in ["GIT binary patch", "deleted file mode", "new file mode", "rename from", "old mode", "new mode"]), "Only edits to existing text source allowed"
files = re.findall(r"^diff --git a/([^ ]+) b/([^\n]+)$", data, re.M)
assert len(files) == sum(line.startswith("diff --git ") for line in data.splitlines()), "Unrecognized diff header"
assert len(files) <= 8, "Too many changed files"
assert not data or files, "Invalid patch format"
# Ask Git itself which files the entire patch would touch, including plain unified sections.
if data:
    stats = subprocess.check_output(["git", "apply", "--numstat", "-z", str(patch.resolve())])
    parsed = [entry.split(b"\t", 2) for entry in stats.split(b"\0") if entry]
    assert all(len(entry) == 3 and entry[0].isdigit() and entry[1].isdigit() for entry in parsed), "Invalid or binary patch"
    assert [entry[2].decode() for entry in parsed] == [after for _, after in files], "Git parsed unexpected paths"
for before, after in files:
    assert before == after, "Renames forbidden"
    path = Path(after)
    assert path.parts[0] == "src" and ".." not in path.parts, "Path outside source allowlist"
    assert path.suffix == ".ts" and path.is_file() and not path.is_symlink(), "Only existing source files allowed"
    mode = subprocess.check_output(["git", "ls-files", "-s", "--", after], text=True)
    assert mode.startswith("100644 "), "Only tracked ordinary source files allowed"
print("PASS: bounded source-only patch; no database, CI, signing, tests or release files")
