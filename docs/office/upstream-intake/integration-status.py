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
partial={}
verified={}
def evidence(local,shas,reason,*,complete=False):
    commit=rev(local)
    git("merge-base","--is-ancestor",commit,head)
    target=verified if complete else partial
    for short in shas.split():target[rev(short)]=(commit,reason)
evidence("48c234592","4a40b0559","Word/Slides đã có đích dịch Hungary. Đã nối ngôn ngữ vào Settings, shell, sáu trình soạn thảo, các menu native và danh mục kỹ năng của fork. Electron xác nhận lưu hu, đổi menu, xem hướng dẫn kỹ năng và nhận dạng văn bản PDF. Tại commit này còn 1.493 câu tiếng Anh phân biệt trong các shard đang dự phòng, chủ yếu ở Workbench, chia sẻ và đồng bộ; giữ mở để hoàn thiện bản dịch riêng của UniWork.")
evidence("4477a8fd3","a58f354e5","MCP read_blocks uses the Docs executor, range and paging limits. Renderer bridge, shell document tool and HTTP acceptance tests cover it.",complete=True)
evidence("e0148fd6a","f67330314 bcf23a2ab c5c9e9a68","Đã kiểm trên Electron: menu tối/trang sáng, năm tùy chọn View, định dạng chỉ số trên/dưới khi sửa và hiển thị.",complete=True)
evidence("089e4f7e4","70ef73eee d4820cb45 0599cce30 b43d24c69 97e9a596a 6c03d87c4 781c1d342 e624321db","Runtime, valid fixtures and functional suites match the batch tip. Verified 364 DOC tests and CLI DOC/DOT conversion; the upstream mutation suite remains absent. Partial until its test scope is settled.")
evidence("089e4f7e4","fc3c52640","Fixture helper matches; upstream malformed-input PPT test suite remains absent. The converter passes 70 functional tests and CLI PPT-to-PPTX conversion. This test-only SHA is not counted as a port.")
evidence("089e4f7e4","440af0b4d ffbd48f68 e634d4cf8","Legacy converter paths present; other paths still need reconciliation.")
evidence("089e4f7e4","479b54517","Both DOC and PPT import the single compound-file opener. The package matches upstream, is in the root test/typecheck scripts, and its 10 tests passed.",complete=True)
evidence("089e4f7e4","2a4b02518 fc7765394","Legacy PPT text remains editable in PPTX. The converter and its editable-text and CP1252 tests match the selected batch tip; converter and CLI suites passed. OLE2 opening now lives in the shared package.",complete=True)
evidence("089e4f7e4","e4b916331","Both changed files match. The converted floating picture retained its horizontal and vertical origins and offsets in the DOCX drawing test.",complete=True)
evidence("089e4f7e4","cb76cf537","Verified converter styles, engine exports, explicit off values in the writer, and DOCX stylesheet/run assertions. The only change to the upstream style test was a comment.",complete=True)
evidence("1daf3ead1","be7c63f6d","Đã kiểm thử số vòng bảo vệ bảng tính; chưa kết luận toàn bộ SHA.")
evidence("234c277fd","dafa124c1","Namespace implementation and regressions match upstream. Both DOCX writers use the helper; namespace tests passed.",complete=True)
evidence("074dfcc85","6074d3035 0f0a1d3ca ac19c5411 c57dc1a2a","Ported and tested the Hancom import changes only; other modules in this SHA remain under review.")
evidence("c0279ee88","1ca5e9adf ab429d0e4 aff3d20aa 4dc4b7b3f 2cd8d48e3 c8bfff60a","UniWork main merged the Word portions of the October snapshots in UNI-2516 (PORTED.md row 308). Keep the other modules open.")
evidence("90b2e3976","1a0fcec97","Đã đối chiếu 276 đường dẫn. Word/phông/in, DOC và sửa OCR đã có; Sheets định dạng ký tự và Slides cuộn menu đã kiểm. Hỏi khi mở tệp cũ mặc định tắt; giữ cập nhật theo yêu cầu của UniWork. Slides không dùng xlsx-gateway. Các thay đổi câu chú thích và cách viết Unicode trong test không đổi hành vi.",complete=True)
evidence("8ee9f440c","4b55db9ed","UniWork main already carries the Word portions (PORTED.md row 310) and some PDF changes (row 286). Other modules remain open.")
evidence("0180702d7","58dfd0b5b","Non-cell worksheet metadata reader ported and exercised through native and WASM engines; the Word portions are on main (PORTED.md row 308). Other snapshot paths are open.")
evidence("d370a8723","36a509e8f","Both archive writers use the portable flush helper. Native, WASM and Windows macro-enabled workbook save/reopen checks passed; the rest of this snapshot is not implied.")
evidence("bffff5644","5a840685a","Đã kiểm đủ sáu đường dẫn: ảnh trong phản hồi bình luận và giới hạn thả ảnh trang đầu/cuối có trên main; test hình học và kết quả trường đầu/chân trang đã qua. Hai test Rust xác nhận liên kết đến sheet bị thiếu giữ cache và bộ quét công thức phân biệt bộ lọc, chân trang kể cả khi đọc qua ranh giới khối.",complete=True)
evidence("874c4c249","2d39002e5","Đã cài lại menu native khi thêm các mục thu phóng; đã kiểm hai trường hợp có và chưa có menu View bằng test API Electron. Sheets giữ quy tắc phím tắt UniWork, chưa nhập bộ phím riêng của upstream; chưa thử trên máy macOS.")
evidence("567e20149","25b6e5578","Deleted-field classification and lossless passthrough are covered by 7f043b65d; Windows Electron passed the justified-page test with spelling disabled. The upstream text-box Change Picture implementation and its saved-image tests are absent; leave open.")
labels=["Có trên main","Đã port trên nhánh","Khớp cây mã","Đã làm một phần","Cần xử lý","Giữ hành vi UniWork"]
evidence("c8020bc64","a10ba6203","Đã lấy phần biểu đồ Word: 16 loại, đọc/ghi gói DOCX, vẽ trong trình soạn thảo và giữ ribbon UniWork. Đã kiểm Electron và bộ test biểu đồ; các phần khác trong snapshot 19/11 vẫn mở.")
evidence("cdf22d9ec","c57dc1a2a","Đã lấy phần liên kết ảnh đầu/chân trang của Word, gồm đổi nguồn, thay ảnh nhúng và ngắt liên kết. Electron đã lưu và mở lại tệp có đầu trang nằm sâu hai thư mục. Phần nhập Hancom đã có từ 074dfcc85; các phần khác trong snapshot 24/11 vẫn mở.")
evidence("1d653bed4","004b8224e","Đã kiểm nhập và lưu vùng cho phép sửa cả đoạn/ô trong DOCX; quyền chỉ xem của UniWork vẫn chặn sửa và tải lên. Các đoạn có cả phần khóa và phần mở giữ nguyên, chưa hỗ trợ sửa đúng phạm vi ký tự. Giữ mở tới khi kiểm được sửa, lưu và mở lại phạm vi này.")
evidence("39e619b79","7a2311563","Đã kiểm ngày Excel trước tháng 3/1900, ID quan hệ ảnh bình luận Word, đoạn trống trong content control, XML và nét vẽ Slides. Giữ bộ đánh số slide và chuyển ô phủ ODF đã đúng của UniWork; không khôi phục provider dùng khóa riêng.",complete=True)
evidence("799e4d960","f2b718111","Đã kiểm đọc Unicode, đo phông, luồng UniWork AI, dữ liệu hình và tháo nhóm. Electron Windows: chọn Group → Ungroup rồi lưu PPTX, không còn nhóm và bốn mép hình xoay lệch tối đa 1 px. Dùng lại bộ ghi transform để giữ tâm, kích thước và góc khi lưu. 7 ca PDF dùng phông CJK hệ thống được bỏ qua trên máy này.",complete=True)
evidence("c57219550","25b6e5578","Đã kiểm phần trường bị xóa và bố cục trang ở 7f043b65d và 567e20149. Electron Windows: thay ảnh trong hộp văn bản bằng clipboard, mở lại DOCX xác nhận đúng byte ảnh và chỉ còn một quan hệ media; kiểm cả chọn tệp, thư viện biểu tượng dùng chung với Sheets và ảnh liên kết trong đầu trang.",complete=True)
evidence("9e5cb0fc0","2d39002e5","Menu View của Sheets trên macOS dùng Ctrl+Cmd cho tăng, giảm, đặt lại; giữ phím Excel, AltGr và phím Home. Kiểm hai dạng menu trên macOS mô phỏng, cả ba lệnh, 142 test registry và Electron Windows với Home/Sheets. Chưa thử phím vật lý trên máy Mac.",complete=True)
evidence("6892e1cd2","4a40b0559","Đã nối tiếng Hungary vào app và dịch đủ 45 bộ từ vựng; giữ danh mục kỹ năng của UniWork, không thêm 18 trang trợ giúp không có màn hình sử dụng. README Hungary mô tả bản UniWork. Đã đối chiếu khóa và biến nội suy; không yêu cầu test riêng cho tiếng Hungary.",complete=True)
# The snapshot table is the per-feature record. Use its newest reachable port
# as evidence, without promoting a multi-module snapshot to a complete port.
branch_order = {h: n for n, h in enumerate(git("rev-list", "--topo-order", head).decode().splitlines())}
for line in (directory / "snapshot-remainders.md").read_text(encoding="utf8").splitlines():
    match = re.fullmatch(r"\| \x60([0-9a-f]{9,40})\x60 \| (.+?) \| (.+?) \|", line)
    if match is None:
        continue
    snapshot, done, remaining = match.groups()
    ports = [rev(h) for h in re.findall(r"\x60([0-9a-f]{9,40})\x60", done)]
    if ports:
        latest = min(ports, key=branch_order.__getitem__)
        closed = remaining.startswith("Đã đóng trong phạm vi chọn.")
        target = verified if closed else partial
        target[rev(snapshot)] = (latest, f"{done}. {remaining}")
