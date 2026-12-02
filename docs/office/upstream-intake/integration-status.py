"""Render branch progress for the original scoped SHAs, without changing either checkpoint."""
import argparse
import json
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("--repo", required=True, type=Path)
p.add_argument("--base", default="origin/main")
p.add_argument("--head", default="HEAD")
p.add_argument("--upstream", default="refs/remotes/genoffice/main")
args = p.parse_args()
directory = Path(__file__).resolve().parent
def git(*a):
    return subprocess.check_output(["git", "-C", str(args.repo), *a])
def rev(ref):
    return git("rev-parse", "--verify", ref+"^{commit}").decode().strip()
def rows(path):
    return [json.loads(s) for s in path.read_text(encoding="utf8").splitlines() if s]
main, head, tip = map(rev, (args.base, args.head, args.upstream))
cp = json.loads((directory / "checkpoint.json").read_text(encoding="utf8"))
scan = cp["last_scanned_sha"]
git("merge-base", "--is-ancestor", scan, tip)
selected = [r for r in rows(directory / cp["ledger_file"]) if r["delivery"] == "open"]
resolutions = {}
for r in rows(directory / "resolutions.jsonl"):
    if r["action"] == "reopen": resolutions.pop(r["upstream_sha"], None)
    else: resolutions[r["upstream_sha"]] = r
trailers = {}
for entry in git("log", main+".."+head, "--format=%H%n%(trailers:key=GenOffice-Upstream,valueonly)%x00").decode().split("\0"):
    lines=entry.strip().splitlines()
    if lines:
        for sha in lines[1:]:
            if re.fullmatch("[0-9a-f]{40}",sha): trailers[sha]=lines[0]
def tree(h):
    entries=(v.split(b"\t",1) for v in git("ls-tree","-rz",h).split(b"\0") if v)
    return {path: metadata.split()[::2] for metadata,path in entries}
def exact(h, current):
    # Compare the final mode AND object on every changed path, including deletions.
    raw=git("diff-tree","--raw","-r","-z","--no-commit-id","--no-renames","--abbrev=40",h+"^",h).split(b"\0")
    count=0
    for header,path in zip(raw[::2],raw[1::2]):
        _,mode,_,blob,kind=header.split()
        if current.get(path)!=(None if kind==b"D" else [mode,blob]):return False
        count+=1
    return count>0
local_tree=tree(head)
extra={}
def evidence(local,shas,reason):
    commit=rev(local)
    git("merge-base","--is-ancestor",commit,head)
    for short in shas.split():extra[rev(short)]=(commit,reason)
evidence("4477a8fd3","2040aa7fe 81c853324 a58f354e5","Đã port MCP theo quyền sở hữu tab; giữ luồng lưu tài liệu quản lý của UniWork.")
evidence("e0148fd6a","f67330314 bcf23a2ab c5c9e9a68","Đã kiểm trên Electron: menu tối/trang sáng, năm tùy chọn View, định dạng chỉ số trên/dưới khi sửa và hiển thị.")
evidence("089e4f7e4","70ef73eee d4820cb45 0599cce30 b43d24c69 97e9a596a 6c03d87c4 781c1d342 e624321db 4e22782c8 440af0b4d 2a4b02518 479b54517 ffbd48f68 fc7765394 e4b916331 e634d4cf8 fc3c52640 cb76cf537","Đã ghép engine/CLI DOC hoặc PPT; cần đối chiếu đủ thay đổi của SHA. Desktop giữ luồng riêng.")
evidence("1daf3ead1","be7c63f6d","Đã kiểm thử số vòng bảo vệ bảng tính; chưa kết luận toàn bộ SHA.")
evidence("234c277fd","dafa124c1","Bản sửa namespace DOCX đã nằm trên nhánh, chưa phải main.")
evidence("074dfcc85","6074d3035 0f0a1d3ca ac19c5411 c57dc1a2a","Ported and tested the Hancom import changes only; other modules in this SHA remain under review.")
evidence("25154d13d","0ac588ffc","The external-link Windows fixture was ported; other changes in this mixed commit are still open.")
evidence("bffff5644","5a840685a","The external-link fixes (25154d13d) and formula-tag scanner (bffff5644) were ported. Other changes in this mixed commit remain open.")
labels=["Có trên main","Đã port trên nhánh","Khớp cây mã","Đã làm một phần","Cần xử lý"]
def fork_link(h):
    return "["+h[:9]+"](https://github.com/UNIAI-TEAM/uniwork-office/commit/"+h+")"
