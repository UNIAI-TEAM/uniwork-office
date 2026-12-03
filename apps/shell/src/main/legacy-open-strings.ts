import { createI18n, defineStrings } from '@genoffice/i18n'

/**
 * Copy of the legacy .doc/.xls/.ppt open flow (progress box and typed error
 * notices, legacy-open.ts). zh defines the key set; every other language must
 * cover it. `{name}` is the file name, `{ext}` the legacy extension.
 */
const legacyOpenStrings = defineStrings({
  zh: {
    legacyImportConvert: '转换并打开',
    legacyImportSkipConfirm: '下次直接转换，不再提示',
    legacyPptDetail:
      'UniWork Office 编辑的是 .pptx，不是 PowerPoint 97-2003 演示文稿。幻灯片、文字、形状、图片、表格和背景会保留；备注、动画、切换效果和超链接暂不保留。原文件不会被改动，转换出的 .pptx 是一个独立副本，之后的保存都写入它。',
    legacyDocDetail:
      'UniWork Office 只编辑 .docx，不编辑 Word 97-2003 旧版 .doc。正文、标题、列表、表格和图片会转换过来；脚注、批注和文本框不会完整保留。原文件不会被修改，转换出的 .docx 是一份独立副本，之后的保存都写入它。',
    legacyHwpDetail:
      'UniWork Office 只编辑 .docx，不编辑 HWP。正文、表格、图片、页眉和页脚会转换过来；公式、脚注和嵌入对象不会转换，自动编号会变成普通文本。原文件不会被修改，转换出的 .docx 是一份独立副本，之后的保存都写入它。',
    legacyConvertingMsg: '正在转换“{name}”…',
    legacyConvertingDetail: '正在把旧版 Office 文件转换为可编辑的新格式，原文件不会被修改。',
    legacyOdfDetail: '正在把 OpenDocument 文件转换为可编辑的新格式，原文件不会被修改。',
    legacyEncrypted: '“{name}”设置了密码，无法转换。请先在原应用中取消密码后再打开。',
    legacyCorrupt:
      '“{name}”已损坏，或不是有效的 {ext} 文件，无法打开。请尝试使用原文件或备份副本。',
    legacyTimeout: '转换“{name}”耗时过长，已停止。请重试，或改用较小的副本。',
    legacyFailed: '无法转换“{name}”。',
    legacyMissing: '无法打开“{name}”：此安装缺少文件转换组件。请重新安装应用。',
    legacyXlsValuesOnly:
      '“{name}”仅以数值打开：因缺少转换组件，公式、图表和部分格式不会保留。重新安装应用即可恢复。',
    legacyOdfSimplified:
      '“{name}”已使用简化转换方式打开，排版可能与原件略有差异。重新安装应用即可恢复完整转换。',
    legacyOdfDropped: '“{name}”中有部分内容未能完整保留：{items}。重新安装应用即可恢复完整转换。',
    legacyOdfListSep: '、',
    legacyOdfDropFootnotes: '脚注（{count}）',
    legacyOdfDropComments: '批注（{count}）',
    legacyOdfDropTextboxesFlattened: '文本框（{count}，已转为纯文本）',
    legacyOdfDropShapes: '图形（{count}）',
    legacyOdfDropImages: '图片（{count}）',
    legacyOdfDropObjects: '嵌入对象（{count}）',
    legacyOdfDropTables: '表格（{count}）',
    legacyOdfDropNestedTables: '嵌套表格（{count}）',
    legacyOdfDropNotes: '演讲者备注（{count}）',
    legacyOdfDropFramesWithoutGeometry: '未定位的图文框（{count}）',
    legacyOdfDropStaleIndexes: '目录与索引（{count}）',
    legacyOdfDropUnhandledBlocks: '不支持的段落块（{count}）',
    legacyOdfDropHeadersFooters: '页眉与页脚（{count}）',
    legacyOdfDropTrackedChanges: '修订记录（{count}）',
    legacyOdfDropOther: '其他项目（{count}）',
  } satisfies Record<string, string>,
  en: {
    legacyImportConvert: 'Convert and open',
    legacyImportSkipConfirm: 'Convert without asking next time',
    legacyPptDetail:
      'UniWork Office edits .pptx, not PowerPoint 97-2003 presentations. Slides, text, shapes, pictures, tables and backgrounds carry over; speaker notes, animations, transitions and hyperlinks are not preserved yet. The original file is never changed; the converted .pptx is a separate copy that later saves write to.',
    legacyDocDetail:
      'UniWork Office edits .docx, not Word 97-2003 documents. Body text, headings, lists, tables and images carry over; footnotes, comments and text boxes are not fully preserved. The original file is never changed; the converted .docx is a separate copy that later saves write to.',
    legacyHwpDetail:
      'UniWork Office edits .docx, not HWP. Body text, tables, images, headers and footers carry over; equations, footnotes and embedded objects are not converted, and automatic numbering becomes plain text. The original file is never changed; the converted .docx is a separate copy that later saves write to.',
    legacyConvertingMsg: 'Converting “{name}”…',
    legacyConvertingDetail:
      'The older Office file is being converted so you can edit it here. The original file is not changed.',
    legacyOdfDetail:
      'The OpenDocument file is being converted so you can edit it here. The original file is not changed.',
    legacyEncrypted:
      '“{name}” is password-protected, so it can’t be converted. Remove the password in the app that created it, then open it again.',
    legacyCorrupt:
      '“{name}” is damaged or isn’t a valid {ext} file, so it can’t be opened. Try the original file or a backup copy.',
    legacyTimeout:
      'Converting “{name}” took too long and was stopped. Try again, or open a smaller copy.',
    legacyFailed: '“{name}” couldn’t be converted.',
    legacyMissing:
      '“{name}” can’t be opened because the converter is missing from this installation. Reinstall the app to fix this.',
    legacyXlsValuesOnly:
      '“{name}” was opened with values only: formulas, charts and some formatting are not kept because the converter is missing. Reinstall the app to restore them.',
    legacyOdfSimplified:
      '“{name}” was opened with a simpler converter, so the layout may differ from the original. To convert it in full, reinstall the app and open the file again.',
    legacyOdfDropped:
      'Some parts of “{name}” could not be carried over: {items}. To convert it in full, reinstall the app and open the file again.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'footnotes ({count})',
    legacyOdfDropComments: 'comments ({count})',
    legacyOdfDropTextboxesFlattened: 'text boxes ({count}, kept as plain text)',
    legacyOdfDropShapes: 'shapes ({count})',
    legacyOdfDropImages: 'images ({count})',
    legacyOdfDropObjects: 'embedded objects ({count})',
    legacyOdfDropTables: 'tables ({count})',
    legacyOdfDropNestedTables: 'nested tables ({count})',
    legacyOdfDropNotes: 'speaker notes ({count})',
    legacyOdfDropFramesWithoutGeometry: 'slide objects without a position ({count})',
    legacyOdfDropStaleIndexes: 'tables of contents and indexes ({count})',
    legacyOdfDropUnhandledBlocks: 'unsupported content ({count})',
    legacyOdfDropHeadersFooters: 'headers and footers ({count})',
    legacyOdfDropTrackedChanges: 'tracked changes ({count})',
    legacyOdfDropOther: 'other items ({count})',
  },
  hu: {
    legacyImportConvert: 'Átalakítás és megnyitás',
    legacyImportSkipConfirm: 'Átalakítás a jövőben kérdés nélkül',
    legacyPptDetail:
      'A UniWork Office a bemutatót szerkeszthető szövegdobozokként építi újra, az eredeti diasorrendben és -méretben; az alakzatok geometriája, a képek és a szövegformázás egyelőre nem kerül át. Az eredeti fájl soha nem módosul; a konvertált .pptx külön másolat, amelybe a későbbi mentések íródnak.',
    legacyDocDetail:
      'A UniWork Office .docx fájlokat szerkeszt, Word 97-2003 dokumentumokat nem. A szövegtörzs, a címsorok, a listák, a táblázatok és a képek átmennek; a lábjegyzetek, a megjegyzések és a szövegdobozok nem maradnak meg teljesen. Az eredeti fájl sosem változik; az átalakított .docx egy külön példány, amelybe a későbbi mentések kerülnek.',
    legacyHwpDetail:
      'A UniWork Office .docx fájlokat szerkeszt, HWP-t nem. A szövegtörzs, a táblázatok, a képek, az élőfejek és az élőlábak átmennek; az egyenletek, a lábjegyzetek és a beágyazott objektumok nem alakulnak át, az automatikus számozás pedig egyszerű szöveggé válik. Az eredeti fájl sosem változik; az átalakított .docx egy külön példány, amelybe a későbbi mentések kerülnek.',
    legacyConvertingMsg: '„{name}” átalakítása…',
    legacyConvertingDetail:
      'A régi Office-fájlt szerkeszthető formátumra alakítjuk. Az eredeti fájl nem változik.',
    legacyOdfDetail:
      'Az OpenDocument-fájlt szerkeszthető formátumra alakítjuk. Az eredeti fájl nem változik.',
    legacyEncrypted:
      '„{name}” jelszóval védett, ezért nem alakítható át. Távolítsa el a jelszót az eredeti alkalmazásban, majd nyissa meg újra.',
    legacyCorrupt:
      '„{name}” sérült, vagy nem érvényes {ext} fájl. Próbálja megnyitni az eredetit vagy egy biztonsági másolatot.',
    legacyTimeout:
      '„{name}” átalakítása túl sokáig tartott és leállt. Próbálja újra, vagy nyisson meg egy kisebb példányt.',
    legacyFailed: '„{name}” átalakítása nem sikerült.',
    legacyMissing:
      '„{name}” nem nyitható meg, mert hiányzik az átalakító. Telepítse újra az alkalmazást.',
    legacyXlsValuesOnly:
      '„{name}” csak az értékekkel nyílt meg. Az átalakító hiánya miatt a képletek, diagramok és bizonyos formázások kimaradtak. A teljes importáláshoz telepítse újra az alkalmazást.',
    legacyOdfSimplified:
      '„{name}” egyszerűsített átalakítóval nyílt meg, ezért az elrendezés eltérhet az eredetitől. A teljes átalakításhoz telepítse újra az alkalmazást, és nyissa meg újra a fájlt.',
    legacyOdfDropped:
      '„{name}” egyes részeit nem sikerült átvenni: {items}. A teljes átalakításhoz telepítse újra az alkalmazást, és nyissa meg újra a fájlt.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'lábjegyzetek ({count})',
    legacyOdfDropComments: 'megjegyzések ({count})',
    legacyOdfDropTextboxesFlattened: 'szövegdobozok ({count}, egyszerű szövegként megőrizve)',
    legacyOdfDropShapes: 'alakzatok ({count})',
    legacyOdfDropImages: 'képek ({count})',
    legacyOdfDropObjects: 'beágyazott objektumok ({count})',
    legacyOdfDropTables: 'táblázatok ({count})',
    legacyOdfDropNestedTables: 'beágyazott táblázatok ({count})',
    legacyOdfDropNotes: 'előadói jegyzetek ({count})',
    legacyOdfDropFramesWithoutGeometry: 'pozíció nélküli diaobjektumok ({count})',
    legacyOdfDropStaleIndexes: 'tartalomjegyzékek és mutatók ({count})',
    legacyOdfDropUnhandledBlocks: 'nem támogatott tartalmak ({count})',
    legacyOdfDropHeadersFooters: 'élőfejek és élőlábak ({count})',
    legacyOdfDropTrackedChanges: 'követett módosítások ({count})',
    legacyOdfDropOther: 'egyéb elemek ({count})',
  },
  vi: {
    legacyImportConvert: 'Chuyển đổi và mở',
    legacyImportSkipConfirm: 'Lần sau chuyển đổi ngay, không hỏi lại',
    legacyPptDetail:
      'UniWork Office chỉnh sửa .pptx, không phải bản trình bày PowerPoint 97-2003. Slide, văn bản, hình khối, hình ảnh, bảng và nền được giữ lại; ghi chú, hoạt ảnh, hiệu ứng chuyển tiếp và siêu liên kết chưa được giữ lại. Tệp gốc không bị thay đổi; tệp .pptx đã chuyển đổi là bản sao riêng mà các lần lưu sau ghi vào.',
    legacyDocDetail:
      'UniWork Office chỉnh sửa .docx chứ không chỉnh sửa tài liệu Word 97-2003 (.doc). Nội dung, tiêu đề, danh sách, bảng và hình ảnh được chuyển đổi; chú thích cuối trang, bình luận và hộp văn bản không được giữ đầy đủ. Tệp gốc không bao giờ bị sửa; bản .docx sau chuyển đổi là một bản sao độc lập để tiếp tục chỉnh sửa và lưu.',
    legacyHwpDetail:
      'UniWork Office chỉnh sửa .docx chứ không chỉnh sửa HWP. Nội dung, bảng, hình ảnh, đầu trang và chân trang được chuyển đổi; công thức, chú thích cuối trang và đối tượng nhúng không được chuyển đổi, còn đánh số tự động trở thành văn bản thường. Tệp gốc không bao giờ bị sửa; bản .docx sau chuyển đổi là một bản sao độc lập để tiếp tục chỉnh sửa và lưu.',
    legacyConvertingMsg: 'Đang chuyển đổi “{name}”…',
    legacyConvertingDetail:
      'Tệp Office đời cũ đang được chuyển đổi để bạn chỉnh sửa tại đây. Tệp gốc không bị thay đổi.',
    legacyOdfDetail:
      'Tệp OpenDocument đang được chuyển đổi để bạn chỉnh sửa tại đây. Tệp gốc không bị thay đổi.',
    legacyEncrypted:
      '“{name}” được bảo vệ bằng mật khẩu nên không thể chuyển đổi. Hãy gỡ mật khẩu trong ứng dụng đã tạo tệp rồi mở lại.',
    legacyCorrupt:
      '“{name}” bị hỏng hoặc không phải tệp {ext} hợp lệ nên không thể mở. Hãy thử tệp gốc hoặc một bản sao lưu.',
    legacyTimeout:
      'Chuyển đổi “{name}” mất quá nhiều thời gian và đã bị dừng. Hãy thử lại hoặc mở một bản nhỏ hơn.',
    legacyFailed: 'Không thể chuyển đổi “{name}”.',
    legacyMissing:
      'Không thể mở “{name}” vì bản cài đặt này thiếu bộ chuyển đổi. Hãy cài đặt lại ứng dụng.',
    legacyXlsValuesOnly:
      '“{name}” được mở chỉ với giá trị: công thức, biểu đồ và một số định dạng không được giữ lại vì thiếu bộ chuyển đổi. Hãy cài đặt lại ứng dụng để khôi phục chúng.',
    legacyOdfSimplified:
      '“{name}” được mở bằng bộ chuyển đổi đơn giản hơn nên bố cục có thể khác so với bản gốc. Để chuyển đổi đầy đủ, hãy cài đặt lại ứng dụng rồi mở lại tệp.',
    legacyOdfDropped:
      'Một số phần của “{name}” không thể giữ nguyên khi chuyển đổi: {items}. Để chuyển đổi đầy đủ, hãy cài đặt lại ứng dụng rồi mở lại tệp.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'chú thích cuối trang ({count})',
    legacyOdfDropComments: 'nhận xét ({count})',
    legacyOdfDropTextboxesFlattened: 'hộp văn bản ({count}, giữ lại dạng văn bản thuần)',
    legacyOdfDropShapes: 'hình dạng ({count})',
    legacyOdfDropImages: 'hình ảnh ({count})',
    legacyOdfDropObjects: 'đối tượng nhúng ({count})',
    legacyOdfDropTables: 'bảng ({count})',
    legacyOdfDropNestedTables: 'bảng lồng nhau ({count})',
    legacyOdfDropNotes: 'ghi chú diễn giả ({count})',
    legacyOdfDropFramesWithoutGeometry: 'đối tượng trên trang chiếu không có vị trí ({count})',
    legacyOdfDropStaleIndexes: 'mục lục và chỉ mục ({count})',
    legacyOdfDropUnhandledBlocks: 'nội dung chưa được hỗ trợ ({count})',
    legacyOdfDropHeadersFooters: 'đầu trang và chân trang ({count})',
    legacyOdfDropTrackedChanges: 'thay đổi được theo dõi ({count})',
    legacyOdfDropOther: 'mục khác ({count})',
  },
  ja: {
    legacyImportConvert: '変換して開く',
    legacyImportSkipConfirm: '次回から確認せずに変換する',
    legacyPptDetail:
      'UniWork Office が編集するのは .pptx で、PowerPoint 97-2003 プレゼンテーションではありません。スライド、テキスト、図形、画像、表、背景は引き継がれます。ノート、アニメーション、画面切り替え、ハイパーリンクはまだ反映されません。元のファイルは変更されず、変換された .pptx はそれ以降の保存先となる独立したコピーです。',
    legacyDocDetail:
      'UniWork Office は Word 97-2003 形式（.doc）ではなく .docx を編集します。本文・見出し・リスト・表・画像は変換されますが、脚注・コメント・テキストボックスは完全には保持されません。元のファイルは変更されず、変換後の .docx は独立したコピーとして以後の保存先になります。',
    legacyHwpDetail:
      'UniWork Office は HWP ではなく .docx を編集します。本文・表・画像・ヘッダー・フッターは変換されますが、数式・脚注・埋め込みオブジェクトは変換されず、自動番号は通常のテキストになります。元のファイルは変更されず、変換後の .docx は独立したコピーとして以後の保存先になります。',
    legacyConvertingMsg: '「{name}」を変換しています…',
    legacyConvertingDetail:
      '古い形式の Office ファイルを編集できる形式に変換しています。元のファイルは変更されません。',
    legacyOdfDetail:
      'OpenDocument ファイルを編集できる形式に変換しています。元のファイルは変更されません。',
    legacyEncrypted:
      '「{name}」はパスワードで保護されているため変換できません。作成したアプリでパスワードを解除してから開き直してください。',
    legacyCorrupt:
      '「{name}」は破損しているか、有効な {ext} ファイルではないため開けません。元のファイルまたはバックアップのコピーをお試しください。',
    legacyTimeout:
      '「{name}」の変換に時間がかかりすぎたため中止しました。もう一度お試しいただくか、小さなコピーを開いてください。',
    legacyFailed: '「{name}」を変換できませんでした。',
    legacyMissing:
      '変換コンポーネントがこのインストールに含まれていないため、「{name}」を開けません。アプリを再インストールしてください。',
    legacyXlsValuesOnly:
      '「{name}」は値のみで開きました。変換コンポーネントがないため、数式・グラフ・一部の書式は保持されません。アプリを再インストールすると復元されます。',
    legacyOdfSimplified:
      '「{name}」は簡易変換で開いたため、元のレイアウトと異なる場合があります。アプリを再インストールすると通常の変換に戻ります。',
    legacyOdfDropped:
      '「{name}」の一部の要素は引き継げませんでした：{items}。アプリを再インストールすると通常の変換に戻ります。',
    legacyOdfListSep: '、',
    legacyOdfDropFootnotes: '脚注（{count}）',
    legacyOdfDropComments: 'コメント（{count}）',
    legacyOdfDropTextboxesFlattened: 'テキストボックス（{count}、テキストとして表示）',
    legacyOdfDropShapes: '図形（{count}）',
    legacyOdfDropImages: '画像（{count}）',
    legacyOdfDropObjects: '埋め込みオブジェクト（{count}）',
    legacyOdfDropTables: '表（{count}）',
    legacyOdfDropNestedTables: '入れ子の表（{count}）',
    legacyOdfDropNotes: '発表者ノート（{count}）',
    legacyOdfDropFramesWithoutGeometry: '位置未指定のフレーム（{count}）',
    legacyOdfDropStaleIndexes: '目次・索引（{count}）',
    legacyOdfDropUnhandledBlocks: '未対応のブロック（{count}）',
    legacyOdfDropHeadersFooters: 'ヘッダー・フッター（{count}）',
    legacyOdfDropTrackedChanges: '変更履歴（{count}）',
    legacyOdfDropOther: 'その他の項目（{count}）',
  },
  ko: {
    legacyImportConvert: '변환 후 열기',
    legacyImportSkipConfirm: '다음부터 묻지 않고 변환',
    legacyPptDetail:
      'UniWork Office는 PowerPoint 97-2003 프레젠테이션이 아닌 .pptx를 편집합니다. 슬라이드, 텍스트, 도형, 그림, 표, 배경은 그대로 옮겨집니다. 발표자 노트, 애니메이션, 전환 효과, 하이퍼링크는 아직 옮겨지지 않습니다. 원본 파일은 변경되지 않으며, 변환된 .pptx는 이후 저장이 기록되는 별도의 사본입니다.',
    legacyDocDetail:
      'UniWork Office은 Word 97-2003(.doc) 문서가 아니라 .docx를 편집합니다. 본문, 제목, 목록, 표, 이미지는 변환되지만 각주, 메모, 텍스트 상자는 완전히 유지되지 않습니다. 원본 파일은 변경되지 않으며, 변환된 .docx는 이후 저장이 기록되는 독립적인 사본입니다.',
    legacyHwpDetail:
      'UniWork Office은 HWP가 아니라 .docx를 편집합니다. 본문, 표, 그림, 머리말, 꼬리말은 변환되지만 수식, 각주, 삽입 개체는 변환되지 않으며 자동 번호는 일반 텍스트로 바뀝니다. 원본 파일은 변경되지 않으며, 변환된 .docx는 이후 저장이 기록되는 독립적인 사본입니다.',
    legacyConvertingMsg: '“{name}” 변환 중…',
    legacyConvertingDetail:
      '이전 형식의 Office 파일을 편집할 수 있도록 변환하고 있습니다. 원본 파일은 변경되지 않습니다.',
    legacyOdfDetail:
      'OpenDocument 파일을 편집할 수 있도록 변환하고 있습니다. 원본 파일은 변경되지 않습니다.',
    legacyEncrypted:
      '“{name}” 파일은 암호로 보호되어 있어 변환할 수 없습니다. 만든 앱에서 암호를 해제한 뒤 다시 여세요.',
    legacyCorrupt:
      '“{name}” 파일이 손상되었거나 올바른 {ext} 파일이 아니어서 열 수 없습니다. 원본 파일이나 백업 사본을 사용해 보세요.',
    legacyTimeout:
      '“{name}” 변환이 너무 오래 걸려 중단되었습니다. 다시 시도하거나 더 작은 사본을 여세요.',
    legacyFailed: '“{name}” 파일을 변환할 수 없습니다.',
    legacyMissing: '이 설치에 변환기가 없어 “{name}” 파일을 열 수 없습니다. 앱을 다시 설치하세요.',
    legacyXlsValuesOnly:
      '“{name}” 파일을 값만으로 열었습니다. 변환기가 없어 수식, 차트 및 일부 서식은 유지되지 않습니다. 앱을 다시 설치하면 복원됩니다.',
    legacyOdfSimplified:
      '“{name}” 파일을 간소화된 변환기로 열어 레이아웃이 원본과 다를 수 있습니다. 앱을 다시 설치하면 전체 변환이 복원됩니다.',
    legacyOdfDropped:
      '“{name}” 파일의 일부 항목을 가져오지 못했습니다: {items}. 앱을 다시 설치하면 전체 변환이 복원됩니다.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: '각주({count})',
    legacyOdfDropComments: '메모({count})',
    legacyOdfDropTextboxesFlattened: '텍스트 상자({count}, 일반 텍스트로 표시됨)',
    legacyOdfDropShapes: '도형({count})',
    legacyOdfDropImages: '이미지({count})',
    legacyOdfDropObjects: '포함된 개체({count})',
    legacyOdfDropTables: '표({count})',
    legacyOdfDropNestedTables: '중첩 표({count})',
    legacyOdfDropNotes: '발표자 노트({count})',
    legacyOdfDropFramesWithoutGeometry: '위치가 지정되지 않은 프레임({count})',
    legacyOdfDropStaleIndexes: '색인({count})',
    legacyOdfDropUnhandledBlocks: '지원되지 않는 블록({count})',
    legacyOdfDropHeadersFooters: '머리글 및 바닥글({count})',
    legacyOdfDropTrackedChanges: '변경 내용 추적({count})',
    legacyOdfDropOther: '기타 항목({count})',
  },
  fr: {
    legacyImportConvert: 'Convertir et ouvrir',
    legacyImportSkipConfirm: 'La prochaine fois, convertir sans demander',
    legacyPptDetail:
      'UniWork Office modifie les .pptx, pas les présentations PowerPoint 97-2003. Les diapositives, le texte, les formes, les images, les tableaux et les arrière-plans sont conservés ; les notes, les animations, les transitions et les liens hypertexte ne le sont pas encore. Le fichier d’origine n’est jamais modifié ; le .pptx converti est une copie distincte sur laquelle les enregistrements suivants écrivent.',
    legacyDocDetail:
      'UniWork Office modifie des .docx, pas de documents Word 97-2003 (.doc). Le texte, les titres, les listes, les tableaux et les images sont convertis ; les notes de bas de page, les commentaires et les zones de texte ne sont pas entièrement conservés. Le fichier d’origine n’est jamais modifié ; le .docx converti est une copie distincte où s’effectuent les enregistrements suivants.',
    legacyHwpDetail:
      'UniWork Office modifie des .docx, pas des fichiers HWP. Le texte, les tableaux, les images, les en-têtes et les pieds de page sont convertis ; les équations, les notes de bas de page et les objets incorporés ne le sont pas, et la numérotation automatique devient du texte simple. Le fichier d’origine n’est jamais modifié ; le .docx converti est une copie distincte où s’effectuent les enregistrements suivants.',
    legacyConvertingMsg: 'Conversion de « {name} »…',
    legacyConvertingDetail:
      'Ce fichier Office ancien format est converti pour pouvoir être modifié ici. Le fichier d’origine n’est pas modifié.',
    legacyOdfDetail:
      'Ce fichier OpenDocument est converti pour pouvoir être modifié ici. Le fichier d’origine n’est pas modifié.',
    legacyEncrypted:
      '« {name} » est protégé par mot de passe et ne peut pas être converti. Supprimez le mot de passe dans l’application d’origine, puis rouvrez-le.',
    legacyCorrupt:
      '« {name} » est endommagé ou n’est pas un fichier {ext} valide ; il ne peut pas être ouvert. Essayez le fichier d’origine ou une copie de sauvegarde.',
    legacyTimeout:
      'La conversion de « {name} » a pris trop de temps et a été arrêtée. Réessayez ou ouvrez une copie plus petite.',
    legacyFailed: '« {name} » n’a pas pu être converti.',
    legacyMissing:
      '« {name} » ne peut pas être ouvert : le convertisseur est absent de cette installation. Réinstallez l’application.',
    legacyXlsValuesOnly:
      '« {name} » a été ouvert avec les valeurs uniquement : les formules, graphiques et une partie de la mise en forme ne sont pas conservés, faute de convertisseur. Réinstallez l’application pour les rétablir.',
    legacyOdfSimplified:
      '« {name} » a été ouvert avec un convertisseur simplifié ; la mise en page peut différer de l’original. Réinstallez l’application pour rétablir la conversion complète.',
    legacyOdfDropped:
      'Certains éléments de « {name} » n’ont pas pu être repris : {items}. Réinstallez l’application pour rétablir la conversion complète.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'notes de bas de page ({count})',
    legacyOdfDropComments: 'commentaires ({count})',
    legacyOdfDropTextboxesFlattened: 'zones de texte ({count}, affichées en texte brut)',
    legacyOdfDropShapes: 'formes ({count})',
    legacyOdfDropImages: 'images ({count})',
    legacyOdfDropObjects: 'objets incorporés ({count})',
    legacyOdfDropTables: 'tableaux ({count})',
    legacyOdfDropNestedTables: 'tableaux imbriqués ({count})',
    legacyOdfDropNotes: 'notes du présentateur ({count})',
    legacyOdfDropFramesWithoutGeometry: 'cadres sans position ({count})',
    legacyOdfDropStaleIndexes: 'index ({count})',
    legacyOdfDropUnhandledBlocks: 'blocs non pris en charge ({count})',
    legacyOdfDropHeadersFooters: 'en-têtes et pieds de page ({count})',
    legacyOdfDropTrackedChanges: 'modifications suivies ({count})',
    legacyOdfDropOther: 'autres éléments ({count})',
  },
  de: {
    legacyImportConvert: 'Konvertieren und öffnen',
    legacyImportSkipConfirm: 'Nächstes Mal ohne Nachfrage konvertieren',
    legacyPptDetail:
      'UniWork Office bearbeitet .pptx, keine PowerPoint 97-2003-Präsentationen. Folien, Text, Formen, Bilder, Tabellen und Hintergründe werden übernommen; Notizen, Animationen, Übergänge und Hyperlinks werden noch nicht übernommen. Die Originaldatei wird nie verändert; die konvertierte .pptx ist eine separate Kopie, in die spätere Speicherungen schreiben.',
    legacyDocDetail:
      'UniWork Office bearbeitet .docx, nicht Word 97-2003-Dokumente (.doc). Text, Überschriften, Listen, Tabellen und Bilder werden übernommen; Fußnoten, Kommentare und Textfelder werden nicht vollständig bewahrt. Die Originaldatei bleibt unverändert; die konvertierte .docx-Kopie ist eigenständig, und spätere Speicherungen landen in ihr.',
    legacyHwpDetail:
      'UniWork Office bearbeitet .docx, nicht HWP. Text, Tabellen, Bilder sowie Kopf- und Fußzeilen werden übernommen; Formeln, Fußnoten und eingebettete Objekte werden nicht konvertiert, und automatische Nummerierung wird zu normalem Text. Die Originaldatei bleibt unverändert; die konvertierte .docx-Kopie ist eigenständig, und spätere Speicherungen landen in ihr.',
    legacyConvertingMsg: '„{name}“ wird konvertiert…',
    legacyConvertingDetail:
      'Die ältere Office-Datei wird konvertiert, damit Sie sie hier bearbeiten können. Die Originaldatei bleibt unverändert.',
    legacyOdfDetail:
      'Die OpenDocument-Datei wird konvertiert, damit Sie sie hier bearbeiten können. Die Originaldatei bleibt unverändert.',
    legacyEncrypted:
      '„{name}“ ist passwortgeschützt und kann nicht konvertiert werden. Entfernen Sie das Passwort in der erstellenden App und öffnen Sie die Datei erneut.',
    legacyCorrupt:
      '„{name}“ ist beschädigt oder keine gültige {ext}-Datei und kann nicht geöffnet werden. Versuchen Sie es mit der Originaldatei oder einer Sicherungskopie.',
    legacyTimeout:
      'Die Konvertierung von „{name}“ dauerte zu lange und wurde abgebrochen. Versuchen Sie es erneut oder öffnen Sie eine kleinere Kopie.',
    legacyFailed: '„{name}“ konnte nicht konvertiert werden.',
    legacyMissing:
      '„{name}“ kann nicht geöffnet werden, weil der Konverter in dieser Installation fehlt. Installieren Sie die App neu.',
    legacyXlsValuesOnly:
      '„{name}“ wurde nur mit Werten geöffnet: Formeln, Diagramme und ein Teil der Formatierung bleiben ohne Konverter nicht erhalten. Installieren Sie die App neu, um sie wiederherzustellen.',
    legacyOdfSimplified:
      '„{name}“ wurde mit einem vereinfachten Konverter geöffnet, daher kann das Layout vom Original abweichen. Installieren Sie die App neu, um die vollständige Konvertierung wiederherzustellen.',
    legacyOdfDropped:
      'Einige Teile von „{name}“ konnten nicht übernommen werden: {items}. Installieren Sie die App neu, um die vollständige Konvertierung wiederherzustellen.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'Fußnoten ({count})',
    legacyOdfDropComments: 'Kommentare ({count})',
    legacyOdfDropTextboxesFlattened: 'Textfelder ({count}, als einfacher Text angezeigt)',
    legacyOdfDropShapes: 'Formen ({count})',
    legacyOdfDropImages: 'Bilder ({count})',
    legacyOdfDropObjects: 'eingebettete Objekte ({count})',
    legacyOdfDropTables: 'Tabellen ({count})',
    legacyOdfDropNestedTables: 'verschachtelte Tabellen ({count})',
    legacyOdfDropNotes: 'Sprechernotizen ({count})',
    legacyOdfDropFramesWithoutGeometry: 'Rahmen ohne Position ({count})',
    legacyOdfDropStaleIndexes: 'Verzeichnisse ({count})',
    legacyOdfDropUnhandledBlocks: 'nicht unterstützte Blöcke ({count})',
    legacyOdfDropHeadersFooters: 'Kopf- und Fußzeilen ({count})',
    legacyOdfDropTrackedChanges: 'nachverfolgte Änderungen ({count})',
    legacyOdfDropOther: 'weitere Elemente ({count})',
  },
  es: {
    legacyImportConvert: 'Convertir y abrir',
    legacyImportSkipConfirm: 'La próxima vez, convertir sin preguntar',
    legacyPptDetail:
      'UniWork Office edita .pptx, no presentaciones de PowerPoint 97-2003. Las diapositivas, el texto, las formas, las imágenes, las tablas y los fondos se conservan; las notas, las animaciones, las transiciones y los hipervínculos aún no se conservan. El archivo original nunca se modifica; el .pptx convertido es una copia aparte en la que se escriben los guardados posteriores.',
    legacyDocDetail:
      'UniWork Office edita .docx, no documentos de Word 97-2003 (.doc). El texto, los títulos, las listas, las tablas y las imágenes se convierten; las notas al pie, los comentarios y los cuadros de texto no se conservan por completo. El archivo original nunca se modifica; el .docx convertido es una copia independiente en la que se guardan los cambios posteriores.',
    legacyHwpDetail:
      'UniWork Office edita .docx, no HWP. El texto, las tablas, las imágenes, los encabezados y los pies de página se convierten; las ecuaciones, las notas al pie y los objetos incrustados no, y la numeración automática pasa a ser texto normal. El archivo original nunca se modifica; el .docx convertido es una copia independiente en la que se guardan los cambios posteriores.',
    legacyConvertingMsg: 'Convirtiendo «{name}»…',
    legacyConvertingDetail:
      'Se está convirtiendo el archivo de Office antiguo para que pueda editarlo aquí. El archivo original no se modifica.',
    legacyOdfDetail:
      'Se está convirtiendo el archivo OpenDocument para que pueda editarlo aquí. El archivo original no se modifica.',
    legacyEncrypted:
      '«{name}» está protegido con contraseña y no se puede convertir. Quite la contraseña en la aplicación que lo creó y vuelva a abrirlo.',
    legacyCorrupt:
      '«{name}» está dañado o no es un archivo {ext} válido, por lo que no se puede abrir. Pruebe con el archivo original o una copia de seguridad.',
    legacyTimeout:
      'La conversión de «{name}» tardó demasiado y se detuvo. Inténtelo de nuevo o abra una copia más pequeña.',
    legacyFailed: 'No se pudo convertir «{name}».',
    legacyMissing:
      'No se puede abrir «{name}» porque falta el conversor en esta instalación. Reinstale la aplicación.',
    legacyXlsValuesOnly:
      '«{name}» se abrió solo con valores: sin el conversor no se conservan las fórmulas, los gráficos ni parte del formato. Reinstale la aplicación para recuperarlos.',
    legacyOdfSimplified:
      '«{name}» se abrió con un conversor simplificado, por lo que el diseño puede diferir del original. Reinstale la aplicación para recuperar la conversión completa.',
    legacyOdfDropped:
      'Algunas partes de «{name}» no se pudieron conservar: {items}. Reinstale la aplicación para recuperar la conversión completa.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'notas al pie ({count})',
    legacyOdfDropComments: 'comentarios ({count})',
    legacyOdfDropTextboxesFlattened: 'cuadros de texto ({count}, mostrados como texto sin formato)',
    legacyOdfDropShapes: 'formas ({count})',
    legacyOdfDropImages: 'imágenes ({count})',
    legacyOdfDropObjects: 'objetos incrustados ({count})',
    legacyOdfDropTables: 'tablas ({count})',
    legacyOdfDropNestedTables: 'tablas anidadas ({count})',
    legacyOdfDropNotes: 'notas del orador ({count})',
    legacyOdfDropFramesWithoutGeometry: 'marcos sin posición ({count})',
    legacyOdfDropStaleIndexes: 'índices ({count})',
    legacyOdfDropUnhandledBlocks: 'bloques no admitidos ({count})',
    legacyOdfDropHeadersFooters: 'encabezados y pies de página ({count})',
    legacyOdfDropTrackedChanges: 'cambios con seguimiento ({count})',
    legacyOdfDropOther: 'otros elementos ({count})',
  },
  th: {
    legacyImportConvert: 'แปลงแล้วเปิด',
    legacyImportSkipConfirm: 'ครั้งถัดไปแปลงทันทีโดยไม่ต้องถาม',
    legacyPptDetail:
      'UniWork Office แก้ไขไฟล์ .pptx ไม่ใช่งานนำเสนอ PowerPoint 97-2003 สไลด์ ข้อความ รูปทรง รูปภาพ ตาราง และพื้นหลังจะถูกนำมาด้วย; บันทึกย่อ ภาพเคลื่อนไหว การเปลี่ยนสไลด์ และไฮเปอร์ลิงก์ยังไม่ถูกนำมาด้วย ไฟล์ต้นฉบับจะไม่ถูกแก้ไข; ไฟล์ .pptx ที่แปลงแล้วเป็นสำเนาแยกต่างหากที่การบันทึกครั้งถัดไปจะเขียนลงไป',
    legacyDocDetail:
      'UniWork Office แก้ไข .docx ไม่ใช่เอกสาร Word 97-2003 (.doc) ข้อความ หัวข้อ รายการ ตาราง และรูปภาพจะถูกแปลง ส่วนเชิงอรรถ ความคิดเห็น และกล่องข้อความจะไม่ถูกเก็บไว้ทั้งหมด ไฟล์ต้นทางจะไม่ถูกแก้ไข และไฟล์ .docx ที่แปลงแล้วเป็นสำเนาแยกต่างหากที่การบันทึกครั้งต่อไปจะเขียนลง',
    legacyHwpDetail:
      'UniWork Office แก้ไข .docx ไม่ใช่ HWP ข้อความ ตาราง รูปภาพ หัวกระดาษ และท้ายกระดาษจะถูกแปลง ส่วนสมการ เชิงอรรถ และวัตถุที่ฝังไว้จะไม่ถูกแปลง และลำดับเลขอัตโนมัติจะกลายเป็นข้อความธรรมดา ไฟล์ต้นทางจะไม่ถูกแก้ไข และไฟล์ .docx ที่แปลงแล้วเป็นสำเนาแยกต่างหากที่การบันทึกครั้งต่อไปจะเขียนลง',
    legacyConvertingMsg: 'กำลังแปลง “{name}”…',
    legacyConvertingDetail:
      'กำลังแปลงไฟล์ Office รุ่นเก่าเพื่อให้แก้ไขที่นี่ได้ ไฟล์ต้นฉบับจะไม่ถูกเปลี่ยนแปลง',
    legacyOdfDetail:
      'กำลังแปลงไฟล์ OpenDocument เพื่อให้แก้ไขที่นี่ได้ ไฟล์ต้นฉบับจะไม่ถูกเปลี่ยนแปลง',
    legacyEncrypted:
      '“{name}” ถูกป้องกันด้วยรหัสผ่านจึงแปลงไม่ได้ โปรดนำรหัสผ่านออกในแอปที่สร้างไฟล์ แล้วเปิดใหม่อีกครั้ง',
    legacyCorrupt:
      '“{name}” เสียหายหรือไม่ใช่ไฟล์ {ext} ที่ถูกต้อง จึงเปิดไม่ได้ ลองใช้ไฟล์ต้นฉบับหรือสำเนาสำรอง',
    legacyTimeout:
      'การแปลง “{name}” ใช้เวลานานเกินไปและถูกหยุด โปรดลองอีกครั้งหรือเปิดสำเนาที่เล็กกว่า',
    legacyFailed: 'แปลง “{name}” ไม่ได้',
    legacyMissing: 'เปิด “{name}” ไม่ได้ เพราะการติดตั้งนี้ไม่มีตัวแปลง โปรดติดตั้งแอปใหม่',
    legacyXlsValuesOnly:
      'เปิด “{name}” ด้วยค่าเท่านั้น: สูตร แผนภูมิ และการจัดรูปแบบบางส่วนจะไม่ถูกเก็บไว้ เพราะไม่มีตัวแปลง ติดตั้งแอปใหม่เพื่อกู้คืน',
    legacyOdfSimplified:
      'เปิด “{name}” ด้วยตัวแปลงแบบย่อ จึงอาจมีเค้าโครงต่างจากต้นฉบับ ติดตั้งแอปใหม่เพื่อกู้คืนการแปลงแบบเต็ม',
    legacyOdfDropped:
      'บางส่วนของ “{name}” ไม่สามารถนำมาด้วยได้: {items} ติดตั้งแอปใหม่เพื่อกู้คืนการแปลงแบบเต็ม',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'เชิงอรรถ ({count})',
    legacyOdfDropComments: 'ความคิดเห็น ({count})',
    legacyOdfDropTextboxesFlattened: 'กล่องข้อความ ({count}, แสดงเป็นข้อความธรรมดา)',
    legacyOdfDropShapes: 'รูปร่าง ({count})',
    legacyOdfDropImages: 'รูปภาพ ({count})',
    legacyOdfDropObjects: 'วัตถุฝังตัว ({count})',
    legacyOdfDropTables: 'ตาราง ({count})',
    legacyOdfDropNestedTables: 'ตารางซ้อน ({count})',
    legacyOdfDropNotes: 'บันทึกย่อของผู้บรรยาย ({count})',
    legacyOdfDropFramesWithoutGeometry: 'เฟรมที่ไม่มีตำแหน่ง ({count})',
    legacyOdfDropStaleIndexes: 'ดัชนี ({count})',
    legacyOdfDropUnhandledBlocks: 'บล็อกที่ไม่รองรับ ({count})',
    legacyOdfDropHeadersFooters: 'หัวกระดาษและท้ายกระดาษ ({count})',
    legacyOdfDropTrackedChanges: 'การติดตามการแก้ไข ({count})',
    legacyOdfDropOther: 'รายการอื่น ({count})',
  },
  id: {
    legacyImportConvert: 'Konversi dan buka',
    legacyImportSkipConfirm: 'Lain kali langsung konversi tanpa bertanya',
    legacyPptDetail:
      'UniWork Office mengedit .pptx, bukan presentasi PowerPoint 97-2003. Slide, teks, bentuk, gambar, tabel, dan latar belakang dibawa; catatan, animasi, transisi, dan hyperlink belum dibawa. File asli tidak pernah diubah; .pptx yang dikonversi adalah salinan terpisah yang ditulis oleh penyimpanan berikutnya.',
    legacyDocDetail:
      'UniWork Office mengedit .docx, bukan dokumen Word 97-2003 (.doc). Teks isi, judul, daftar, tabel, dan gambar ikut dikonversi; catatan kaki, komentar, dan kotak teks tidak sepenuhnya dipertahankan. File asli tidak pernah diubah; salinan .docx hasil konversi berdiri sendiri dan penyimpanan berikutnya ditulis ke sana.',
    legacyHwpDetail:
      'UniWork Office mengedit .docx, bukan HWP. Teks isi, tabel, gambar, header, dan footer ikut dikonversi; persamaan, catatan kaki, dan objek tersemat tidak dikonversi, dan penomoran otomatis menjadi teks biasa. File asli tidak pernah diubah; salinan .docx hasil konversi berdiri sendiri dan penyimpanan berikutnya ditulis ke sana.',
    legacyConvertingMsg: 'Mengonversi “{name}”…',
    legacyConvertingDetail:
      'File Office lama sedang dikonversi agar dapat diedit di sini. File asli tidak diubah.',
    legacyOdfDetail:
      'File OpenDocument sedang dikonversi agar dapat diedit di sini. File asli tidak diubah.',
    legacyEncrypted:
      '“{name}” dilindungi kata sandi sehingga tidak dapat dikonversi. Hapus kata sandi di aplikasi pembuatnya, lalu buka lagi.',
    legacyCorrupt:
      '“{name}” rusak atau bukan file {ext} yang valid sehingga tidak dapat dibuka. Coba file asli atau salinan cadangan.',
    legacyTimeout:
      'Konversi “{name}” terlalu lama dan dihentikan. Coba lagi atau buka salinan yang lebih kecil.',
    legacyFailed: '“{name}” tidak dapat dikonversi.',
    legacyMissing:
      '“{name}” tidak dapat dibuka karena pengonversi tidak ada di instalasi ini. Instal ulang aplikasi.',
    legacyXlsValuesOnly:
      '“{name}” dibuka hanya dengan nilai: rumus, bagan, dan sebagian format tidak dipertahankan karena pengonversi tidak ada. Instal ulang aplikasi untuk memulihkannya.',
    legacyOdfSimplified:
      '“{name}” dibuka dengan pengonversi sederhana, sehingga tata letaknya mungkin berbeda dari aslinya. Instal ulang aplikasi untuk memulihkan konversi penuh.',
    legacyOdfDropped:
      'Beberapa bagian dari “{name}” tidak dapat disertakan: {items}. Instal ulang aplikasi untuk memulihkan konversi penuh.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'catatan kaki ({count})',
    legacyOdfDropComments: 'komentar ({count})',
    legacyOdfDropTextboxesFlattened: 'kotak teks ({count}, ditampilkan sebagai teks biasa)',
    legacyOdfDropShapes: 'bentuk ({count})',
    legacyOdfDropImages: 'gambar ({count})',
    legacyOdfDropObjects: 'objek tertanam ({count})',
    legacyOdfDropTables: 'tabel ({count})',
    legacyOdfDropNestedTables: 'tabel bersarang ({count})',
    legacyOdfDropNotes: 'catatan pembicara ({count})',
    legacyOdfDropFramesWithoutGeometry: 'bingkai tanpa posisi ({count})',
    legacyOdfDropStaleIndexes: 'indeks ({count})',
    legacyOdfDropUnhandledBlocks: 'blok tidak didukung ({count})',
    legacyOdfDropHeadersFooters: 'header dan footer ({count})',
    legacyOdfDropTrackedChanges: 'perubahan terlacak ({count})',
    legacyOdfDropOther: 'item lainnya ({count})',
  },
  ru: {
    legacyImportConvert: 'Преобразовать и открыть',
    legacyImportSkipConfirm: 'В следующий раз конвертировать без запроса',
    legacyPptDetail:
      'UniWork Office редактирует .pptx, а не презентации PowerPoint 97-2003. Слайды, текст, фигуры, изображения, таблицы и фон переносятся; заметки, анимация, переходы и гиперссылки пока не переносятся. Исходный файл не меняется; преобразованный .pptx — отдельная копия, в которую пишутся последующие сохранения.',
    legacyDocDetail:
      'UniWork Office редактирует .docx, а не документы Word 97-2003 (.doc). Текст, заголовки, списки, таблицы и изображения переносятся; сноски, примечания и надписи сохраняются не полностью. Исходный файл никогда не изменяется; преобразованный .docx — отдельная копия, в которую записывается дальнейшее сохранение.',
    legacyHwpDetail:
      'UniWork Office редактирует .docx, а не HWP. Текст, таблицы, изображения и колонтитулы переносятся; формулы, сноски и внедрённые объекты не преобразуются, а автоматическая нумерация становится обычным текстом. Исходный файл никогда не изменяется; преобразованный .docx — отдельная копия, в которую записывается дальнейшее сохранение.',
    legacyConvertingMsg: 'Преобразование «{name}»…',
    legacyConvertingDetail:
      'Файл Office старого формата преобразуется, чтобы его можно было редактировать здесь. Исходный файл не изменяется.',
    legacyOdfDetail:
      'Файл OpenDocument преобразуется, чтобы его можно было редактировать здесь. Исходный файл не изменяется.',
    legacyEncrypted:
      '«{name}» защищён паролем, поэтому его нельзя преобразовать. Снимите пароль в приложении, где файл был создан, и откройте его снова.',
    legacyCorrupt:
      '«{name}» повреждён или не является допустимым файлом {ext}, поэтому его нельзя открыть. Попробуйте исходный файл или резервную копию.',
    legacyTimeout:
      'Преобразование «{name}» заняло слишком много времени и было остановлено. Повторите попытку или откройте копию меньшего размера.',
    legacyFailed: 'Не удалось преобразовать «{name}».',
    legacyMissing:
      'Не удаётся открыть «{name}»: в этой установке нет конвертера. Переустановите приложение.',
    legacyXlsValuesOnly:
      '«{name}» открыт только со значениями: без конвертера формулы, диаграммы и часть форматирования не сохраняются. Переустановите приложение, чтобы вернуть их.',
    legacyOdfSimplified:
      '«{name}» открыт с помощью упрощённого конвертера, поэтому разметка может отличаться от оригинала. Переустановите приложение для полного преобразования.',
    legacyOdfDropped:
      'Некоторые части «{name}» не удалось перенести: {items}. Переустановите приложение для полного преобразования.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'сноски ({count})',
    legacyOdfDropComments: 'комментарии ({count})',
    legacyOdfDropTextboxesFlattened: 'текстовые поля ({count}, показаны как обычный текст)',
    legacyOdfDropShapes: 'фигуры ({count})',
    legacyOdfDropImages: 'изображения ({count})',
    legacyOdfDropObjects: 'встроенные объекты ({count})',
    legacyOdfDropTables: 'таблицы ({count})',
    legacyOdfDropNestedTables: 'вложенные таблицы ({count})',
    legacyOdfDropNotes: 'заметки докладчика ({count})',
    legacyOdfDropFramesWithoutGeometry: 'рамки без координат ({count})',
    legacyOdfDropStaleIndexes: 'указатели ({count})',
    legacyOdfDropUnhandledBlocks: 'неподдерживаемые блоки ({count})',
    legacyOdfDropHeadersFooters: 'колонтитулы ({count})',
    legacyOdfDropTrackedChanges: 'исправления ({count})',
    legacyOdfDropOther: 'прочие элементы ({count})',
  },
  ar: {
    legacyImportConvert: 'تحويل وفتح',
    legacyImportSkipConfirm: 'في المرة القادمة، حوّل دون سؤال',
    legacyPptDetail:
      'يحرّر UniWork Office ملفات .pptx وليس عروض PowerPoint 97-2003. تُنقل الشرائح والنصوص والأشكال والصور والجداول والخلفيات؛ ولا تُنقل الملاحظات والحركات والانتقالات والارتباطات التشعبية بعد. الملف الأصلي لا يتغير أبداً؛ ملف .pptx المحوَّل نسخة منفصلة تُكتب فيها عمليات الحفظ اللاحقة.',
    legacyDocDetail:
      'يحرّر UniWork Office ملفات ‎.docx ولا يحرّر مستندات Word 97-2003 (‎.doc). يُحوَّل النص والعناوين والقوائم والجداول والصور؛ أما الحواشي السفلية والتعليقات ومربعات النص فلا تُحفظ بالكامل. لا يتغيّر الملف الأصلي أبدًا؛ والملف ‎.docx المحوَّل نسخة مستقلة تُكتب فيها عمليات الحفظ اللاحقة.',
    legacyHwpDetail:
      'يحرّر UniWork Office ملفات ‎.docx ولا يحرّر HWP. يُحوَّل النص والجداول والصور والرؤوس والتذييلات؛ أما المعادلات والحواشي السفلية والكائنات المضمّنة فلا تُحوَّل، ويصبح الترقيم التلقائي نصًا عاديًا. لا يتغيّر الملف الأصلي أبدًا؛ والملف ‎.docx المحوَّل نسخة مستقلة تُكتب فيها عمليات الحفظ اللاحقة.',
    legacyConvertingMsg: 'جارٍ تحويل «{name}»…',
    legacyConvertingDetail:
      'يجري تحويل ملف Office القديم لتتمكن من تحريره هنا. لن يتغير الملف الأصلي.',
    legacyOdfDetail: 'يجري تحويل ملف OpenDocument لتتمكن من تحريره هنا. لن يتغير الملف الأصلي.',
    legacyEncrypted:
      '«{name}» محمي بكلمة مرور ولا يمكن تحويله. أزل كلمة المرور في التطبيق الذي أنشأه ثم افتحه مرة أخرى.',
    legacyCorrupt:
      '«{name}» تالف أو ليس ملف {ext} صالحًا، لذا لا يمكن فتحه. جرّب الملف الأصلي أو نسخة احتياطية.',
    legacyTimeout:
      'استغرق تحويل «{name}» وقتًا طويلًا جدًا وتم إيقافه. حاول مرة أخرى أو افتح نسخة أصغر.',
    legacyFailed: 'تعذّر تحويل «{name}».',
    legacyMissing: 'لا يمكن فتح «{name}» لأن المحوّل غير موجود في هذا التثبيت. أعد تثبيت التطبيق.',
    legacyXlsValuesOnly:
      'فُتح «{name}» بالقيم فقط: لا تُحفظ الصيغ والمخططات وبعض التنسيقات لأن المحوّل غير موجود. أعد تثبيت التطبيق لاستعادتها.',
    legacyOdfSimplified:
      'فُتح «{name}» بمحوّل مبسّط، لذلك قد يختلف التخطيط عن الأصل. أعد تثبيت التطبيق لاستعادة التحويل الكامل.',
    legacyOdfDropped:
      'تعذّر نقل بعض أجزاء «{name}»: {items}. أعد تثبيت التطبيق لاستعادة التحويل الكامل.',
    legacyOdfListSep: '، ',
    legacyOdfDropFootnotes: 'حواشي سفلية ({count})',
    legacyOdfDropComments: 'تعليقات ({count})',
    legacyOdfDropTextboxesFlattened: 'مربعات نص ({count}، معروضة كنص عادي)',
    legacyOdfDropShapes: 'أشكال ({count})',
    legacyOdfDropImages: 'صور ({count})',
    legacyOdfDropObjects: 'كائنات مضمّنة ({count})',
    legacyOdfDropTables: 'جداول ({count})',
    legacyOdfDropNestedTables: 'جداول متداخلة ({count})',
    legacyOdfDropNotes: 'ملاحظات المحاضر ({count})',
    legacyOdfDropFramesWithoutGeometry: 'إطارات بلا موضع ({count})',
    legacyOdfDropStaleIndexes: 'فهارس ({count})',
    legacyOdfDropUnhandledBlocks: 'كتل غير مدعومة ({count})',
    legacyOdfDropHeadersFooters: 'رؤوس وتذييلات ({count})',
    legacyOdfDropTrackedChanges: 'تغييرات متتبّعة ({count})',
    legacyOdfDropOther: 'عناصر أخرى ({count})',
  },
  pt: {
    legacyImportConvert: 'Converter e abrir',
    legacyImportSkipConfirm: 'Da próxima vez, converter sem perguntar',
    legacyPptDetail:
      'O UniWork Office edita .pptx, não apresentações do PowerPoint 97-2003. Slides, texto, formas, imagens, tabelas e planos de fundo são mantidos; anotações, animações, transições e hiperlinks ainda não são transportados. O arquivo original nunca é alterado; o .pptx convertido é uma cópia separada em que os salvamentos seguintes gravam.',
    legacyDocDetail:
      'O UniWork Office edita .docx, não documentos do Word 97-2003 (.doc). Texto, títulos, listas, tabelas e imagens são convertidos; notas de rodapé, comentários e caixas de texto não são preservados por completo. O arquivo original nunca é alterado; o .docx convertido é uma cópia independente em que os salvamentos seguintes são gravados.',
    legacyHwpDetail:
      'O UniWork Office edita .docx, não HWP. Texto, tabelas, imagens, cabeçalhos e rodapés são convertidos; equações, notas de rodapé e objetos incorporados não são, e a numeração automática vira texto comum. O arquivo original nunca é alterado; o .docx convertido é uma cópia independente em que os salvamentos seguintes são gravados.',
    legacyConvertingMsg: 'Convertendo “{name}”…',
    legacyConvertingDetail:
      'O arquivo Office antigo está sendo convertido para que você possa editá-lo aqui. O arquivo original não é alterado.',
    legacyOdfDetail:
      'O arquivo OpenDocument está sendo convertido para que você possa editá-lo aqui. O arquivo original não é alterado.',
    legacyEncrypted:
      '“{name}” está protegido por senha e não pode ser convertido. Remova a senha no aplicativo que o criou e abra-o novamente.',
    legacyCorrupt:
      '“{name}” está danificado ou não é um arquivo {ext} válido e não pode ser aberto. Tente o arquivo original ou uma cópia de backup.',
    legacyTimeout:
      'A conversão de “{name}” demorou demais e foi interrompida. Tente novamente ou abra uma cópia menor.',
    legacyFailed: 'Não foi possível converter “{name}”.',
    legacyMissing:
      'Não é possível abrir “{name}” porque o conversor não está nesta instalação. Reinstale o aplicativo.',
    legacyXlsValuesOnly:
      '“{name}” foi aberto apenas com valores: sem o conversor, fórmulas, gráficos e parte da formatação não são mantidos. Reinstale o aplicativo para restaurá-los.',
    legacyOdfSimplified:
      '“{name}” foi aberto com um conversor simplificado, por isso o layout pode diferir do original. Reinstale o aplicativo para restaurar a conversão completa.',
    legacyOdfDropped:
      'Algumas partes de “{name}” não puderam ser mantidas: {items}. Reinstale o aplicativo para restaurar a conversão completa.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'notas de rodapé ({count})',
    legacyOdfDropComments: 'comentários ({count})',
    legacyOdfDropTextboxesFlattened: 'caixas de texto ({count}, exibidas como texto simples)',
    legacyOdfDropShapes: 'formas ({count})',
    legacyOdfDropImages: 'imagens ({count})',
    legacyOdfDropObjects: 'objetos incorporados ({count})',
    legacyOdfDropTables: 'tabelas ({count})',
    legacyOdfDropNestedTables: 'tabelas aninhadas ({count})',
    legacyOdfDropNotes: 'notas do apresentador ({count})',
    legacyOdfDropFramesWithoutGeometry: 'quadros sem posição ({count})',
    legacyOdfDropStaleIndexes: 'índices ({count})',
    legacyOdfDropUnhandledBlocks: 'blocos não suportados ({count})',
    legacyOdfDropHeadersFooters: 'cabeçalhos e rodapés ({count})',
    legacyOdfDropTrackedChanges: 'alterações registradas ({count})',
    legacyOdfDropOther: 'outros itens ({count})',
  },
  it: {
    legacyImportConvert: 'Converti e apri',
    legacyImportSkipConfirm: 'La prossima volta converti senza chiedere',
    legacyPptDetail:
      'UniWork Office modifica i .pptx, non le presentazioni PowerPoint 97-2003. Diapositive, testo, forme, immagini, tabelle e sfondi vengono mantenuti; note, animazioni, transizioni e collegamenti ipertestuali non sono ancora trasferiti. Il file originale non viene mai modificato; il .pptx convertito è una copia separata su cui vengono scritti i salvataggi successivi.',
    legacyDocDetail:
      'UniWork Office modifica .docx, non documenti Word 97-2003 (.doc). Testo, titoli, elenchi, tabelle e immagini vengono convertiti; note a piè di pagina, commenti e caselle di testo non sono conservati completamente. Il file originale non viene mai modificato; il .docx convertito è una copia indipendente su cui vengono salvate le modifiche successive.',
    legacyHwpDetail:
      'UniWork Office modifica .docx, non HWP. Testo, tabelle, immagini, intestazioni e piè di pagina vengono convertiti; equazioni, note a piè di pagina e oggetti incorporati no, e la numerazione automatica diventa testo semplice. Il file originale non viene mai modificato; il .docx convertito è una copia indipendente su cui vengono salvate le modifiche successive.',
    legacyConvertingMsg: 'Conversione di “{name}”…',
    legacyConvertingDetail:
      'Il file Office di vecchio formato viene convertito per poterlo modificare qui. Il file originale non viene modificato.',
    legacyOdfDetail:
      'Il file OpenDocument viene convertito per poterlo modificare qui. Il file originale non viene modificato.',
    legacyEncrypted:
      '“{name}” è protetto da password e non può essere convertito. Rimuovi la password nell’app che lo ha creato e riaprilo.',
    legacyCorrupt:
      '“{name}” è danneggiato o non è un file {ext} valido, quindi non può essere aperto. Prova il file originale o una copia di backup.',
    legacyTimeout:
      'La conversione di “{name}” ha richiesto troppo tempo ed è stata interrotta. Riprova o apri una copia più piccola.',
    legacyFailed: 'Impossibile convertire “{name}”.',
    legacyMissing:
      'Impossibile aprire “{name}” perché il convertitore manca in questa installazione. Reinstalla l’app.',
    legacyXlsValuesOnly:
      '“{name}” è stato aperto solo con i valori: senza il convertitore formule, grafici e parte della formattazione non vengono mantenuti. Reinstalla l’app per ripristinarli.',
    legacyOdfSimplified:
      '“{name}” è stato aperto con un convertitore semplificato, quindi l’impaginazione potrebbe differire dall’originale. Reinstalla l’app per ripristinare la conversione completa.',
    legacyOdfDropped:
      'Alcune parti di “{name}” non sono state mantenute: {items}. Reinstalla l’app per ripristinare la conversione completa.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'note a piè di pagina ({count})',
    legacyOdfDropComments: 'commenti ({count})',
    legacyOdfDropTextboxesFlattened: 'caselle di testo ({count}, mostrate come testo semplice)',
    legacyOdfDropShapes: 'forme ({count})',
    legacyOdfDropImages: 'immagini ({count})',
    legacyOdfDropObjects: 'oggetti incorporati ({count})',
    legacyOdfDropTables: 'tabelle ({count})',
    legacyOdfDropNestedTables: 'tabelle nidificate ({count})',
    legacyOdfDropNotes: 'note del relatore ({count})',
    legacyOdfDropFramesWithoutGeometry: 'cornici senza posizione ({count})',
    legacyOdfDropStaleIndexes: 'indici ({count})',
    legacyOdfDropUnhandledBlocks: 'blocchi non supportati ({count})',
    legacyOdfDropHeadersFooters: 'intestazioni e piè di pagina ({count})',
    legacyOdfDropTrackedChanges: 'modifiche rilevate ({count})',
    legacyOdfDropOther: 'altri elementi ({count})',
  },
  pl: {
    legacyImportConvert: 'Konwertuj i otwórz',
    legacyImportSkipConfirm: 'Następnym razem konwertuj bez pytania',
    legacyPptDetail:
      'UniWork Office edytuje pliki .pptx, a nie prezentacje PowerPoint 97-2003. Slajdy, tekst, kształty, obrazy, tabele i tła są przenoszone; notatki, animacje, przejścia i hiperłącza nie są jeszcze przenoszone. Oryginalny plik nigdy nie jest zmieniany; przekonwertowany .pptx to osobna kopia, do której zapisują się kolejne zapisy.',
    legacyDocDetail:
      'UniWork Office edytuje .docx, a nie dokumenty Word 97-2003 (.doc). Tekst, nagłówki, listy, tabele i obrazy są konwertowane; przypisy, komentarze i pola tekstowe nie są zachowywane w całości. Plik oryginalny nigdy nie jest zmieniany; skonwertowany .docx to niezależna kopia, do której trafiają kolejne zapisy.',
    legacyHwpDetail:
      'UniWork Office edytuje .docx, a nie HWP. Tekst, tabele, obrazy, nagłówki i stopki są konwertowane; równania, przypisy i obiekty osadzone nie są, a automatyczna numeracja staje się zwykłym tekstem. Plik oryginalny nigdy nie jest zmieniany; skonwertowany .docx to niezależna kopia, do której trafiają kolejne zapisy.',
    legacyConvertingMsg: 'Konwertowanie „{name}”…',
    legacyConvertingDetail:
      'Starszy plik Office jest konwertowany, aby można go było edytować tutaj. Oryginalny plik nie jest zmieniany.',
    legacyOdfDetail:
      'Plik OpenDocument jest konwertowany, aby można go było edytować tutaj. Oryginalny plik nie jest zmieniany.',
    legacyEncrypted:
      '„{name}” jest chroniony hasłem i nie można go skonwertować. Usuń hasło w aplikacji, w której utworzono plik, i otwórz go ponownie.',
    legacyCorrupt:
      '„{name}” jest uszkodzony lub nie jest prawidłowym plikiem {ext}, więc nie można go otworzyć. Spróbuj użyć oryginalnego pliku lub kopii zapasowej.',
    legacyTimeout:
      'Konwersja „{name}” trwała zbyt długo i została zatrzymana. Spróbuj ponownie lub otwórz mniejszą kopię.',
    legacyFailed: 'Nie udało się skonwertować „{name}”.',
    legacyMissing:
      'Nie można otworzyć „{name}”, ponieważ w tej instalacji brakuje konwertera. Zainstaluj aplikację ponownie.',
    legacyXlsValuesOnly:
      '„{name}” otwarto tylko z wartościami: bez konwertera formuły, wykresy i część formatowania nie są zachowane. Zainstaluj aplikację ponownie, aby je przywrócić.',
    legacyOdfSimplified:
      'Plik „{name}” otwarto za pomocą uproszczonego konwertera, dlatego układ może różnić się od oryginału. Zainstaluj aplikację ponownie, aby przywrócić pełną konwersję.',
    legacyOdfDropped:
      'Niektórych elementów pliku „{name}” nie udało się przenieść: {items}. Zainstaluj aplikację ponownie, aby przywrócić pełną konwersję.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'przypisy dolne ({count})',
    legacyOdfDropComments: 'komentarze ({count})',
    legacyOdfDropTextboxesFlattened: 'pola tekstowe ({count}, wyświetlone jako zwykły tekst)',
    legacyOdfDropShapes: 'kształty ({count})',
    legacyOdfDropImages: 'obrazy ({count})',
    legacyOdfDropObjects: 'obiekty osadzone ({count})',
    legacyOdfDropTables: 'tabele ({count})',
    legacyOdfDropNestedTables: 'tabele zagnieżdżone ({count})',
    legacyOdfDropNotes: 'notatki prelegenta ({count})',
    legacyOdfDropFramesWithoutGeometry: 'ramki bez pozycji ({count})',
    legacyOdfDropStaleIndexes: 'indeksy ({count})',
    legacyOdfDropUnhandledBlocks: 'nieobsługiwane bloki ({count})',
    legacyOdfDropHeadersFooters: 'nagłówki i stopki ({count})',
    legacyOdfDropTrackedChanges: 'śledzone zmiany ({count})',
    legacyOdfDropOther: 'inne elementy ({count})',
  },
  cs: {
    legacyImportConvert: 'Převést a otevřít',
    legacyImportSkipConfirm: 'Příště převést bez ptaní',
    legacyPptDetail:
      'UniWork Office upravuje soubory .pptx, ne prezentace PowerPoint 97-2003. Snímky, text, tvary, obrázky, tabulky a pozadí se přenášejí; poznámky, animace, přechody a hypertextové odkazy se zatím nepřenášejí. Původní soubor se nikdy nemění; převedený .pptx je samostatná kopie, do které se zapisují další uložení.',
    legacyDocDetail:
      'UniWork Office upravuje .docx, nikoli dokumenty Word 97-2003 (.doc). Text, nadpisy, seznamy, tabulky a obrázky se převedou; poznámky pod čarou, komentáře a textová pole se nepřevezmou úplně. Původní soubor se nikdy nemění; převedený .docx je samostatná kopie, do níž se dalším ukládáním zapisuje.',
    legacyHwpDetail:
      'UniWork Office upravuje .docx, nikoli HWP. Text, tabulky, obrázky, záhlaví a zápatí se převedou; rovnice, poznámky pod čarou a vložené objekty se nepřevedou a automatické číslování se změní na prostý text. Původní soubor se nikdy nemění; převedený .docx je samostatná kopie, do níž se dalším ukládáním zapisuje.',
    legacyConvertingMsg: 'Převádí se „{name}“…',
    legacyConvertingDetail:
      'Starší soubor Office se převádí, aby jej šlo upravovat zde. Původní soubor se nemění.',
    legacyOdfDetail:
      'Soubor OpenDocument se převádí, aby jej šlo upravovat zde. Původní soubor se nemění.',
    legacyEncrypted:
      '„{name}“ je chráněn heslem, a proto jej nelze převést. Odeberte heslo v aplikaci, která soubor vytvořila, a otevřete jej znovu.',
    legacyCorrupt:
      '„{name}“ je poškozený nebo to není platný soubor {ext}, a proto jej nelze otevřít. Zkuste původní soubor nebo záložní kopii.',
    legacyTimeout:
      'Převod „{name}“ trval příliš dlouho a byl zastaven. Zkuste to znovu nebo otevřete menší kopii.',
    legacyFailed: 'Soubor „{name}“ se nepodařilo převést.',
    legacyMissing:
      'Soubor „{name}“ nelze otevřít, protože v této instalaci chybí převodník. Nainstalujte aplikaci znovu.',
    legacyXlsValuesOnly:
      'Soubor „{name}“ byl otevřen jen s hodnotami: bez převodníku se nezachovají vzorce, grafy ani část formátování. Nainstalujte aplikaci znovu, aby se obnovily.',
    legacyOdfSimplified:
      'Soubor „{name}“ byl otevřen zjednodušeným převodníkem, takže se rozvržení může lišit od originálu. Nainstalujte aplikaci znovu, aby se obnovil plný převod.',
    legacyOdfDropped:
      'Některé části souboru „{name}“ se nepodařilo přenést: {items}. Nainstalujte aplikaci znovu, aby se obnovil plný převod.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'poznámky pod čarou ({count})',
    legacyOdfDropComments: 'komentáře ({count})',
    legacyOdfDropTextboxesFlattened: 'textová pole ({count}, zobrazená jako prostý text)',
    legacyOdfDropShapes: 'tvary ({count})',
    legacyOdfDropImages: 'obrázky ({count})',
    legacyOdfDropObjects: 'vložené objekty ({count})',
    legacyOdfDropTables: 'tabulky ({count})',
    legacyOdfDropNestedTables: 'vnořené tabulky ({count})',
    legacyOdfDropNotes: 'poznámky přednášejícího ({count})',
    legacyOdfDropFramesWithoutGeometry: 'rámce bez pozice ({count})',
    legacyOdfDropStaleIndexes: 'rejstříky ({count})',
    legacyOdfDropUnhandledBlocks: 'nepodporované bloky ({count})',
    legacyOdfDropHeadersFooters: 'záhlaví a zápatí ({count})',
    legacyOdfDropTrackedChanges: 'sledované změny ({count})',
    legacyOdfDropOther: 'další položky ({count})',
  },
  nl: {
    legacyImportConvert: 'Converteren en openen',
    legacyImportSkipConfirm: 'Volgende keer converteren zonder te vragen',
    legacyPptDetail:
      'UniWork Office bewerkt .pptx, geen PowerPoint 97-2003-presentaties. Dia’s, tekst, vormen, afbeeldingen, tabellen en achtergronden worden overgezet; notities, animaties, overgangen en hyperlinks worden nog niet overgezet. Het originele bestand wordt nooit gewijzigd; de geconverteerde .pptx is een aparte kopie waar latere opslagen naar schrijven.',
    legacyDocDetail:
      'UniWork Office bewerkt .docx, geen Word 97-2003-documenten (.doc). Tekst, koppen, lijsten, tabellen en afbeeldingen worden omgezet; voetnoten, opmerkingen en tekstvakken niet volledig. Het oorspronkelijke bestand wordt nooit gewijzigd; de omgezette .docx is een zelfstandige kopie waarin volgende opslaan-acties terechtkomen.',
    legacyHwpDetail:
      'UniWork Office bewerkt .docx, niet HWP. Tekst, tabellen, afbeeldingen, kop- en voetteksten worden omgezet; vergelijkingen, voetnoten en ingesloten objecten niet, en automatische nummering wordt gewone tekst. Het oorspronkelijke bestand wordt nooit gewijzigd; de omgezette .docx is een zelfstandige kopie waarin volgende opslaan-acties terechtkomen.',
    legacyConvertingMsg: '“{name}” wordt geconverteerd…',
    legacyConvertingDetail:
      'Het oudere Office-bestand wordt geconverteerd zodat u het hier kunt bewerken. Het originele bestand blijft ongewijzigd.',
    legacyOdfDetail:
      'Het OpenDocument-bestand wordt geconverteerd zodat u het hier kunt bewerken. Het originele bestand blijft ongewijzigd.',
    legacyEncrypted:
      '“{name}” is met een wachtwoord beveiligd en kan niet worden geconverteerd. Verwijder het wachtwoord in de app waarmee het is gemaakt en open het opnieuw.',
    legacyCorrupt:
      '“{name}” is beschadigd of geen geldig {ext}-bestand en kan niet worden geopend. Probeer het originele bestand of een back-up.',
    legacyTimeout:
      'Het converteren van “{name}” duurde te lang en is gestopt. Probeer het opnieuw of open een kleinere kopie.',
    legacyFailed: '“{name}” kan niet worden geconverteerd.',
    legacyMissing:
      '“{name}” kan niet worden geopend omdat de converter in deze installatie ontbreekt. Installeer de app opnieuw.',
    legacyXlsValuesOnly:
      '“{name}” is alleen met waarden geopend: zonder converter blijven formules, grafieken en een deel van de opmaak niet behouden. Installeer de app opnieuw om ze te herstellen.',
    legacyOdfSimplified:
      '“{name}” is geopend met een eenvoudigere converter, waardoor de opmaak kan afwijken van het origineel. Installeer de app opnieuw voor volledige conversie.',
    legacyOdfDropped:
      'Sommige onderdelen van “{name}” konden niet worden meegenomen: {items}. Installeer de app opnieuw voor volledige conversie.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'voetnoten ({count})',
    legacyOdfDropComments: 'opmerkingen ({count})',
    legacyOdfDropTextboxesFlattened: 'tekstvakken ({count}, weergegeven als platte tekst)',
    legacyOdfDropShapes: 'vormen ({count})',
    legacyOdfDropImages: 'afbeeldingen ({count})',
    legacyOdfDropObjects: 'ingesloten objecten ({count})',
    legacyOdfDropTables: 'tabellen ({count})',
    legacyOdfDropNestedTables: 'geneste tabellen ({count})',
    legacyOdfDropNotes: 'sprekersnotities ({count})',
    legacyOdfDropFramesWithoutGeometry: 'kaders zonder positie ({count})',
    legacyOdfDropStaleIndexes: 'indexen ({count})',
    legacyOdfDropUnhandledBlocks: 'niet-ondersteunde blokken ({count})',
    legacyOdfDropHeadersFooters: 'kop- en voetteksten ({count})',
    legacyOdfDropTrackedChanges: 'bijgehouden wijzigingen ({count})',
    legacyOdfDropOther: 'overige onderdelen ({count})',
  },
  ms: {
    legacyImportConvert: 'Tukar dan buka',
    legacyImportSkipConfirm: 'Lain kali terus tukar tanpa bertanya',
    legacyPptDetail:
      'UniWork Office menyunting .pptx, bukan pembentangan PowerPoint 97-2003. Slaid, teks, bentuk, imej, jadual dan latar belakang dibawa; nota, animasi, peralihan dan hiperpautan belum dibawa. Fail asal tidak pernah diubah; .pptx yang ditukar ialah salinan berasingan yang ditulis oleh simpanan berikutnya.',
    legacyDocDetail:
      'UniWork Office menyunting .docx, bukan dokumen Word 97-2003 (.doc). Teks kandungan, tajuk, senarai, jadual dan imej ditukar; nota kaki, komen dan kotak teks tidak dikekalkan sepenuhnya. Fail asal tidak pernah diubah; salinan .docx yang ditukar ialah salinan berasingan tempat simpanan seterusnya ditulis.',
    legacyHwpDetail:
      'UniWork Office menyunting .docx, bukan HWP. Teks kandungan, jadual, imej, pengepala dan pengaki ditukar; persamaan, nota kaki dan objek terbenam tidak ditukar, dan penomboran automatik menjadi teks biasa. Fail asal tidak pernah diubah; salinan .docx yang ditukar ialah salinan berasingan tempat simpanan seterusnya ditulis.',
    legacyConvertingMsg: 'Menukar “{name}”…',
    legacyConvertingDetail:
      'Fail Office lama sedang ditukar supaya anda boleh mengeditnya di sini. Fail asal tidak diubah.',
    legacyOdfDetail:
      'Fail OpenDocument sedang ditukar supaya anda boleh mengeditnya di sini. Fail asal tidak diubah.',
    legacyEncrypted:
      '“{name}” dilindungi kata laluan dan tidak boleh ditukar. Alih keluar kata laluan dalam aplikasi yang mencipta fail itu, kemudian buka semula.',
    legacyCorrupt:
      '“{name}” rosak atau bukan fail {ext} yang sah, jadi tidak boleh dibuka. Cuba fail asal atau salinan sandaran.',
    legacyTimeout:
      'Penukaran “{name}” mengambil masa terlalu lama dan dihentikan. Cuba lagi atau buka salinan yang lebih kecil.',
    legacyFailed: '“{name}” tidak dapat ditukar.',
    legacyMissing:
      '“{name}” tidak boleh dibuka kerana penukar tiada dalam pemasangan ini. Pasang semula aplikasi.',
    legacyXlsValuesOnly:
      '“{name}” dibuka dengan nilai sahaja: formula, carta dan sebahagian pemformatan tidak dikekalkan kerana penukar tiada. Pasang semula aplikasi untuk memulihkannya.',
    legacyOdfSimplified:
      '“{name}” dibuka dengan penukar ringkas, jadi susun atur mungkin berbeza daripada asal. Pasang semula aplikasi untuk memulihkan penukaran penuh.',
    legacyOdfDropped:
      'Sebahagian kandungan “{name}” tidak dapat dibawa bersama: {items}. Pasang semula aplikasi untuk memulihkan penukaran penuh.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'nota kaki ({count})',
    legacyOdfDropComments: 'komen ({count})',
    legacyOdfDropTextboxesFlattened: 'kotak teks ({count}, dipaparkan sebagai teks biasa)',
    legacyOdfDropShapes: 'bentuk ({count})',
    legacyOdfDropImages: 'imej ({count})',
    legacyOdfDropObjects: 'objek terbenam ({count})',
    legacyOdfDropTables: 'jadual ({count})',
    legacyOdfDropNestedTables: 'jadual bersarang ({count})',
    legacyOdfDropNotes: 'nota pembentang ({count})',
    legacyOdfDropFramesWithoutGeometry: 'bingkai tanpa kedudukan ({count})',
    legacyOdfDropStaleIndexes: 'indeks ({count})',
    legacyOdfDropUnhandledBlocks: 'blok tidak disokong ({count})',
    legacyOdfDropHeadersFooters: 'pengatas dan pengaki ({count})',
    legacyOdfDropTrackedChanges: 'perubahan dijejak ({count})',
    legacyOdfDropOther: 'item lain ({count})',
  },
  he: {
    legacyImportConvert: 'המר ופתח',
    legacyImportSkipConfirm: 'בפעם הבאה להמיר בלי לשאול',
    legacyPptDetail:
      'UniWork Office עורך קובצי .pptx, לא מצגות PowerPoint 97-2003. שקופיות, טקסט, צורות, תמונות, טבלאות ורקעים מועברים; הערות, הנפשות, מעברים והיפר-קישורים עדיין לא מועברים. הקובץ המקורי לעולם אינו משתנה; ה-.pptx המומר הוא עותק נפרד שאליו נכתבות השמירות הבאות.',
    legacyDocDetail:
      'UniWork Office עורך קבצי ‎.docx ולא מסמכי Word 97-2003 (‎.doc). טקסט, כותרות, רשימות, טבלאות ותמונות מומרים; הערות שוליים, תגובות ותיבות טקסט לא נשמרים במלואם. קובץ המקור לעולם אינו משתנה; קובץ ה‑.docx שהומר הוא עותק נפרד שאליו נכתבות השמירות הבאות.',
    legacyHwpDetail:
      'UniWork Office עורך קבצי ‎.docx ולא HWP. טקסט, טבלאות, תמונות, כותרות עליונות ותחתונות מומרים; משוואות, הערות שוליים ואובייקטים מוטמעים אינם מומרים, ומספור אוטומטי הופך לטקסט רגיל. קובץ המקור לעולם אינו משתנה; קובץ ה‑.docx שהומר הוא עותק נפרד שאליו נכתבות השמירות הבאות.',
    legacyConvertingMsg: 'ממיר את “{name}”…',
    legacyConvertingDetail:
      'קובץ ה-Office הישן מומר כדי שתוכלו לערוך אותו כאן. קובץ המקור אינו משתנה.',
    legacyOdfDetail: 'קובץ ה-OpenDocument מומר כדי שתוכלו לערוך אותו כאן. קובץ המקור אינו משתנה.',
    legacyEncrypted:
      '“{name}” מוגן בסיסמה ולכן אי אפשר להמיר אותו. הסירו את הסיסמה ביישום שיצר אותו ופתחו אותו שוב.',
    legacyCorrupt:
      '“{name}” פגום או שאינו קובץ {ext} תקין, ולכן אי אפשר לפתוח אותו. נסו את קובץ המקור או עותק גיבוי.',
    legacyTimeout: 'המרת “{name}” נמשכה זמן רב מדי ונעצרה. נסו שוב או פתחו עותק קטן יותר.',
    legacyFailed: 'לא ניתן להמיר את “{name}”.',
    legacyMissing: 'לא ניתן לפתוח את “{name}” כי המַמיר חסר בהתקנה זו. התקינו את היישום מחדש.',
    legacyXlsValuesOnly:
      '“{name}” נפתח עם ערכים בלבד: נוסחאות, תרשימים וחלק מהעיצוב אינם נשמרים כי המַמיר חסר. התקינו את היישום מחדש כדי לשחזר אותם.',
    legacyOdfSimplified:
      '“{name}” נפתח באמצעות ממיר פשוט יותר, ולכן הפריסה עשויה להיות שונה מהמקור. התקינו את היישום מחדש כדי לשחזר המרה מלאה.',
    legacyOdfDropped:
      'חלקים מסוימים מתוך “{name}” לא הועברו: {items}. התקינו את היישום מחדש כדי לשחזר המרה מלאה.',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'הערות שוליים ({count})',
    legacyOdfDropComments: 'הערות ({count})',
    legacyOdfDropTextboxesFlattened: 'תיבות טקסט ({count}, מוצגות כטקסט רגיל)',
    legacyOdfDropShapes: 'צורות ({count})',
    legacyOdfDropImages: 'תמונות ({count})',
    legacyOdfDropObjects: 'אובייקטים מוטבעים ({count})',
    legacyOdfDropTables: 'טבלאות ({count})',
    legacyOdfDropNestedTables: 'טבלאות מקוננות ({count})',
    legacyOdfDropNotes: 'הערות דובר ({count})',
    legacyOdfDropFramesWithoutGeometry: 'מסגרות ללא מיקום ({count})',
    legacyOdfDropStaleIndexes: 'אינדקסים ({count})',
    legacyOdfDropUnhandledBlocks: 'בלוקים לא נתמכים ({count})',
    legacyOdfDropHeadersFooters: 'כותרות עליונות ותחתונות ({count})',
    legacyOdfDropTrackedChanges: 'מעקב אחר שינויים ({count})',
    legacyOdfDropOther: 'פריטים אחרים ({count})',
  },
  hi: {
    legacyImportConvert: 'बदलकर खोलें',
    legacyImportSkipConfirm: 'अगली बार बिना पूछे बदलें',
    legacyPptDetail:
      'UniWork Office .pptx संपादित करता है, PowerPoint 97-2003 प्रस्तुतियाँ नहीं। स्लाइड, टेक्स्ट, आकृतियाँ, चित्र, तालिकाएँ और पृष्ठभूमि साथ आते हैं; नोट्स, एनिमेशन, ट्रांज़िशन और हाइपरलिंक अभी नहीं लाए जाते। मूल फ़ाइल कभी नहीं बदलती; रूपांतरित .pptx एक अलग प्रति है जिसमें आगे के सेव लिखे जाते हैं।',
    legacyDocDetail:
      'UniWork Office Word 97-2003 (.doc) दस्तावेज़ नहीं, .docx संपादित करता है। मुख्य पाठ, शीर्षक, सूचियाँ, तालिकाएँ और चित्र बदल दिए जाते हैं; फुटनोट, टिप्पणियाँ और टेक्स्ट बॉक्स पूरी तरह नहीं रखे जाते। मूल फ़ाइल कभी नहीं बदलती; बदली हुई .docx एक स्वतंत्र प्रति है जिसमें आगे के सेव लिखे जाते हैं।',
    legacyHwpDetail:
      'UniWork Office .docx संपादित करता है, HWP नहीं। मुख्य पाठ, तालिकाएँ, चित्र, हेडर और फुटर बदल दिए जाते हैं; समीकरण, फुटनोट और एम्बेड किए गए ऑब्जेक्ट नहीं बदले जाते, और स्वचालित क्रमांकन सामान्य पाठ बन जाता है। मूल फ़ाइल कभी नहीं बदलती; बदली हुई .docx एक स्वतंत्र प्रति है जिसमें आगे के सेव लिखे जाते हैं।',
    legacyConvertingMsg: '“{name}” को बदला जा रहा है…',
    legacyConvertingDetail:
      'पुरानी Office फ़ाइल को बदला जा रहा है ताकि आप उसे यहाँ संपादित कर सकें। मूल फ़ाइल में कोई बदलाव नहीं होता।',
    legacyOdfDetail:
      'OpenDocument फ़ाइल को बदला जा रहा है ताकि आप उसे यहाँ संपादित कर सकें। मूल फ़ाइल में कोई बदलाव नहीं होता।',
    legacyEncrypted:
      '“{name}” पासवर्ड से सुरक्षित है, इसलिए उसे बदला नहीं जा सकता। जिस ऐप में बनी थी उसमें पासवर्ड हटाएँ और फिर खोलें।',
    legacyCorrupt:
      '“{name}” क्षतिग्रस्त है या मान्य {ext} फ़ाइल नहीं है, इसलिए खुल नहीं सकती। मूल फ़ाइल या बैकअप प्रति आज़माएँ।',
    legacyTimeout:
      '“{name}” को बदलने में बहुत समय लगा और उसे रोक दिया गया। फिर कोशिश करें या छोटी प्रति खोलें।',
    legacyFailed: '“{name}” को बदला नहीं जा सका।',
    legacyMissing:
      '“{name}” नहीं खुल सकती क्योंकि इस इंस्टॉलेशन में कन्वर्टर नहीं है। ऐप को दोबारा इंस्टॉल करें।',
    legacyXlsValuesOnly:
      '“{name}” केवल मानों के साथ खोली गई: कन्वर्टर न होने से सूत्र, चार्ट और कुछ फ़ॉर्मैटिंग सुरक्षित नहीं रहती। इन्हें वापस पाने के लिए ऐप को दोबारा इंस्टॉल करें।',
    legacyOdfSimplified:
      '“{name}” को सरल कन्वर्टर से खोला गया है, इसलिए लेआउट मूल फ़ाइल से थोड़ा अलग हो सकता है। पूर्ण रूपांतरण के लिए ऐप को दोबारा इंस्टॉल करें।',
    legacyOdfDropped:
      '“{name}” के कुछ हिस्से शामिल नहीं किए जा सके: {items}। पूर्ण रूपांतरण के लिए ऐप को दोबारा इंस्टॉल करें।',
    legacyOdfListSep: ', ',
    legacyOdfDropFootnotes: 'फ़ुटनोट ({count})',
    legacyOdfDropComments: 'टिप्पणियाँ ({count})',
    legacyOdfDropTextboxesFlattened: 'टेक्स्ट बॉक्स ({count}, सादे पाठ के रूप में दिखाए गए)',
    legacyOdfDropShapes: 'आकृतियाँ ({count})',
    legacyOdfDropImages: 'चित्र ({count})',
    legacyOdfDropObjects: 'एम्बेडेड ऑब्जेक्ट ({count})',
    legacyOdfDropTables: 'तालिकाएँ ({count})',
    legacyOdfDropNestedTables: 'नेस्टेड तालिकाएँ ({count})',
    legacyOdfDropNotes: 'वक्ता नोट्स ({count})',
    legacyOdfDropFramesWithoutGeometry: 'बिना स्थिति वाले फ़्रेम ({count})',
    legacyOdfDropStaleIndexes: 'अनुक्रमणिकाएँ ({count})',
    legacyOdfDropUnhandledBlocks: 'असमर्थित ब्लॉक ({count})',
    legacyOdfDropHeadersFooters: 'हेडर और फ़ुटर ({count})',
    legacyOdfDropTrackedChanges: 'ट्रैक किए गए बदलाव ({count})',
    legacyOdfDropOther: 'अन्य आइटम ({count})',
  },
  'zh-TW': {
    legacyImportConvert: '轉換並開啟',
    legacyImportSkipConfirm: '下次直接轉換，不再提示',
    legacyPptDetail:
      'UniWork Office 編輯的是 .pptx，不是 PowerPoint 97-2003 簡報。投影片、文字、圖形、圖片、表格和背景會保留；備忘稿、動畫、轉場效果和超連結暫不保留。原檔案不會被改動，轉換出的 .pptx 是一個獨立副本，之後的儲存都寫入它。',
    legacyDocDetail:
      'UniWork Office 只編輯 .docx，不編輯 Word 97-2003 舊版 .doc。內文、標題、清單、表格與圖片會轉換過來；註腳、註解與文字方塊不會完整保留。原始檔案不會被修改，轉換後的 .docx 是獨立副本，之後的儲存都寫入它。',
    legacyHwpDetail:
      'UniWork Office 只編輯 .docx，不編輯 HWP。內文、表格、圖片、頁首與頁尾會轉換過來；方程式、註腳與內嵌物件不會轉換，自動編號會變成一般文字。原始檔案不會被修改，轉換後的 .docx 是獨立副本，之後的儲存都寫入它。',
    legacyConvertingMsg: '正在轉換「{name}」…',
    legacyConvertingDetail: '正在把舊版 Office 檔案轉換為可編輯的新格式，原始檔案不會被修改。',
    legacyOdfDetail: '正在把 OpenDocument 檔案轉換為可編輯的新格式，原始檔案不會被修改。',
    legacyEncrypted: '「{name}」設有密碼，無法轉換。請先在原應用程式中移除密碼後再開啟。',
    legacyCorrupt:
      '「{name}」已損毀，或不是有效的 {ext} 檔案，無法開啟。請嘗試使用原始檔案或備份副本。',
    legacyTimeout: '轉換「{name}」耗時過長，已停止。請重試，或改用較小的副本。',
    legacyFailed: '無法轉換「{name}」。',
    legacyMissing: '無法開啟「{name}」：此安裝缺少檔案轉換元件。請重新安裝應用程式。',
    legacyXlsValuesOnly:
      '「{name}」僅以數值開啟：因缺少轉換元件，公式、圖表與部分格式不會保留。重新安裝應用程式即可恢復。',
    legacyOdfSimplified:
      '「{name}」已使用簡化轉換方式開啟，排版可能與原件略有差異。重新安裝應用程式即可恢復完整轉換。',
    legacyOdfDropped:
      '「{name}」中有部分內容未能完整保留：{items}。重新安裝應用程式即可恢復完整轉換。',
    legacyOdfListSep: '、',
    legacyOdfDropFootnotes: '註腳（{count}）',
    legacyOdfDropComments: '註解（{count}）',
    legacyOdfDropTextboxesFlattened: '文字方塊（{count}，已轉為純文字）',
    legacyOdfDropShapes: '圖形（{count}）',
    legacyOdfDropImages: '圖片（{count}）',
    legacyOdfDropObjects: '嵌入物件（{count}）',
    legacyOdfDropTables: '表格（{count}）',
    legacyOdfDropNestedTables: '巢狀表格（{count}）',
    legacyOdfDropNotes: '演講者備忘稿（{count}）',
    legacyOdfDropFramesWithoutGeometry: '未定位的圖文框（{count}）',
    legacyOdfDropStaleIndexes: '目錄與索引（{count}）',
    legacyOdfDropUnhandledBlocks: '不支援的段落區塊（{count}）',
    legacyOdfDropHeadersFooters: '頁首與頁尾（{count}）',
    legacyOdfDropTrackedChanges: '修訂記錄（{count}）',
    legacyOdfDropOther: '其他項目（{count}）',
  },
})

export type LegacyOpenStringKey = keyof typeof legacyOpenStrings.zh

export const tLegacyOpen = createI18n(legacyOpenStrings)
