# Những phần còn lại trong 13 snapshot

Đối chiếu từng commit với đầu lô GenOffice `2b3f39634` và các bản port của UniWork trên nhánh `sync/genoffice-20261202`. Một snapshot có thể sửa nhiều tính năng độc lập; mỗi dòng dưới đây ghi phần đã có và phần vẫn cần xử lý. Tất cả 13 SHA vẫn mở. [Danh sách đường dẫn theo SHA](snapshot-paths.jsonl) lưu cả những tệp đã đổi nhiều lần.

| Snapshot | Đã có hoặc chủ động giữ của UniWork | Phần còn lại đã xác định |
| --- | --- | --- |
| `1ca5e9adf` | Các phần Word; PDF tạo/nhận diện trường biểu mẫu và chèn trang trắng có hoàn tác (`9e85e4f89`), đủ 22 ngôn ngữ (`3431820c7`); giữ dịch vụ UniWork AI | Ngân sách bộ nhớ theo dữ liệu thực khi mở Sheets; các sửa lỗi nhỏ ở HTML, Slides và shell |
| `ab429d0e4` | Kho chữ ký PDF, lọc bảng lớn; nhảy/chọn theo từ trong ô (`642e88ab6`); PDF nhận diện, chuẩn hóa và lưu trường ngày (`9e85e4f89`) | Hủy biến đổi; nút Dừng giữ hàng đợi AI |
| `aff3d20aa` | Giới hạn đọc metadata và định dạng CLI; giữ trọn chuỗi thay thế khi gõ trong Sheets (`8c9b74f45`, Electron thay được cả 3 kết quả) | Xuất PDF sang Markdown/HTML, thông báo tuổi bản khôi phục, tải phông, ký tự trong đầu trang và vị trí nối hình |
| `4dc4b7b3f` | In PDF; Sheets giữ độ rộng cột in (`a38722e97`), kế thừa sheet ở cuối phạm vi ODS (`7e3fe4b29`), xử lý lỗi công thức và tọa độ định dạng có điều kiện (`f3af0c028`); nhãn, trục và chú giải biểu đồ PPTX (`43dc00967`) | Tác giả cục bộ; các phần PPTX ngoài nhóm biểu đồ; checksum WASM Linux ARM64 chưa xác minh |
| `2cd8d48e3` | Nhúng ảnh vào ô, giới hạn cửa sổ, sửa đổi Word ngoài thân tài liệu; Slides tự chuyển đúng giờ dù còn hoạt ảnh chờ bấm (`491519268`); giữ UniWork AI | Di chuyển vùng ô, phân tích đích wiki, tìm trong danh sách thả xuống |
| `58dfd0b5b` | Metadata worksheet, SpreadsheetML, theo dõi Markdown/HTML (`afd7cde6e`); SUM/AVERAGE (`4661b8b08`), tăng/giảm số lẻ ô General (`b14a32c20`); bảng dữ liệu biểu đồ PPTX (`43dc00967`) | Đính kèm kỹ năng, ngủ tab, các phần định dạng/CSV khác, ghi PDF, phông và bộ nhớ PPTX |
| `c8bfff60a` | Word, Markdown, mã hóa và che nội dung; bỏ viền NONE khi in (`00a990a60`), hiển thị số vừa cột (`dd21566cc`); tiêu đề trục, bảng dữ liệu và màu bảng PPTX (`43dc00967`) | Chỉnh văn bản/ảnh trong Form XObject PDF; khác biệt khi mở rộng vùng chọn Sheets (ô gộp, cuộn theo góc đích, Shift+Home) và các phím chưa nối |
| `36a509e8f` | Flush tệp đa nền tảng và các phần Word/PDF | Lập chỉ mục Markdown, redo/repeat, xử lý phản hồi Slides; đối chiếu riêng luồng lưu bảng tính lớn |
| `1a0fcec97` | Bộ chuyển DOC; định dạng ký tự đang chọn trong ô (`21f473cad`); menu con Slides cuộn và dùng được trong cửa sổ thấp (`6cb262077`); giữ cơ chế chuyển đổi và cập nhật UniWork | Tùy chọn có hỏi lại khi mở định dạng cũ; đối chiếu hành vi desktop còn lại trước khi đóng |
| `4b55db9ed` | Word/PDF, tải hàng cố định; kiểu dáng XLS ở bộ đọc dự phòng (`7e3fe4b29`); ảnh xem trước OLE (`43dc00967`); bút chì, bút đánh dấu và bộ bút lưu được (`6cb262077`) | Cập nhật định dạng có điều kiện khi nạp vùng ô, vị trí ghi chú và xuất JPG trong PDF; checksum WASM Linux ARM64 chưa xác minh |
| `ac19c5411` | Hancom, Word, PDF và UI dùng chung; giữ khung biểu đồ trống khi chưa có chuỗi dữ liệu (`43dc00967`) | Kế thừa đầu trang các section qua CLI, hiển thị chữ Slides, IME và xuất video MP4 |
| `a10ba6203` | 16 loại biểu đồ Word (`c8020bc64`); AutoCorrect cấu hình theo quy tắc, danh sách thay thế/toán và AutoText cục bộ (`8f473c64f`) | Mẫu, kiểu và trường Word, AutoText trong tài liệu; bố trí cửa sổ desktop và các sửa lỗi lưu/hiển thị PDF, Sheets |
| `c57dc1a2a` | Ảnh liên kết ở đầu/chân trang, tùy chọn đơn vị đo; nhân đôi worksheet có bảng, biểu đồ, ảnh, bình luận và vùng che (`796f59fdb`) | Dấu phân cách số, công thức, công cụ bàn tay/tẩy PDF và các thay đổi Word còn lại |

**HTML:** Electron Windows đã mở tệp cục bộ, tự cập nhật mã nguồn và bản xem trước khi ứng dụng khác sửa, giữ bản nháp và chặn ghi đè khi có xung đột. Bộ 50 test kiểm thêm Lưu thành, hủy, đổi tên, thu hồi watcher, quyền chỉ xem và hoàn tác tài sản đính kèm.

**Nhân đôi worksheet:** đã lưu và mở lại tệp bằng bộ máy Windows và Edge/WASM qua cùng `planCellEditsToXlsx`. Bản sao có tên bảng, công thức, biểu đồ và chuỗi bình luận độc lập; vùng che dữ liệu được giữ và sheet nguồn không đổi. Pivot, slicer, biểu mẫu nhúng và quan hệ chưa hỗ trợ vẫn bị từ chối. 174 test đã qua; hai phép thử lưu/mở lại đi qua API thực, chưa bấm menu desktop.
