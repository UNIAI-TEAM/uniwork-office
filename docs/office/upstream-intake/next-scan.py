"""Print work to consider; never fetch, edit the ledger, or advance a SHA."""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import sys
from functools import lru_cache


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--repo", required=True, help="Local repository with GenOffice objects")
    ap.add_argument("--ref", default="origin/main", help="Freshly fetched GenOffice reference")
    ap.add_argument("--summary", action="store_true", help="Print counts instead of listing SHAs")
    ap.add_argument("--integration-ref", help="Office branch in the same repo; separate its confirmed ports from carry")
    args = ap.parse_args()
    here = pathlib.Path(__file__).resolve().parent
    state = json.loads((here / "checkpoint.json").read_text(encoding="utf8"))
    raw = (here / state["ledger_file"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != state["ledger_sha256_at_scan"]:
        raise ValueError("Ledger checksum mismatch. Keep the reviewed snapshot immutable.")
    rows = [json.loads(line) for line in raw.decode("utf8").splitlines() if line.strip()]
    seen = {r["sha"] for r in rows}
    if len(seen) != len(rows) or len(rows) != state["reviewed_count"]:
        raise ValueError("Duplicate or missing SHA in the ledger.")
    pending = {r["sha"]: r["decision"] for r in rows if r["delivery"] == "open"}
    def git(*cmd, check=True):
        return subprocess.run(["git", "-C", args.repo, *cmd], capture_output=True, text=True, check=check)
    old = state["last_scanned_sha"]
    followups = {}
    receipt = here / "reviewed-after-batch.json"
    if receipt.exists():
        delta = json.loads(receipt.read_text(encoding="utf8"))
        end = delta["through"]
        listed = [r["sha"] for r in delta["commits"]]
        if (delta["from_exclusive"] != old or not re.fullmatch("[0-9a-f]{40}", end)
                or git("merge-base", "--is-ancestor", old, end, check=False).returncode
                or len(listed) != len(set(listed)) or seen.intersection(listed)
                or set(listed) != set(git("rev-list", old + ".." + end).stdout.split())):
            raise ValueError("Follow-up receipt does not exactly cover the Git range.")
        followups = {r["sha"]: r["decision"] for r in delta["commits"]}
        if not all(isinstance(v, str) and v.strip() for v in followups.values()):
            raise ValueError("Each follow-up needs a decision.")
        seen.update(followups)
        old = end
    outside_batch = set(followups)
    reopened = set()
    # Decisions after this snapshot live alongside it so the snapshot stays verifiable.
    # The latest event for a SHA wins; reopen is explicit and survives subsequent runs.
    changes = here / "resolutions.jsonl"
    if changes.exists():
        for line in changes.read_text(encoding="utf8").splitlines():
            if not line.strip():
                continue
            ev = json.loads(line)
            sha, action = ev["upstream_sha"], ev["action"]
            queue = followups if sha in outside_batch else pending
            if sha not in seen or not ev.get("reason", "").strip():
                raise ValueError("A resolution needs a known SHA and a reason.")
            if action in ("merged", "equivalent"):
                if not re.fullmatch("[a-f0-9]{40}", ev.get("fork_commit", "")):
                    raise ValueError("Record the verified full fork SHA for merged/equivalent.")
                queue.pop(sha, None)
            elif action == "skip":
                queue.pop(sha, None)
            elif action == "reopen":
                queue[sha] = "reopened"
                reopened.add(sha)
            else:
                raise ValueError("Unknown resolution: " + action)

    tip = git("rev-parse", "--verify", "--end-of-options", args.ref + "^{commit}").stdout.strip()
    if git("merge-base", "--is-ancestor", old, tip, check=False).returncode != 0:
        raise ValueError("Cursor is missing or no longer ancestral. Reconcile history before advancing.")
    new = git("rev-list", "--reverse", "--topo-order", old + ".." + tip).stdout.split()
    if seen.intersection(new):
        raise ValueError("New range overlaps the reviewed history. Reconcile the checkpoint.")
    result = dict(scanned_through=old, new_tip=tip, new_commits=len(new), carried_open=len(pending),
                  reviewed_outside_batch=len(followups), last_full_sync=state["last_full_sync_sha"])
    if args.integration_ref:
        branch = git("rev-parse", "--verify", "--end-of-options", args.integration_ref + "^{commit}").stdout.strip()
        history = set(git("rev-list", branch).stdout.split())
        report = here / "integration-status.jsonl"
        verified = {}
        tests_only = {}
        @lru_cache(maxsize=None)
        def converter_audit_current(proof, source, package):
            paths = ["package.json", "package-lock.json", "packages/" + package, "packages/compound-file"]
            return (git("merge-base", "--is-ancestor", source, tip, check=False).returncode == 0
                    and git("diff", "--quiet", proof, branch, "--", *paths, check=False).returncode == 0
                    and git("diff", "--quiet", source, tip, "--", *paths, check=False).returncode == 0)
        for line in report.read_text(encoding="utf8").splitlines():
            r = json.loads(line)
            sha, proof = r["sha"], r["evidence_commit"]
            if sha not in pending or sha in reopened or proof not in history:
                continue
            if r["status"] == "Đã port trên nhánh":
                verified[sha] = proof
            elif r["status"] == "Đã làm một phần" and r.get("remaining_tests"):
                audit = r["remaining_tests"]
                package, source = audit["package"], audit["upstream_at_review"]
                if (package in ("doc2docx", "ppt2pptx") and re.fullmatch("[0-9a-f]{40}", source)
                        and converter_audit_current(proof, source, package)):
                    tests_only[sha] = r["note"]
        # Branch ports remain open with respect to main. Only change the work queue.
        pending = {sha: decision for sha, decision in pending.items() if sha not in verified and sha not in tests_only}
        result.update(integration_head=branch, awaiting_merge=len(verified), carried_open=len(pending) + len(tests_only),
                      needs_review=len(pending), tests_only_remaining=len(tests_only))
        if not args.summary:
            result["branch_ports"] = verified
            result["tests_only"] = tests_only
    if not args.summary:
        result.update(new=new, carry=pending, followup=followups)
    print(json.dumps(result, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