items=[]
for row in selected:
    h=row["sha"]; proof=""; reason=""
    if h in resolutions:
        r=resolutions[h]; proof=r.get("fork_commit",""); reason=r["reason"]
        if r["action"] not in ["merged","equivalent"]:raise ValueError("handle new resolution type: "+r["action"])
        git("merge-base","--is-ancestor",proof,main)
        state=labels[0]
    elif h in trailers:
        state=labels[1];proof=trailers[h];reason="Có GenOffice-Upstream trailer trong lịch sử nhánh."
    elif h[:9] in ("f67330314","bcf23a2ab","c5c9e9a68"):
        state=labels[1];proof,reason=extra[h]
    elif exact(h,local_tree):
        state=labels[2];proof=extra.get(h,(head,""))[0];reason="Tất cả đường dẫn thay đổi khớp mode và Git blob ở HEAD; chưa tính là đã kiểm hành vi."
    elif h in extra:state=labels[3];proof,reason=extra[h]
    else:state=labels[4];reason=row["reason"]
    items.append(dict(sha=h,group=row["group"],decision=row["decision"],subject=row["subject"],status=state,evidence_commit=proof,note=reason))
counts=defaultdict(Counter)
for i in items:counts[i["group"]][i["status"]]+=1
def md(s):return s.replace("|","\\|").replace("\n"," ")
def source(h):return "["+h[:9]+"](https://github.com/genspark-ai/genoffice/commit/"+h+")"
lines=["# Tiến độ tích hợp trên nhánh Office","",
    f"Đối chiếu {len(items)} SHA đã chọn với main {fork_link(main)} và HEAD cục bộ `{head[:9]}`. Các commit cục bộ có thể chưa mở được trên GitHub.",
    "", "Lô 358 chốt ở "+source(scan)+"; mốc phát hiện mới nhất ở [sổ quét bổ sung](reviewed-after-batch.json); mốc đồng bộ đầy đủ "+source(cp["last_full_sync_sha"])+".",
    "", "| Nhóm | "+" | ".join(labels)+" | Tổng |", "| --- |"+" ---: |"*(len(labels)+1)]
for name,c in [*counts.items(),("Tổng",sum(counts.values(),Counter()))]:
    lines.append("| "+name+" | "+" | ".join(str(c[k]) for k in labels)+" | "+str(sum(c.values()))+" |")
lines+=["","“Đã port trên nhánh” xác nhận commit cục bộ. “Khớp cây mã” chỉ nói về nội dung các tệp. Cả hai không có nghĩa là đã merge hoặc đã kiểm hết luồng sản phẩm.",
    "","## Commit mới ngoài lô",""]
for line in git("log","--reverse","--format=%H %s",scan+".."+tip).decode().splitlines():
    h,subj=line.split(" ",1);lines.append("- "+source(h)+" — "+subj)
lines+=["","[Kết quả thử ghép hai commit mới ngày 02/12](2026-12-02-delta.md)."]
lines+=["","## Từng SHA trong lô","","| GenOffice | Nhóm | Quyết định gốc | Trạng thái | Bằng chứng | Nội dung |","| --- | --- | --- | --- | --- | --- |"]
for i in items:
    h=i["evidence_commit"]; proof=(fork_link(h) if i["status"]==labels[0] else "`"+h[:9]+"`") if h else "—"
    lines.append("| "+" | ".join([source(i["sha"]),md(i["group"]),i["decision"],i["status"],proof,md(i["subject"])])+" |")
(directory/"integration-status.md").write_text("\n".join(lines)+"\n",encoding="utf8")
(directory/"integration-status.jsonl").write_text("".join(json.dumps(i,ensure_ascii=False)+"\n" for i in items),encoding="utf8")
print(json.dumps(sum(counts.values(),Counter()),ensure_ascii=False))
