/**
 * Main-process copy for the UniWork document dialogs (the conflict choice,
 * its discard confirmation, the copy Save As, the close prompt for changes
 * not in UniWork yet). Dialogs without a translation fall back to English.
 */

const en = {
  conflictTitle: 'This document changed in UniWork',
  conflictMessage: 'A newer version of “{title}” was saved in UniWork after you opened it.',
  conflictDetail:
    'Your changes are still on this computer. If you save your version, the other version stays in the document’s version history in UniWork.',
  conflictOverwrite: 'Save my version as the newest version',
  conflictSaveCopy: 'Save a copy on this computer',
  conflictOpenLatest: 'Discard my changes and open the latest',
  conflictLater: 'Decide later',
  discardTitle: 'Discard your changes?',
  discardMessage: 'Your changes to “{title}” will be replaced by the latest version from UniWork.',
  discardDetail: 'This cannot be undone. To keep your changes, save a copy on this computer first.',
  discardConfirm: 'Discard and open the latest',
  discardCancel: 'Cancel',
  copyDialogTitle: 'Save a copy on this computer',
  copySuffix: '(my copy)',
  copyMyVersion: '(my version)',
  viewVersionSuffix: 'version {version}, read-only',
  openLatestFailed: 'Couldn’t open the latest version. Your copy was not changed.',
  copyFailed: 'Couldn’t save the copy there. Choose another folder and try again.',
  closeMessage: 'Changes not saved to UniWork.',
  closeDetail: 'They stay on this computer; open the document again to save them.',
  closeSave: 'Save to UniWork',
  closeAnyway: 'Close anyway',
  closeCancel: 'Cancel',
  mindRunMessage: 'Mind is still working in this document.',
  mindRunDetail: 'Closing stops it. What it has changed so far stays in the document.',
  mindRunClose: 'Stop and close',
  closeResolve: 'Resolve…',
  closeConflictDetail:
    'This document changed in UniWork after you opened it. Resolve it to save your version, or close and keep it on this computer.',
  closeBlockedNotFound:
    'The document can’t be found in UniWork, so your changes can’t be saved there. They stay on this computer.',
  closeBlockedDeleted:
    'The document was deleted in UniWork, so your changes can’t be saved there. They stay on this computer.',
  closeBlockedOther:
    'UniWork isn’t accepting this document right now, so your changes can’t be saved there. They stay on this computer.',
  connectTitle: 'Connect to UniWork',
  connectMessage: 'Connect UniWork Office to {title}?',
  connectDetail:
    'You will sign in again on that server. Documents already on this computer stay here.',
  connectYes: 'Connect',
  connectNo: 'Cancel',
  uploadPickTitle: 'Choose a file to upload',
  uploadPickDocuments: 'Documents',
  uploadPickFolderTitle: 'Choose a folder to upload',
  uploadPickFilesTitle: 'Choose files to upload',
  signOutTitle: 'Sign out of UniWork?',
  signOutBody:
    'Documents with unsaved changes or queued saves: {count}. They stay locked on this computer and only your account can open them again.',
  signOutKeystore:
    'The computer’s keychain is locked, so unsaved changes exist only in open windows. Signing out now discards them; anything already kept encrypted stays. To keep them, unlock the computer first.',
  signOutGo: 'Sign out',
  signOutBack: 'Back',
  switchLostTitle: 'Some unsaved changes of the previous account were lost',
  switchLostBody:
    'Another account signed in on this computer, so the previous account was locked. Documents whose unsaved changes could not be kept: {count}. Everything else stays locked on this computer for that account.',
  switchLostOk: 'OK',
}

type Key = keyof typeof en

