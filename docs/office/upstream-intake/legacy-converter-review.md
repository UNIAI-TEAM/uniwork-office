# Chín commit chuyển tệp DOC/PPT cũ

**Quyết định sau đợt port:** UniWork Office dùng LibreOffice để chuyển DOC/DOT và PPT trên cả desktop và CLI. Hai bộ nhập GenOffice và thư viện đọc tệp chỉ dùng cho chúng đã được gỡ. Khi thiếu LibreOffice, desktop báo lỗi thay vì mở bản chuyển rút gọn. Chín SHA và hai bộ test nêu dưới đây là bằng chứng lịch sử của cách triển khai cũ; không khôi phục các gói đó để đạt đủ số test upstream. Bộ đọc XLS của Sheets được theo dõi riêng.

**Kiểm qua CLI với tệp thật (04/12, commit `255fd1d1a`):** Bốn ca dưới đây ghi lại kết quả của bộ nhập tại thời điểm port. CLI hiện dùng LibreOffice; cùng bài kiểm thử trong `packages/cli/tests/legacy-import-roundtrip.test.ts` kiểm tra bản chuyển và dữ liệu sau khi lưu, còn lỗi chọn nhầm định dạng dùng mã `corrupt` của bộ chuyển dùng chung.

- Chuyển DOC/PPT sang bản mới, sửa và lưu, rồi nhập lại vào cùng tên. CLI từ chối ghi đè khi thiếu `--force`; cả bản đã sửa và tệp nguồn đều giữ nguyên từng byte. Mở lại DOCX cho thấy nội dung mới trong danh sách, đúng kiểu đánh số và đích liên kết. Mở lại PPTX cho thấy tiêu đề mới, nguyên nội dung còn lại và đúng thứ tự hai slide.
- Khi có `--force` nhưng người dùng chọn nhầm tệp Word mang đuôi PPT hoặc ngược lại, CLI trả lỗi `missing_stream`. Tệp nguồn và bản chuyển thành công lần trước đều nguyên vẹn.

Các ca trên dùng hai tệp hợp lệ, không thay đổi cấu trúc nhị phân của tệp. Chúng bổ sung bằng chứng về hành vi của CLI; trạng thái của hai bộ test upstream và chín SHA bên dưới không đổi.

**Cập nhật 04/12 tại `22f5ff2b5`:** Hai cây mã chạy `packages/doc2docx/src` và `packages/ppt2pptx/src` khớp cả đầu lô `2b3f39634` lẫn `genoffice/main@8f3030834`. Bộ đọc compound dùng chung khớp đầu lô; phần đọc đối tượng nhúng mà upstream thêm sau lô không thuộc chín SHA này.

Đã mở rộng bộ test hiện có cho tình huống người dùng tải dở tệp rồi nhập tiếp. Sau khi từ chối một DOC chưa tải xong, bộ chuyển tạo tám DOCX độc lập; kiểm trực tiếp phần XML và tài nguyên của bảng, ảnh, kiểu, đầu trang và danh sách. Sau một PPT rỗng, bộ chuyển đọc được cả hai slide của tệp thật với nguyên nội dung. Chữ trong hình có chiều rộng bằng 0 đã xoay và hình dùng mã kiểu không nhận dạng vẫn sửa được. Hai gói qua kiểm tra kiểu, các tệp thay đổi qua ESLint.

Các ca này kiểm việc phục hồi và tính tương thích của bộ chuyển. Chúng không thay cho các vòng đột biến dữ liệu nhị phân trong `mutation.test.ts` hay toàn bộ bộ đầu vào chuyên biệt trong `hostile-ppt.test.ts`. Chín SHA vẫn là **thiếu test**, không có chín tính năng sản phẩm bị thiếu. Phép đối chiếu ở thời điểm trước khi thêm các ca kiểm được giữ bên dưới.

Đã so sánh nhánh UniWork tại `a8855565d` với GenOffice tại `f16908081`. Trong hai gói `packages/doc2docx` và `packages/ppt2pptx`, toàn bộ khác biệt ở hai mốc này là **hai tệp kiểm thử không được nhập**. Không có khác biệt trong mã chạy của hai gói. Giữ cả chín SHA ở trạng thái **đã làm một phần**.

| SHA nguồn | Phần đã có | Phần chưa nhập |
| --- | --- | --- |
| `70ef73eee` | Đọc cấu trúc tệp và trích văn bản DOC | Phần kiểm thử của giai đoạn 1 trong `mutation.test.ts` |
| `d4820cb45` | Đọc định dạng DOC | Phần kiểm thử của giai đoạn 2 trong cùng tệp |
| `0599cce30` | Ghi DOCX từ mô hình tài liệu đã đọc | Phần kiểm thử của giai đoạn 3a |
| `b43d24c69` | Đọc và áp dụng kiểu định dạng | Phần kiểm thử của giai đoạn 3b |
| `97e9a596a` | Bố cục section và đầu/chân trang | Phần kiểm thử của giai đoạn 3c-1 |
| `6c03d87c4` | Bảng và thuộc tính ô, gồm các sửa lỗi đến sau | Phần kiểm thử của giai đoạn 3c-2 |
| `781c1d342` | Ảnh nằm trong dòng văn bản | Phần kiểm thử của giai đoạn 3c-3 |
| `e624321db` | Danh sách và trường tài liệu | Phần kiểm thử của giai đoạn 3c-4 |
| `fc3c52640` | Helper tạo PPT cho các bài kiểm thử | `hostile-ppt.test.ts`; SHA nguồn chỉ sửa test |

Trong 61 đường dẫn thuộc hai gói mà chín SHA đã sửa, 59 đường dẫn hiện diện có cùng Git blob với upstream; hai đường dẫn còn lại là hai bộ test ở trên. Các mục liên quan đến bộ chuyển trong manifest và lockfile gốc đã được đối chiếu riêng để giữ danh sách workspace và nhận diện UniWork. Có thể lặp lại phép đối chiếu gói bằng `git diff --name-status a8855565d f16908081 -- packages/doc2docx packages/ppt2pptx`.

Đã chạy 123 ca DOC và 22 ca PPT với tài liệu thông thường, cùng kiểm tra kiểu cho cả hai gói. Các kết quả này không thay thế hai bộ kiểm thử còn thiếu. Lượt quét tiếp theo vẫn liệt kê chín SHA trong `tests_only` khi phạm vi được rà chưa đổi; nếu mã của gói, gói đọc tệp compound dùng chung hoặc manifest gốc thay đổi ở một trong hai phía, SHA liên quan trở về `carry`.
