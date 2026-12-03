import type { zh } from './zh'

export const ja = {
  ribbonTabFormDesign: 'フォームデザイン',
  formDesignText: 'テキストフィールド',
  formDesignTextHint:
    'ページ上でクリックまたはドラッグして、入力可能なテキストフィールドを追加します',
  formDesignCheckbox: 'チェックボックス',
  formDesignCheckboxHint: 'ページ上でクリックまたはドラッグして、チェックボックスを追加します',
  formDesignSignature: '署名フィールド',
  formDesignSignatureHint: 'ページ上でクリックまたはドラッグして、署名フィールドを追加します',
  formDesignDelete: 'フィールドを削除',
  formDesignDeleted: 'フィールドを削除しました',
  formDesignPending: '新しいフィールド {count} 個は、保存時に PDF に書き込まれます',
  formDesignEmptyHint: 'フィールドの種類を選び、ページ上でクリックまたはドラッグしてください',
  formDesignRequired: '必須',
  formDesignMultiLine: '複数行',
  formDesignDefaultValue: '既定値',
  formDesignDefaultChecked: '既定でチェック',
  formDesignNameInvalid: 'フィールド名は一意である必要があり、「.」「/」「\\」は使用できません',
  formDesignExportValueTaken:
    '同じラジオグループ内の各ボタンには、空ではない一意の選択肢の値が必要です',
  formDesignOptionsEmpty: 'ドロップダウンには少なくとも 1 つの選択肢が必要です',
  formDesignRadio: 'ラジオボタン',
  formDesignRadioHint:
    'クリックまたはドラッグしてラジオボタンを追加します。続けて追加したボタンは同じグループ（同じ名前）になります',
  formDesignChoice: 'ドロップダウン',
  formDesignChoiceHint: 'ページ上でクリックまたはドラッグして、ドロップダウンリストを追加します',
  formDesignDate: '日付フィールド',
  formDesignDateHint:
    'ページ上でクリックまたはドラッグして、書式を確認する日付フィールドを追加します',
  formDesignExportValue: '選択肢の値',
  formDesignRadioGroupHint: 'フィールド名が同じボタンは 1 つのグループになります',
  formDesignOptions: '選択肢（1 行に 1 つ）',
  formDesignDateFormat: '日付の書式',
  formDesignDetect: '自動検出',
  formDesignDetecting: '検出中…',
  formDesignDetectHint:
    '各ページの記入欄、枠、「ラベル:」の後の空白を探してフィールドを追加します。確認して不要なものを削除してください',
  formDesignDetected:
    '{count} 個のフィールドを検出して追加しました。必要に応じて調整または削除してください',
  formDesignDetectedNone: 'フィールドに変換できる記入欄や枠が見つかりませんでした',
  formDesignArrange: '配置',
  formDesignArrangeHint:
    '選択したフィールドを整列、均等配置、またはサイズ変更します（Shift またはドラッグで複数選択）',
  formDesignAlignLeft: '左揃え',
  formDesignAlignCenterH: '左右中央揃え',
  formDesignAlignRight: '右揃え',
  formDesignAlignTop: '上揃え',
  formDesignAlignCenterV: '上下中央揃え',
  formDesignAlignBottom: '下揃え',
  formDesignDistributeH: '左右に整列',
  formDesignDistributeV: '上下に整列',
  formDesignSameWidth: '幅を揃える',
  formDesignSameHeight: '高さを揃える',
  formDesignSameSize: 'サイズを揃える',
  formDesignProperties: 'プロパティ',
  formDesignCopy: 'コピー',
  formDesignPaste: '貼り付け',
  formDesignDuplicate: '複製',
  formDesignKeepTool: '続けて追加',
  formDesignKeepToolHint:
    '配置後もフィールドツールを有効にします（または Ctrl/⌘ を押したままにします）',
  formDesignPreview: 'プレビュー',
  formDesignPreviewHint:
    '閲覧者としてフォームへの入力を試します。もう一度切り替えると編集を続けられます',
  formDesignPreviewOn:
    'プレビュー: フィールドに試しに入力し、編集するにはプレビューをオフにしてください',
  formDesignPlaceHint:
    'ページ上でクリックまたはドラッグしてフィールドを配置します。Esc でキャンセルします',
  formDesignDone: '完了',
  formDateInvalid: '{format} の形式で日付を入力してください',
  formDatePick: '日付を選択',
  formDesignCancel: 'キャンセル',
  formDesignExistingHint: '保存済みフィールド: 移動、サイズ変更、必須への変更、または削除',
  formDesignSignedLocked:
    'このフィールドは署名済みです。移動または削除する前に署名を消去してください',
} satisfies Record<keyof typeof zh, string>
