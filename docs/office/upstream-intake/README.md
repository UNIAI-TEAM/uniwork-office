# Sổ quét GenOffice cho UniWork Office

**Dùng cho lần tiếp theo:** [trạng thái theo SHA](integration-status.md) là kết quả tích hợp; bảng 688 dòng bên dưới ghi quyết định lúc quét. Luôn lọc theo SHA thay vì ngày. Commit đã port trên nhánh không phải commit đã merge vào main.

**Ba thay đổi riêng của UniWork trong đợt này:**

| Yêu cầu | Mã và kiểm chứng |
| --- | --- |
| UniNote ngay trong Office | `d8a3a4b0e` (Office): tạo và sửa trang trong app bằng editor UniNote; Electron với dịch vụ tài liệu giả lập đã lưu/mở lại nội dung định dạng và ảnh, kiểm cả nhắc tên, xung đột phiên bản, chế độ chỉ xem và khóa của người khác. |
| Vị trí chọn workspace giống web | `a856f7c55` (Office): chọn workspace ở header khi cửa sổ rộng; chuyển bộ chọn vào sidebar ở cửa sổ hẹp. Electron đã kiểm cả hai kích thước, đổi workspace và xác nhận yêu cầu tiếp theo dùng đúng workspace. |
| Phiên app hết hạn 30 ngày sau hoạt động cuối | `ed5be0803` (Office) và `62a2ae80c` (server UniWork). Chỉ thao tác ở cửa sổ đang dùng mới báo hoạt động; refresh nền không tự gia hạn. PostgreSQL đã kiểm hạn của thiết bị và refresh token khớp nhau, phiên hết hạn không gia hạn được. Cần phát hành cả server và app để áp dụng cho người dùng. |

[Chi tiết 13 snapshot đa module](snapshots.md) liệt kê các thư mục liên quan và cho biết từng tệp khớp với bản trước, bản sau hay khác cả hai.

[Bảng tiến độ của 358 SHA đã chọn](integration-status.md) phân biệt bản đã có trên main, bản nằm trên nhánh cục bộ, bản khớp nội dung tệp và phần còn mở. [Các commit sau mốc quét](2026-12-02-delta.md) được theo dõi riêng. Bảng bên dưới là **quyết định ban đầu** cho toàn bộ 688 SHA.

