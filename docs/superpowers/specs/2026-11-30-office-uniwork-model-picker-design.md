# Bộ chọn model UniAI trong khung Office

- Ngày: 2026-11-30
- Trạng thái: đã duyệt trong chat. Rà lại lúc lập kế hoạch ngày 2026-11-30, ba chỗ khóa thêm ở mục 1 và 2.
- Nhánh: `feature/office-uniwork-model-picker`, tách từ `c141935db`. Ở lại nhánh này.
- Phạm vi: vẽ menu, logo, tên rút gọn, và gửi slug đầy đủ cùng effort trên mỗi lượt chat của khung Office.
- Ngoài phạm vi: danh sách Ask UNI, bộ viết tài liệu, gọi LiteLLM từ khung, parser cloud của app desktop, repo UniWork, worktree, issue UniAI. Không commit và không đẩy cho đến khi được bảo.

## 1. Đọc cloud và đưa xuống picker

`readCloudStatus` trong `web/modules/shared/ai/client.ts` vẫn đọc `uniwork_model`: chuỗi thì trim, thiếu hoặc sai kiểu thì `""`. Thêm hai mảng trên cùng object.

`uniwork_models`: thiếu hoặc không phải mảng thì `[]`. Giữ đúng thứ tự. Chỉ lấy phần tử là chuỗi, trim, bỏ chuỗi rỗng. Không đổi hoa thường. Slug trùng được giữ. Server đã lọc slug còn giá. Client không lọc lại.

`uniwork_efforts`: thiếu hoặc không phải mảng thì `[]`. Trim từng chuỗi. So đúng từng chữ, phân biệt hoa thường, với `low`, `medium`, `high`. `Low` bị bỏ. Giữ thứ tự server gửi. Bỏ giá trị lạ và bản trùng đứng sau.

Client không tự xóa hai mảng khi chat tắt. Server gửi `uniwork_model: ""` và `uniwork_efforts: []` trong trường hợp đó. Mảng model rỗng thì picker không mở menu.

`AiSettings` trong `packages/ai-provider/src/types.ts` thêm hai trường tùy chọn, chỉ để đọc, không lưu:

- `uniworkModels?: readonly string[]`
- `uniworkEfforts?: readonly ('low' | 'medium' | 'high')[]`

`settings()` trong `web/modules/shared/ai/web-ai.ts`, khi UniWork AI đang bật, copy từ cloud. Trường rỗng thì bỏ, cùng kiểu với `uniworkModel` hôm nay: có chữ mới gắn `uniworkModel`, mảng còn phần tử mới gắn `uniworkModels` hoặc `uniworkEfforts`. Khi AI tắt hoặc lần đọc cloud lỗi, bỏ cả ba. `setAiSettings` và `choose()` vẫn không lưu gì.

Parser cloud của app desktop không đổi. Desktop không có hai mảng, nên chip giữ một tên.

## 2. Chip, menu và logo

Menu chỉ xuất hiện khi `uniworkModels` có ít nhất một slug. Chip vẫn là một nút. Popover giữ vị trí, zoom và cách đóng hiện tại: Escape, bấm ra ngoài, bấm lại chip. Credit và chân trạng thái cloud nằm dưới cùng, dùng lại chữ và aria hiện có.

Khi có danh sách, phía trên credit là hai nhóm:

- Nhóm model là `radiogroup`, `aria-label` là `title` của ngôn ngữ hiện tại. Dòng là `button` với `role="radio"` và `aria-checked`. Dòng Tự động có `data-uniwork-model=""`. Mỗi dòng slug có `data-uniwork-model` bằng slug đầy đủ.
- Nhóm mức là `radiogroup` thứ hai, chỉ khi `uniworkEfforts` còn ít nhất một giá trị. `aria-label` của nhóm là nhãn mức đang chọn. Mỗi dòng có `data-uniwork-effort` bằng `low`, `medium` hoặc `high`.

Bấm một dòng thì chọn ngay. Popover giữ mở. Dòng có slug trùng slug đang chọn đều `aria-checked="true"`.

