# Những phần còn lại trong 13 snapshot

Đối chiếu từng commit với đầu lô GenOffice `2b3f39634` và các bản port của UniWork trên nhánh `sync/genoffice-20261202`. Một snapshot có thể sửa nhiều tính năng độc lập; mỗi dòng dưới đây ghi phần đã có và phần vẫn cần xử lý. Tất cả 13 SHA vẫn mở. [Danh sách đường dẫn theo SHA](snapshot-paths.jsonl) lưu cả những tệp đã đổi nhiều lần.

| Snapshot | Đã có hoặc chủ động giữ của UniWork | Phần còn lại đã xác định |
| --- | --- | --- |
| `1ca5e9adf` | Các phần Word đã nhập; giữ dịch vụ UniWork AI | Tạo/nhận dạng trường biểu mẫu và chèn trang PDF trống; tính ngân sách bộ nhớ khi mở Sheets theo dữ liệu thực; các sửa lỗi nhỏ ở HTML, Slides và shell |
| `ab429d0e4` | Kho chữ ký PDF và lọc bảng tính lớn | Trường ngày của biểu mẫu PDF; nhảy hoặc chọn theo từ khi sửa ô; hủy biến đổi; nút Dừng giữ hàng đợi AI |
| `aff3d20aa` | Giới hạn đọc metadata và khai báo định dạng cho CLI | Xuất PDF sang Markdown/HTML, thay văn bản trong Sheets, thông báo tuổi bản khôi phục, tải phông, ký tự trong đầu trang và vị trí nối hình |
| `4dc4b7b3f` | Phần in PDF và các thay đổi parser đã nhập; giữ luồng wiki của fork | Tham chiếu công thức và lỗi, phạm vi ODS thừa kế tên sheet, khổ in Sheets, tác giả cục bộ và độ chính xác biểu đồ PPTX |
| `2cd8d48e3` | Nhúng ảnh vào ô, giới hạn cửa sổ, sửa đổi Word ngoài thân tài liệu; giữ UniWork AI | Di chuyển vùng ô, tự chuyển slide theo thời gian, phân tích đích wiki, tìm trong danh sách thả xuống |
| `58dfd0b5b` | Metadata worksheet, SpreadsheetML, theo dõi tệp Markdown; lỗi SUM/AVERAGE ở thanh trạng thái Sheets đã sửa ở `4661b8b08` | Ưu tiên bảo vệ tệp HTML khi ứng dụng khác sửa; phần đính kèm kỹ năng, ngủ tab, định dạng/CSV, ghi PDF và các thay đổi biểu đồ/phông/bộ nhớ PPTX |
| `c8bfff60a` | Các phần Word, Markdown, mã hóa và che nội dung đã nhập chọn lọc | Chỉnh văn bản/ảnh trong Form XObject PDF; phím và vùng chọn Sheets; hiển thị số và viền khi in |
| `36a509e8f` | Flush tệp đa nền tảng và các phần Word/PDF | Lập chỉ mục Markdown, redo/repeat, xử lý phản hồi Slides; đối chiếu riêng luồng lưu bảng tính lớn |
| `1a0fcec97` | Bộ chuyển DOC cũ; giữ quy tắc chuyển đổi và cập nhật của fork | Định dạng một phần văn bản trong ô Sheets đang chọn |
| `4b55db9ed` | Các phần Word/PDF và tải hàng cố định trong Sheets | Kiểu ô ở bộ đọc XLS dự phòng; bút vẽ và bộ màu định sẵn trong Slides |
| `ac19c5411` | Nhập Hancom và các phần Word, PDF, UI dùng chung | Kế thừa đầu trang các section qua CLI, hiển thị chữ Slides, IME và xuất video MP4 |
| `a10ba6203` | 16 loại biểu đồ Word | AutoCorrect, mẫu, kiểu và trường Word; bố trí cửa sổ desktop và các sửa lỗi lưu/hiển thị PDF, Sheets |
| `c57dc1a2a` | Ảnh liên kết ở đầu/chân trang và tùy chọn đơn vị đo | Ưu tiên nhân đôi worksheet có bảng, biểu đồ, bình luận; dấu phân cách số, công thức, công cụ bàn tay/tẩy PDF và các thay đổi Word còn lại |

**HTML:** tệp HTML cục bộ phải tự tải lại nếu chưa sửa; nếu người dùng đang sửa thì cần chọn trước khi ghi đè. Dùng lại `packages/electron-utils/src/disk-watch.ts` và cách Markdown phân biệt tệp cục bộ với bản làm việc UniWork. Khi tích hợp, giữ nguyên quyền chỉ xem và cơ chế lưu tài sản đi kèm.

**Nhân đôi worksheet:** đường lưu hiện tại đi qua `planCellEditsToXlsx` trong `packages/xlsx-gateway/src/gateway/xlsx-gateway.ts`. Ở mốc đã rà, `prepareClonedSheetRels` từ chối sheet có bảng, hình và bình luận. Thay đổi nguồn sao chép các phần thuộc về worksheet và cập nhật quan hệ. Cần kiểm tệp lưu lại qua cả desktop và web: các phần mới độc lập, tên bảng và công thức đúng, sheet gốc không đổi, giới hạn định dạng chưa hỗ trợ vẫn còn.