Ngày 02/12/2026, đã đối chiếu 688 SHA trong [b08e2ebf7..2b3f39634](https://github.com/genspark-ai/genoffice/compare/b08e2ebf7...2b3f39634) với [uniwork-office/main tại cc1341e13](https://github.com/UNIAI-TEAM/uniwork-office/commit/cc1341e13c6c13d0f4acdd386e988332f52392c3). Mỗi SHA xuất hiện đúng một lần trong [sổ quyết định](2026-12-02.jsonl), kể cả commit không có diff. Kết quả thử patch nằm ở `git_result`, khuyến nghị ở `decision`, kết quả thử tích lũy ở `batch_result`. Nhóm là chức năng chính để đếm không trùng, không giới hạn phạm vi ảnh hưởng của patch.

| Nhóm chính | Tổng | Lấy ngay | Lấy sau | Port riêng | Rà phần dư | Không lấy | Đã có | Ghép được trong lô |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Đọc và chuyển tệp | 111 | 4 | 43 | 39 | 1 | 0 | 24 | 47 |
| Word / DOCX | 181 | 2 | 38 | 75 | 0 | 3 | 63 | 40 |
| Excel / Sheets | 115 | 2 | 10 | 26 | 7 | 3 | 67 | 12 |
| PowerPoint / Slides | 43 | 1 | 9 | 2 | 1 | 2 | 28 | 10 |
| PDF | 50 | 3 | 11 | 4 | 1 | 1 | 30 | 14 |
| Markdown / HTML | 31 | 0 | 0 | 2 | 0 | 2 | 27 | 0 |
| AI / MCP | 51 | 0 | 0 | 12 | 0 | 32 | 7 | 0 |
| Desktop và dùng chung | 93 | 1 | 10 | 39 | 2 | 12 | 29 | 11 |
| Snapshot đa module | 13 | 0 | 0 | 2 | 11 | 0 | 0 | 0 |
| **Tổng** | **688** | **13** | **121** | **201** | **23** | **55** | **275** | **134** |

Cột cuối là tập con (lấy ngay + lấy sau), không cộng thêm. Thứ tự ghép thực tế ở `batch_order` (1–134). Số 134 là số patch **đã thử ghép tích lũy** qua một index giả lập, không phải số commit đã merge hoặc đã chạy test. Hai cây mã Git sau bản thứ 13 và 134 được lưu trong [checkpoint](checkpoint.json). Không lấy nguyên cả một nhóm sản phẩm.

- **Lấy ngay:** chín bản sửa khổ giấy, đọc/ghi tệp và giữ nội dung; thêm bốn bản sửa biểu đồ, CSV, tách trang PDF và xử lý tham chiếu DOCX. Gộp được cả 13. Bằng chứng runtime trước đó chỉ gồm hai file Vitest (10 test) và 9 assertion nhỏ cho ba phần của gói cũ; chưa build hoặc chạy toàn bộ 13/134 commit.
- **Lấy sau:** có đường ghép Git, ít cấp thiết hơn hoặc cần kiểm chứng tính năng trên fork. Ví dụ: phân trang trong bảng Word lồng nhau, hàm REGEX và PERCENTOF của Excel, sửa định dạng khi chuyển ODF. Không đưa thẳng 121 commit này vào release.
- **Port riêng:** cần giải xung đột, bổ sung commit nền, tách hunk hoặc quyết định riêng của fork, kể cả một số patch Git ghép được. Ví dụ: MathType, khôi phục phiên làm việc, hợp đồng MCP và updater. **Rà phần dư** giữ cả các snapshot hoặc test mà lịch sử cho thấy chỉ nhập một phần. Các bản dịch/khác biệt fork đã cố ý bỏ không tự động trở thành công việc mới.
- **Không lấy:** quyết định của fork hoặc khuyến nghị bỏ khỏi lô này được ghi kèm lý do; ví dụ provider/khóa cá nhân, UI knowledge base riêng của GenOffice, tài liệu trợ giúp riêng. **Đã có:** sổ ghi đã port theo phạm vi UniWork hoặc có bằng chứng nội dung đã hiện diện; không tái áp. Xem ghi chú gốc và số dòng sổ tại `ledger_rows`.

### Vì sao khác số 113 của lần đầu

113 là số bản **không có dòng riêng trong sổ fork và áp trực tiếp được từng bản**. Trong 254 bản không áp trực tiếp và không gỡ ngược được, đã thử Git ba chiều trên bản sao riêng của cùng main: 27 ghép sạch có thay đổi, 3 không thay đổi cây mã, 224 còn vướng. Trong 140 ứng viên (113 + 27), 6 bản dù Git ghép được vẫn bị loại hoặc giữ để xem riêng vì phạm vi fork; 134 bản còn lại đã thử cộng dồn theo thứ tự trong sổ. Trạng thái lịch sử của commit được đếm riêng với quyết định xử lý hiện tại.

### Lần quét tiếp theo

Lô 358 SHA chốt ở **`2b3f39634`**. [Biên nhận bổ sung](reviewed-after-batch.json) ghi mốc đã rà và danh sách SHA ngoài lô, kể cả các bản chưa port. Dùng trường `through` của biên nhận làm mốc tìm commit mới. Mốc đồng bộ đầy đủ vẫn là **`b08e2ebf7`**.

1. Dùng một repo đã fetch **main chính thức của GenOffice**. Nếu ở fork thì ref thường là `upstream/main`; ở clone GenOffice là `origin/main`. Chạy từ UniWork: `python docs/office/upstream-intake/next-scan.py --repo <repo> --ref <ref>`. Thêm `--summary` để chỉ in số lượng. Lệnh không fetch và không sửa dữ liệu.
2. `new` chỉ lấy SHA sau mốc phát hiện; `followup` giữ SHA ngoài lô. Khi quét từ repo Office có cả hai lịch sử, thêm `--integration-ref sync/genoffice-20261202` để tách phần đã có bằng chứng trên nhánh vào `branch_ports` (đếm ở `awaiting_merge`). Khi đó `carry` chỉ còn phần phải làm tiếp. Nếu bỏ tùy chọn, `carry` vẫn gồm mọi SHA chưa chốt trên main. Trước khi quét, làm mới bảng bằng `python docs/office/upstream-intake/integration-status.py --repo .` trên nhánh port. Công cụ kiểm khoảng bổ sung theo DAG Git và giữ các SHA mở lại trong hàng chờ.
   Với `--integration-ref`, `carried_open` gồm hai phần: `needs_review` (danh sách `carry`) và `tests_only_remaining` (danh sách `tests_only`). Nhóm thứ hai vẫn mở, nhưng đã biết chính xác phần chưa nhập. [Bằng chứng cho bộ chuyển DOC/PPT](legacy-converter-review.md) ghi hai mốc so sánh; khi phạm vi đã rà thay đổi hoặc có sự kiện `reopen`, SHA quay lại `carry`.
3. Khi đã kiểm một commit có trên fork, ghi một sự kiện vào `resolutions.jsonl` cùng thư mục: `{"upstream_sha":"<40 hex>","action":"merged","fork_commit":"<40 hex>","reason":"<PR hoặc bằng chứng kiểm trên main>"}`. Dùng `equivalent` kèm SHA fork nếu hành vi đã có; `skip` cần lý do; `reopen` mở lại quyết định. Chưa hoàn thành mọi hunk đã chọn thì tiếp tục giữ mở. Sổ gốc bất biến để có thể kiểm checksum.
4. Khi chốt **một lô mới**, lưu sổ lũy kế mới gồm mỗi SHA một lần, bao gồm cả các SHA cũ và kết quả đã giải quyết; xác nhận toàn bộ SHA mới đều đã có dòng. Chỉ sau đó thay `ledger_file`, checksum, số dòng, số việc mở và `last_scanned_sha` trong checkpoint. Giữ sổ cũ làm lịch sử. Không dời `UPSTREAM_BASE` của fork sau một lần quét chọn lọc.

Nguồn: Git của hai repo tại SHA nêu trên; [sổ port của fork](https://github.com/UNIAI-TEAM/uniwork-office/blob/cc1341e13c6c13d0f4acdd386e988332f52392c3/docs/upstream/PORTED.md) và [quy tắc port](https://github.com/UNIAI-TEAM/uniwork-office/blob/cc1341e13c6c13d0f4acdd386e988332f52392c3/docs/upstream/UPSTREAM_SYNC.md). Ba nhánh upstream-sync chưa nằm trong lịch sử main không được tính là đã nhập.
