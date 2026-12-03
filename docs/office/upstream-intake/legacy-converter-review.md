# Chín commit chuyển tệp DOC/PPT cũ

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