Tên ngắn là đoạn cuối không rỗng sau khi tách bằng `/` và trim từng đoạn. Slug không có `/` giữ nguyên sau trim. `openrouter/openai/gpt-6.2-sol` thành `gpt-6.2-sol`. Slug chỉ còn dấu `/`, hoặc không còn đoạn nào sau trim, thì tên ngắn là `""`.

Dòng Tự động đứng đầu. Nhãn là chữ Tự động của ngôn ngữ hiện tại. Khi tên ngắn của `uniworkModel` còn chữ, nhãn là chữ đó, một dấu cách, `·` (U+00B7), một dấu cách, rồi tên ngắn. Ví dụ tiếng Việt: `Tự động · gpt-6.2-sol`. Slug Tự động rỗng thì chỉ còn chữ Tự động. Các dòng sau hiện tên ngắn, đúng thứ tự mảng.

Chip hiện nhãn dòng model đang chọn. `aria-label` của chip là `title` và nhãn chip, phân cách bằng `: `. Khi nhóm mức đang hiện, thêm `, ` và nhãn mức. Ví dụ: `Model: Auto · gpt-6.2-sol, Low`.

Mặc định khi menu xuất hiện: model `""`, mức là `low` nếu còn, không thì `medium`, không thì `high`. Slug đã chọn biến mất khỏi mảng thì model về `""`. Mức đã chọn biến mất thì lấy lại mặc định đó. Lựa chọn còn hợp lệ thì giữ qua lần đọc settings sau.

Khi `uniworkModels` rỗng hoặc thiếu, popover giữ đúng hàng hiện tại: một dòng tên, credit, chân cloud. Chữ trên chip là nguyên `uniworkModel` đã trim, hoặc `UniWork AI` khi tên đó rỗng. Logo là dấu UniAI.

Bốn khóa mới trong `packages/ui/src/strings-ai-model-picker.ts`, đủ mọi ngôn ngữ file đang có, bên cạnh `title` và `needModel`:

| Ngôn ngữ | auto      | effortLow | effortMedium | effortHigh |
| -------- | --------- | --------- | ------------ | ---------- |
| vi       | Tự động   | Thấp      | Trung bình   | Cao        |
| en       | Auto      | Low       | Medium       | High       |
| zh       | 自动      | 低        | 中           | 高         |
| zh-TW    | 自動      | 低        | 中           | 高         |
| ja       | 自動      | 低        | 中           | 高         |
| ko       | 자동      | 낮음      | 보통         | 높음       |
| fr       | Auto      | Faible    | Moyen        | Élevé      |
| de       | Auto      | Niedrig   | Mittel       | Hoch       |
| es       | Auto      | Bajo      | Medio        | Alto       |
| pt       | Auto      | Baixo     | Médio        | Alto       |
| it       | Auto      | Basso     | Medio        | Alto       |
| pl       | Auto      | Niski     | Średni       | Wysoki     |
| cs       | Auto      | Nízká     | Střední      | Vysoká     |
| nl       | Auto      | Laag      | Gemiddeld    | Hoog       |
| ru       | Авто      | Низкий    | Средний      | Высокий    |
| th       | อัตโนมัติ | ต่ำ       | ปานกลาง      | สูง        |
| id       | Otomatis  | Rendah    | Sedang       | Tinggi     |
| ms       | Auto      | Rendah    | Sederhana    | Tinggi     |
| ar       | تلقائي    | منخفض     | متوسط        | مرتفع      |
| he       | אוטומטי   | נמוך      | בינוני       | גבוה       |
| hi       | स्वतः     | कम        | मध्यम        | उच्च       |

Logo nằm trong `packages/ui/src/provider-logos.tsx`, SVG nội tuyến. Không tải URL. Hai hàm thuần được export để test gọi thẳng:

- `uniworkModelShortName(slug: string): string`
- `uniworkModelFamily(slug: string): { family: 'claude' | 'openai' | 'gemini' | 'deepseek' | 'letter' | 'uniai'; letter?: string }`

`letter` có mặt khi `family` là `letter`, và là ký tự đầu đã đưa về chữ hoa. Slug rỗng cho ra `uniai` và không có `letter`.