converter_audit_head=rev("22f5ff2b5")
converter_audit_upstream=rev("8f3030834")
doc_audit_shas="70ef73eee d4820cb45 0599cce30 b43d24c69 97e9a596a 6c03d87c4 781c1d342 e624321db"
converter_packages={rev(h): "doc2docx" for h in doc_audit_shas.split()}
converter_packages[rev("fc3c52640")]="ppt2pptx"
evidence(converter_audit_head,doc_audit_shas,"Mã chạy DOC khớp đầu lô 2b3f39634 và 8f3030834. Đã kiểm một lượt nhập bị ngắt và tám lượt chuyển tệp kế tiếp với nội dung, kiểu, section, đầu trang, bảng, ảnh và danh sách độc lập. Các vòng đột biến của mutation.test.ts chưa nhập.")
evidence(converter_audit_head,"fc3c52640","SHA chỉ sửa test. Đã kiểm tệp rỗng, mở lại PPT thực, hình có độ rộng bằng 0 đã xoay và loại hình không nhận dạng. Mã chạy PPT khớp 2b3f39634 và 8f3030834; chưa nhập toàn bộ hostile-ppt.test.ts.")
def fork_link(h):
    return "["+h[:9]+"](https://github.com/UNIAI-TEAM/uniwork-office/commit/"+h+")"