const vi = {
  conflictTitle: 'Tài liệu đã thay đổi trên UniWork',
  conflictMessage: 'Một phiên bản mới hơn của “{title}” đã được lưu trên UniWork sau khi bạn mở.',
  conflictDetail:
    'Các thay đổi của bạn vẫn còn trên máy này. Nếu bạn lưu phiên bản của mình, phiên bản kia vẫn được giữ trong lịch sử phiên bản của tài liệu trên UniWork.',
  conflictOverwrite: 'Lưu phiên bản của tôi thành phiên bản mới nhất',
  conflictSaveCopy: 'Lưu một bản sao trên máy này',
  conflictOpenLatest: 'Bỏ thay đổi của tôi và mở bản mới nhất',
  conflictLater: 'Để sau',
  discardTitle: 'Bỏ các thay đổi của bạn?',
  discardMessage:
    'Các thay đổi của bạn trong “{title}” sẽ được thay bằng phiên bản mới nhất từ UniWork.',
  discardDetail:
    'Không thể hoàn tác. Nếu muốn giữ các thay đổi, hãy lưu một bản sao trên máy này trước.',
  discardConfirm: 'Bỏ thay đổi và mở bản mới nhất',
  discardCancel: 'Hủy',
  copyDialogTitle: 'Lưu một bản sao trên máy này',
  copySuffix: '(bản của tôi)',
  copyMyVersion: '(bản của tôi)',
  viewVersionSuffix: 'phiên bản {version}, chỉ đọc',
  openLatestFailed: 'Không mở được phiên bản mới nhất. Bản của bạn vẫn giữ nguyên.',
  copyFailed: 'Không lưu được bản sao vào đó. Hãy chọn thư mục khác rồi thử lại.',
  closeMessage: 'Thay đổi chưa được lưu lên UniWork.',
  closeDetail: 'Các thay đổi vẫn còn trên máy này; hãy mở lại tài liệu để lưu chúng.',
  closeSave: 'Lưu lên UniWork',
  closeAnyway: 'Vẫn đóng',
  closeCancel: 'Hủy',
  mindRunMessage: 'Mind đang làm việc trong tài liệu này.',
  mindRunDetail: 'Đóng thì Mind dừng. Những gì đã sửa vẫn còn trong tài liệu.',
  mindRunClose: 'Dừng và đóng',
  closeResolve: 'Giải quyết…',
  closeConflictDetail:
    'Tài liệu đã thay đổi trên UniWork sau khi bạn mở. Hãy giải quyết để lưu phiên bản của bạn, hoặc đóng và giữ nó trên máy này.',
  closeBlockedNotFound:
    'Không tìm thấy tài liệu trên UniWork nên không thể lưu thay đổi lên đó. Các thay đổi vẫn còn trên máy này.',
  closeBlockedDeleted:
    'Tài liệu đã bị xóa trên UniWork nên không thể lưu thay đổi lên đó. Các thay đổi vẫn còn trên máy này.',
  closeBlockedOther:
    'UniWork hiện không nhận tài liệu này nên không thể lưu thay đổi lên đó. Các thay đổi vẫn còn trên máy này.',
  connectTitle: 'Kết nối UniWork',
  connectMessage: 'Kết nối UniWork Office tới {title}?',
  connectDetail: 'Bạn sẽ đăng nhập lại trên máy chủ đó. Tài liệu đã có trên máy này vẫn được giữ.',
  connectYes: 'Kết nối',
  connectNo: 'Hủy',
  uploadPickTitle: 'Chọn tệp để tải lên',
  uploadPickDocuments: 'Tài liệu',
  uploadPickFolderTitle: 'Chọn thư mục để tải lên',
  uploadPickFilesTitle: 'Chọn các tệp để tải lên',
  signOutTitle: 'Đăng xuất khỏi UniWork?',
  signOutBody:
    'Tài liệu còn thay đổi chưa lưu hoặc lần lưu đang chờ: {count}. Chúng được giữ khóa trên máy này và chỉ tài khoản của bạn mở lại được.',
  signOutKeystore:
    'Kho khóa của máy đang khóa nên thay đổi chưa lưu chỉ còn trong cửa sổ đang mở. Đăng xuất bây giờ sẽ bỏ các thay đổi đó; những gì đã được giữ mã hóa vẫn còn. Muốn giữ chúng, hãy mở khóa máy trước.',
  signOutGo: 'Đăng xuất',
  signOutBack: 'Quay lại',
  switchLostTitle: 'Một số thay đổi chưa lưu của tài khoản trước đã mất',
  switchLostBody:
    'Một tài khoản khác đã đăng nhập trên máy này nên tài khoản trước đã được khóa. Tài liệu có thay đổi chưa lưu không giữ lại được: {count}. Mọi thứ khác vẫn được giữ khóa trên máy này cho tài khoản đó.',
  switchLostOk: 'Đã hiểu',
} satisfies Record<Key, string>