Họ model: tách slug theo `/`, bỏ đoạn rỗng, bỏ token router so không phân biệt hoa thường và khớp đúng cả token: `openrouter`, `litellm`, `azure`, `bedrock`, `vertex`, `together`, `fireworks`, `groq`, `huggingface`, `cloudflare`, `replicate`. Duyệt token còn lại từ trái sang phải. Token viết thường khớp một họ thì dừng:

- bằng `anthropic`, hoặc bằng hay bắt đầu bằng `claude` → Claude
- bằng `openai`, hoặc bằng hay bắt đầu bằng `chatgpt` hay `gpt` → OpenAI
- bằng `google`, hoặc bằng hay bắt đầu bằng `gemini` → Gemini
- bằng `deepseek`, hoặc bắt đầu bằng `deepseek` → DeepSeek

Họ khác lấy ký tự đầu (một code point, `Array.from`) của token đầu tiên còn lại, rồi `toUpperCase()`. Hết token thì lấy ký tự đầu của tên ngắn cùng cách đó. Hết cả hai thì dùng dấu UniAI. `openrouter/groq` có tên ngắn `groq` và họ `letter` với `data-letter` `G`. `///` có tên ngắn `""` và họ `uniai`.

Khi `ProviderLogo` nhận prop `slug`, kể cả chuỗi rỗng, gốc logo có `data-family` một trong `claude`, `openai`, `gemini`, `deepseek`, `letter`, `uniai`. Họ `letter` có thêm `data-letter`. Chip và dòng Tự động truyền slug của `uniworkModel`. Dòng slug truyền slug của dòng đó. Gọi `ProviderLogo` không có prop `slug` thì giữ markup cũ: dấu UniAI, không thêm `data-family`.

Mỗi họ đã biết có một SVG riêng, màu cố định trong component, cùng ngoại lệ brand art với `UniAiMark`. Chữ cái dùng `currentColor`. CSS mới chỉ dùng token trong `packages/ui/src/tokens.css`. Nhóm là `.ai-model-options`. Mỗi dòng là `.ai-model-option`. Hai class này có mặt trong `ai-model-picker.css`, vì test hiện tại đối chiếu mọi class `ai-model*` với file đó. Dòng `aria-checked="true"` dùng nền `var(--hover)`. Trong `@media (pointer: coarse)`, nút hàng có `min-height: 44px` như nút chân popover.

## 3. Lựa chọn trong phiên và body lượt chat

Lựa chọn nằm trong state của picker và một biến trong `createWebAi`. Nó không vào `AiSettings`, không qua `setAiSettings`, không vào `localStorage`, không thành trường mới trên server.

`createWebAi` gắn setter cạnh bridge cloud, cùng lúc `installCloudStatusBridge()` chạy khi khung kích hoạt:

```ts
interface UniworkTurnChoice {
  model: string
  effort: 'low' | 'medium' | 'high' | null
}

window.uniworkTurnChoice?: {
  set(choice: UniworkTurnChoice | null): void
}
```

`model` là `""` cho Tự động, hoặc slug đầy đủ. `effort` là mức đang chọn khi mảng mức còn phần tử, và `null` khi mảng mức rỗng. Lần `createWebAi` sau ghi đè setter. Biến lựa chọn thuộc closure của lần gắn setter.

Picker gọi `set` khi menu đang hiện, lúc nhận settings và mỗi lần người dùng đổi. Unmount, hoặc settings về mảng model rỗng, thì `set(null)`. Không có setter thì lời gọi bỏ qua. Chip vẫn đổi trong phiên.

`uniworkChat` đọc cloud mới nhất rồi mới ghi body. Mảng model rỗng thì body đi nguyên. Mảng model còn slug thì:

- Chưa có lựa chọn, hoặc `model` đã lưu không còn trong mảng và cũng không phải `""`: ghi `model: ""`.
- `model` đã lưu là `""` hoặc còn trong mảng: ghi đúng giá trị đó.
- Mảng mức rỗng: bỏ trường `effort`.
- Mảng mức còn phần tử: ghi `effort` đã lưu nếu còn trong mảng, không thì mặc định `low`, rồi `medium`, rồi `high`.

