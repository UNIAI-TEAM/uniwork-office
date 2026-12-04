# Các snapshot gộp nhiều module

So với cây mã UniWork Office tại `c57219550`. Mỗi dòng là một commit GenOffice có thay đổi ở nhiều phần của sản phẩm.

**Khớp sau**: tệp giống hệt sau commit, kể cả quyền tệp hoặc việc xóa tệp. **Khớp trước**: tệp vẫn giống hệt trước commit. **Khác cả hai**: cần xem thay đổi riêng của UniWork hoặc commit đến sau. Số tệp không xác nhận một tính năng đã chạy được.

| Snapshot | Tệp thay đổi | Khớp sau | Khớp trước | Khác cả hai | Năm thư mục có nhiều thay đổi nhất |
| --- | ---: | ---: | ---: | ---: | --- |
| [1ca5e9adf](https://github.com/genspark-ai/genoffice/commit/1ca5e9adfc1807a158db19741eff825dba9ab757) | 165 | 25 | 24 | 116 | `apps/docs` (44), `apps/shell` (43), `apps/pdf` (23), `apps/sheets` (12), `e2e` (10) |
| [ab429d0e4](https://github.com/genspark-ai/genoffice/commit/ab429d0e4cf533a8457f8721650837c98592baa9) | 107 | 3 | 21 | 83 | `apps/sheets` (33), `apps/pdf` (28), `apps/shell` (12), `apps/slides` (9), `apps/docs` (7) |
| [aff3d20aa](https://github.com/genspark-ai/genoffice/commit/aff3d20aae749b64f87315093b26fd19e214c1d4) | 220 | 16 | 22 | 182 | `apps/docs` (83), `apps/shell` (32), `docs` (20), `e2e` (13), `packages/docx-engine` (12) |
| [4dc4b7b3f](https://github.com/genspark-ai/genoffice/commit/4dc4b7b3fc3e1b1da5089e652b49a4b4506a9e23) | 169 | 13 | 16 | 140 | `apps/docs` (82), `apps/sheets` (15), `packages/docx-engine` (15), `apps/shell` (9), `apps/pdf` (8) |
| [2cd8d48e3](https://github.com/genspark-ai/genoffice/commit/2cd8d48e387827e7b9a1688b56253aad93f3992a) | 238 | 13 | 24 | 201 | `apps/docs` (77), `apps/slides` (35), `apps/sheets` (33), `apps/html` (22), `apps/shell` (19) |
| [58dfd0b5b](https://github.com/genspark-ai/genoffice/commit/58dfd0b5b5eb3710efac0029b0452c61dba69035) | 705 | 335 | 47 | 323 | `packages/docx-engine` (285), `apps/docs` (118), `apps/shell` (52), `skills` (42), `apps/sheets` (35) |
| [c8bfff60a](https://github.com/genspark-ai/genoffice/commit/c8bfff60a3ba6c8e553c1f3e71f888ba24626c56) | 310 | 11 | 45 | 254 | `apps/docs` (77), `apps/shell` (56), `apps/sheets` (37), `apps/slides` (34), `docs` (22) |
| [36a509e8f](https://github.com/genspark-ai/genoffice/commit/36a509e8fc16ace85ed7afa3c37acb7b9c441ad1) | 921 | 497 | 24 | 400 | `apps/docs` (511), `packages/docx-engine` (182), `apps/sheets` (55), `packages/font-metrics` (50), `apps/slides` (29) |
| [1a0fcec97](https://github.com/genspark-ai/genoffice/commit/1a0fcec971c714d11777cbd5c68da1c933572d14) | 276 | 100 | 3 | 173 | `apps/docs` (122), `packages/docx-engine` (50), `packages/doc2docx` (43), `apps/slides` (29), `apps/shell` (7) |
| [4b55db9ed](https://github.com/genspark-ai/genoffice/commit/4b55db9ed1994575a695160ffc6cfd0bfc866211) | 340 | 120 | 16 | 204 | `apps/docs` (166), `packages/docx-engine` (52), `apps/slides` (35), `packages/doc2docx` (26), `apps/sheets` (18) |
| [ac19c5411](https://github.com/genspark-ai/genoffice/commit/ac19c54111849d9d8fb2c508223a0389b805c247) | 588 | 343 | 37 | 208 | `apps/docs` (188), `packages/docx-engine` (120), `apps/slides` (78), `packages/font-metrics` (37), `apps/shell` (19) |
| [a10ba6203](https://github.com/genspark-ai/genoffice/commit/a10ba62030570fc4350735161209fb3e7d5881db) | 836 | 12 | 535 | 289 | `apps/docs` (484), `packages/docx-engine` (100), `e2e` (98), `apps/sheets` (34), `apps/slides` (31) |
| [c57dc1a2a](https://github.com/genspark-ai/genoffice/commit/c57dc1a2a20a2af38cdaeedb536d86960d7eb382) | 728 | 3 | 301 | 424 | `apps/docs` (411), `e2e` (103), `packages/docx-engine` (93), `apps/shell` (36), `apps/sheets` (24) |

[Tra theo từng đường dẫn](snapshot-paths.jsonl) · [Trạng thái xử lý từng commit](integration-status.md). Các snapshot có thể sửa cùng một tệp nhiều lần.