const hu = {
  conflictTitle: 'A dokumentum megváltozott a UniWorkben',
  conflictMessage: 'A megnyitás óta a(z) „{title}” újabb verzióját mentették a UniWorkbe.',
  conflictDetail:
    'A módosításai megmaradtak ezen a számítógépen. Ha a saját verzióját menti, a másik verzió elérhető marad a dokumentum verzióelőzményeiben a UniWorkben.',
  conflictOverwrite: 'Saját verzió mentése legújabbként',
  conflictSaveCopy: 'Másolat mentése erre a számítógépre',
  conflictOpenLatest: 'Saját módosítások elvetése és a legújabb verzió megnyitása',
  conflictLater: 'Döntés később',
  discardTitle: 'Elveti a módosításait?',
  discardMessage:
    'A(z) „{title}” dokumentumon végzett módosításait felváltja a UniWorkben lévő legújabb verzió.',
  discardDetail:
    'Ez nem vonható vissza. Ha meg szeretné tartani a módosításait, előbb mentsen másolatot erre a számítógépre.',
  discardConfirm: 'Elvetés és a legújabb verzió megnyitása',
  discardCancel: 'Mégse',
  copyDialogTitle: 'Másolat mentése erre a számítógépre',
  copySuffix: '(saját másolat)',
  copyMyVersion: '(saját verzió)',
  viewVersionSuffix: '{version}. verzió, csak olvasható',
  openLatestFailed: 'Nem sikerült megnyitni a legújabb verziót. Az Ön példánya nem változott.',
  copyFailed: 'Ide nem sikerült másolatot menteni. Válasszon másik mappát, és próbálja újra.',
  closeMessage: 'A módosítások még nincsenek mentve a UniWorkbe.',
  closeDetail:
    'A módosítások ezen a számítógépen maradnak. A mentéshez nyissa meg újra a dokumentumot.',
  closeSave: 'Mentés a UniWorkbe',
  closeAnyway: 'Bezárás így is',
  closeCancel: 'Mégse',
  mindRunMessage: 'A Mind még dolgozik ebben a dokumentumban.',
  mindRunDetail: 'Bezáráskor leáll. Az eddigi módosításai a dokumentumban maradnak.',
  mindRunClose: 'Leállítás és bezárás',
  closeResolve: 'Ütközés feloldása…',
  closeConflictDetail:
    'A dokumentum a megnyitás óta megváltozott a UniWorkben. Oldja fel az ütközést a saját verziója mentéséhez, vagy zárja be a dokumentumot, és őrizze meg a saját példányát ezen a számítógépen.',
  closeBlockedNotFound:
    'A dokumentum nem található a UniWorkben, ezért a módosításai nem menthetők oda. Ezen a számítógépen megmaradnak.',
  closeBlockedDeleted:
    'A dokumentumot törölték a UniWorkben, ezért a módosításai nem menthetők oda. Ezen a számítógépen megmaradnak.',
  closeBlockedOther:
    'A UniWork jelenleg nem fogadja ezt a dokumentumot, így a módosítások nem menthetők oda. Ezen a számítógépen megmaradnak.',
  connectTitle: 'Csatlakozás a UniWorkhöz',
  connectMessage: 'Csatlakoztatja a UniWork Office-t ehhez a kiszolgálóhoz: {title}?',
  connectDetail:
    'Azon a kiszolgálón újra be kell jelentkeznie. A számítógépen lévő dokumentumok itt maradnak.',
  connectYes: 'Csatlakozás',
  connectNo: 'Mégse',
  uploadPickTitle: 'Feltöltendő fájl kiválasztása',
  uploadPickDocuments: 'Dokumentumok',
  uploadPickFolderTitle: 'Feltöltendő mappa kiválasztása',
  uploadPickFilesTitle: 'Feltöltendő fájlok kiválasztása',
  signOutTitle: 'Kijelentkezik a UniWorkből?',
  signOutBody:
    'Nem mentett módosításokat tartalmazó vagy mentésre váró dokumentumok száma: {count}. Ezek zárolva maradnak ezen a számítógépen, és csak az Ön fiókjával nyithatók meg újra.',
  signOutKeystore:
    'A számítógép kulcstárolója zárolva van, ezért a nem mentett módosítások csak a nyitott ablakokban vannak meg. Ha most kijelentkezik, ezek elvesznek; a már titkosítva tárolt adatok megmaradnak. A módosítások megtartásához először oldja fel a számítógép zárolását.',
  signOutGo: 'Kijelentkezés',
  signOutBack: 'Vissza',
  switchLostTitle: 'Az előző fiók egyes nem mentett módosításai elvesztek',
  switchLostBody:
    'Másik fiókkal jelentkeztek be ezen a számítógépen, ezért az előző fiók zárolva van. Ennyi dokumentum nem mentett módosításait nem sikerült megőrizni: {count}. Minden más az előző fiókhoz zárolva marad ezen a számítógépen.',
  switchLostOk: 'Rendben',
} satisfies Record<Key, string>

export const UNIWORK_DOC_STRINGS = { en, vi, hu } as const

export function tUniworkDocs(
  lang: string,
  key: Key,
  params: { title?: string; count?: number; version?: number } = {},
): string {
  const table: Record<Key, string> =
    UNIWORK_DOC_STRINGS[lang === 'hu' || lang === 'vi' ? lang : 'en']
  return table[key]
    .replace('{title}', params.title ?? '')
    .replace('{count}', String(params.count ?? 0))
    .replace('{version}', String(params.version ?? 0))
}