Tên rút gọn không vào body. Body không phải object JSON thì đi nguyên, hàm không ném lỗi. Các trường khác của body giữ nguyên. Lần gửi lại sau 429 đi qua cùng chỗ này.

`uniworkWrite` chuyển nguyên body `{ kind, lang, input }`.

Khung chỉ có một chỗ gửi chat, `uniwork/chat/completions`, qua `uniworkChat`. Hai trường được gắn ở đó.

## 4. Test

Test dùng fixture. Không gọi API sống. Không chạy full suite. Chạy một lần lúc xong:

- `pnpm exec vitest run --root packages/ui packages/ui/tests/ai-model-picker-data.test.ts packages/ui/tests/ai-model-picker-s7.test.ts packages/ui/tests/ai-model-picker-uniwork.test.ts packages/ui/tests/ai-model-picker-zoom.test.ts`
- `pnpm exec vitest run --root web/modules web/modules/shared/ai/ai.test.ts`

Picker, danh sách rỗng hoặc thiếu, giữ các test hiện có: chip hiện nguyên `uniworkModel` hoặc `UniWork AI`, credit và chân cloud còn, Send không bị menu mới chặn, popover vẫn định vị đúng khi có zoom. Mỗi ngôn ngữ có đủ `title`, `needModel`, `auto`, `effortLow`, `effortMedium`, `effortHigh`.

Picker, khi có danh sách:

- Tên ngắn là đoạn cuối sau `/`. Dòng Tự động đứng đầu. Tiếng Anh `Auto · gpt-6.2-sol`. Tiếng Việt `Tự động · gpt-6.2-sol`.
- `data-family`: `openrouter/openai/gpt-6.2-sol` là `openai`, slug Claude là `claude`, slug Gemini là `gemini`, slug DeepSeek là `deepseek`, họ khác là `letter` với `data-letter` đúng ký tự. Token router bị bỏ.
- Nhóm mức chỉ có các giá trị hợp lệ, đúng thứ tự đã lọc. Mặc định `low`, rồi `medium`, rồi `high`.
- Chọn một slug thì chip hiện tên ngắn và setter nhận slug đầy đủ. Chọn Tự động thì setter nhận `model: ""`.
- Slug biến mất thì về Tự động. Mức biến mất thì về mặc định. Unmount hoặc danh sách về rỗng thì setter nhận `null`.
- Class `ai-model*` mới có trong `ai-model-picker.css`.

Client, trong `ai.test.ts`:

- `readCloudStatus`: thiếu hoặc sai kiểu thành `[]`. Chuỗi được trim. Chuỗi rỗng và phần tử không phải chuỗi bị bỏ. Effort lạ và bản trùng bị bỏ. Thứ tự giữ nguyên.
- `settings()` khi AI bật đưa hai mảng xuống khi chúng còn phần tử. AI tắt hoặc cloud lỗi thì không có `uniworkModel` và không có hai mảng.
- `uniworkChat` khi còn slug gắn `model` đầy đủ, hoặc `""` cho Tự động, và `effort` khi còn mức. Danh sách model rỗng thì body không có hai trường. Body hỏng đi nguyên.
- `uniworkWrite` giữ body `{ kind, lang, input }` dù lựa chọn đang có.
- `setAiSettings` vẫn không lưu lựa chọn.

## 5. File được sửa

- `packages/ai-provider/src/types.ts`
- `packages/ui/src/AiModelPicker.tsx`
- `packages/ui/src/provider-logos.tsx`
- `packages/ui/src/strings-ai-model-picker.ts`
- `packages/ui/src/ai-model-picker.css`
- `packages/ui/tests/ai-model-picker-data.test.ts` và các test picker cùng nhóm khi một assert cũ cần cập nhật
- `web/modules/shared/ai/client.ts`
- `web/modules/shared/ai/web-ai.ts`
- `web/modules/shared/ai/ai.test.ts`
