//! The viewport reader must agree with the package gateway on OOXML booleans.
use std::fs::File;
use std::io::Write;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};
use xlsx_sidecar::{CellRange, CellValue, WorkbookSessions};
use zip::write::SimpleFileOptions;

#[test]
fn reads_boolean_words_and_numeric_forms() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Booleans.xlsx");
    let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
    for (name, body) in [
        ("[Content_Types].xml", r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#),
        ("xl/workbook.xml", r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>"#),
        ("xl/_rels/workbook.xml.rels", r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#),
        ("xl/worksheets/sheet1.xml", r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="b"><v>true</v></c><c r="B1" t="b"><v>false</v></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="b"><v>0</v></c><c r="E1" t="b"><v> TRUE </v></c><c r="F1" t="b"><v> FALSE </v></c></row></sheetData></worksheet>"#),
    ] {
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    let mut sessions = WorkbookSessions::new();
    let book = sessions.open_with_locale(&path, "en", None, &AtomicBool::new(false)).unwrap();
    let range = CellRange { start_row: 0, end_row: 0, start_column: 0, end_column: 5 };
    let deadline = Instant::now() + Duration::from_secs(10);
    let result = loop {
        let result = sessions.read_range(&book.session_id, &book.sheets[0].id, &range).unwrap();
        if result.indexing_complete { break result; }
        assert!(Instant::now() < deadline, "indexing timed out");
        std::thread::sleep(Duration::from_millis(5));
    };
    for (column, expected) in [true, false, true, false, true, false].into_iter().enumerate() {
        let cell = result.cells.iter().find(|cell| cell.column == column).unwrap();
        assert_eq!(cell.value, Some(CellValue::Boolean(expected)), "column {column}");
    }
    sessions.close(&book.session_id).unwrap();
}