items=[]
for row in selected:
    h=row["sha"]; proof=""; reason=""
    if h in resolutions:
        r=resolutions[h]; proof=r.get("fork_commit",""); reason=r["reason"]
        if r["action"] == "skip":
            if proof: git("merge-base","--is-ancestor",proof,main)
            state=labels[5]
        elif r["action"] in ("merged","equivalent"):
            git("merge-base","--is-ancestor",proof,main)
            state=labels[0]
        else: raise ValueError("handle new resolution type: "+r["action"])
    elif h in trailers:
        state=labels[1];proof=trailers[h]
        checked=verified.get(h)
        reason=checked[1] if checked and checked[0]==proof else "Có GenOffice-Upstream trailer trong lịch sử nhánh."
    elif h in verified:
        state=labels[1];proof,reason=verified[h]
    elif exact(h,local_tree):
        state=labels[2];proof=partial.get(h,(head,""))[0];reason="Tất cả đường dẫn thay đổi khớp mode và Git blob ở HEAD; chưa tính là đã kiểm hành vi."
    elif h in partial:state=labels[3];proof,reason=partial[h]
    else:state=labels[4];reason=row["reason"]
    items.append(dict(sha=h,group=row["group"],decision=row["decision"],subject=row["subject"],status=state,evidence_commit=proof,note=reason))
    if state==labels[3] and h in converter_packages:
        items[-1]["remaining_tests"]={"package":converter_packages[h],"upstream_at_review":converter_audit_upstream}
