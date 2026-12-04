"""Compare every path in the selected multi-module snapshots to a pinned fork tree."""
import argparse
import json
import subprocess
from collections import Counter
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("--repo", required=True, type=Path)
p.add_argument("--head", default="HEAD")
args = p.parse_args()
directory = Path(__file__).resolve().parent

def git(*args_):
    return subprocess.check_output(["git", "-C", str(args.repo), *args_])

head = git("rev-parse", "--verify", args.head + "^{commit}").decode().strip()
tree = {}
for entry in git("ls-tree", "-rz", head).split(b"\0"):
    if entry:
        meta, path = entry.split(b"\t", 1)
        mode, _, oid = meta.split()
        tree[path] = (mode, oid)

ledger = json.loads((directory / "checkpoint.json").read_text(encoding="utf8"))["ledger_file"]
rows = [json.loads(line) for line in (directory / ledger).read_text(encoding="utf8").splitlines()]
summaries, detail = [], []
for row in rows:
    if row["group"] != "Snapshot đa module" or row["delivery"] != "open":
        continue
    sha = row["sha"]
    fields = git("diff", "--raw", "--no-renames", "--abbrev=40", "-z", sha+"^", sha).split(b"\0")
    counts, modules = Counter(), Counter()
    paths = {}
    for header, path in zip(fields[::2], fields[1::2]):
        a, b, old, new, _ = header[1:].split()
        prev = None if a == b"000000" else (a, old)
        post = None if b == b"000000" else (b, new)
        current = tree.get(path)
        state = "post" if current == post else "pre" if current == prev else "different"
        name = path.decode("utf8")
        paths[name] = state
        counts[state] += 1
        parts = name.split("/")
        module = "/".join(parts[:2]) if parts[0] in {"apps", "packages", "web"} else parts[0] if len(parts) > 1 else "(root)"
        modules[module] += 1
    summaries.append((sha, counts, modules))
    detail.append(dict(sha=sha, fork_head=head, paths=paths))

lines = [
    "# Các snapshot gộp nhiều module", "",
    f"So với cây mã UniWork Office tại `{head[:9]}`. Mỗi dòng là một commit GenOffice có thay đổi ở nhiều phần của sản phẩm.", "",
    "**Khớp sau**: tệp giống hệt sau commit, kể cả quyền tệp hoặc việc xóa tệp. **Khớp trước**: tệp vẫn giống hệt trước commit. **Khác cả hai**: cần xem thay đổi riêng của UniWork hoặc commit đến sau. Số tệp không xác nhận một tính năng đã chạy được.", "",
    "| Snapshot | Tệp thay đổi | Khớp sau | Khớp trước | Khác cả hai | Năm thư mục có nhiều thay đổi nhất |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
]
for sha, counts, modules in summaries:
    top = ", ".join(f"`{m}` ({n})" for m, n in modules.most_common(5))
    lines.append(f"| [{sha[:9]}](https://github.com/genspark-ai/genoffice/commit/{sha}) | {sum(counts.values())} | {counts['post']} | {counts['pre']} | {counts['different']} | {top} |")
lines += ["", "[Tra theo từng đường dẫn](snapshot-paths.jsonl) · [Trạng thái xử lý từng commit](integration-status.md). Các snapshot có thể sửa cùng một tệp nhiều lần.", ""]
(directory / "snapshots.md").write_bytes("\n".join(lines).encode())
(directory / "snapshot-paths.jsonl").write_bytes("".join(json.dumps(r, ensure_ascii=False, separators=(",", ":"))+"\n" for r in detail).encode())
print(f"{len(detail)} snapshots; {sum(len(r['paths']) for r in detail)} path touches")