counts=defaultdict(Counter)
for i in items:counts[i["group"]][i["status"]]+=1
def md(s):return s.replace("|","\\|").replace("\n"," ")
def source(h):return "["+h[:9]+"](https://github.com/genspark-ai/genoffice/commit/"+h+")"
lines=["# Tiến độ tích hợp trên nhánh Office","",
    f"Đối chiếu {len(items)} SHA đã chọn với main {fork_link(main)} và HEAD cục bộ `{head[:9]}`. Các commit cục bộ có thể chưa mở được trên GitHub.",
    "", "Lô 358 chốt ở "+source(scan)+"; đã fetch đến "+source(tip)+". Mốc đã rà nằm trong [sổ quét bổ sung](reviewed-after-batch.json); mốc đồng bộ đầy đủ vẫn là "+source(cp["last_full_sync_sha"])+".",
    "", "| Nhóm | "+" | ".join(labels)+" | Tổng |", "| --- |"+" ---: |"*(len(labels)+1)]
for name,c in [*counts.items(),("Tổng",sum(counts.values(),Counter()))]:
    lines.append("| "+name+" | "+" | ".join(str(c[k]) for k in labels)+" | "+str(sum(c.values()))+" |")
totals = Counter(i["status"] for i in items)
confirmed = totals[labels[0]] + totals[labels[1]]
test_only = sum(bool(i.get("remaining_tests")) for i in items)
still_open = [i for i in items if i["status"] in labels[2:5] and not i.get("remaining_tests")]
percent = f"{100*confirmed/len(items):.1f}".replace(".", ",")
lines += ["", f"Đã có trên main hoặc port đủ trên nhánh: **{confirmed}/{len(items)} SHA ({percent}%)**. "
          f"Còn {len(still_open)} SHA cần đối chiếu tính năng hoặc bản dựng và {test_only} SHA chỉ thiếu test. "
          f"{totals[labels[5]]} SHA giữ hành vi riêng của UniWork."]
lines+=["","“Đã port trên nhánh” xác nhận commit cục bộ. “Khớp cây mã” chỉ nói về nội dung các tệp. Cả hai không có nghĩa là đã merge hoặc đã kiểm hết luồng sản phẩm. “Giữ hành vi UniWork” là quyết định không nhập thay đổi xung đột và không được tính vào tỷ lệ đã port.",
    "","[Phần còn lại của từng snapshot](snapshot-remainders.md) · [Đối chiếu 9 SHA chuyển tệp cũ](legacy-converter-review.md). Mã chạy của các bộ chuyển đã khớp tại các mốc ghi trong báo cáo; phần còn thiếu là test và vẫn được tính là đã làm một phần.",
    "","## Commit mới ngoài lô",""]
followups=json.loads((directory/"reviewed-after-batch.json").read_text(encoding="utf8"))
reviewed={r["sha"]:r["decision"] for r in followups["commits"]}
for line in git("log","--reverse","--format=%H %s",scan+".."+tip).decode().splitlines():
    h,subj=line.split(" ",1)
    lines.append("- "+source(h)+" — "+subj+" · "+reviewed.get(h,"Mới phát hiện, chưa rà; giữ lại cho lượt sau."))
lines+=["","[Chi tiết các commit sau lô ngày 02/12](2026-12-02-delta.md)."]
lines+=["","## Từng SHA trong lô","","| GenOffice | Nhóm | Quyết định gốc | Trạng thái | Bằng chứng | Nội dung |","| --- | --- | --- | --- | --- | --- |"]
for i in items:
    h=i["evidence_commit"]; proof=(fork_link(h) if i["status"]==labels[0] else "`"+h[:9]+"`") if h else "—"
    detail = i["subject"] + (" — " + i["note"] if i["status"] == labels[5] else "")
    lines.append("| "+" | ".join([source(i["sha"]),md(i["group"]),i["decision"],i["status"],proof,md(detail)])+" |")
(directory/"integration-status.md").write_text("\n".join(lines)+"\n",encoding="utf8")
(directory/"integration-status.jsonl").write_text("".join(json.dumps(i,ensure_ascii=False)+"\n" for i in items),encoding="utf8")
print(json.dumps(sum(counts.values(),Counter()),ensure_ascii=False))
