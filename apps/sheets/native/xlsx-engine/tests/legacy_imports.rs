//! Ordinary legacy workbooks must retain their imported formatting/formulas
//! through the package save and the same metadata/range reader used by Sheets.
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use xlsx_sidecar::{CellRange, CellValue, RangeResult, WorkbookMetadata, WorkbookSessions};
use xlsx_sidecar::{archive, convert::convert_to_xlsx};
use zip::write::SimpleFileOptions;

fn entry(path: &Path, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(File::open(path).unwrap()).unwrap();
    let mut xml = String::new();
    zip.by_name(name).unwrap().read_to_string(&mut xml).unwrap();
    xml
}

fn read_first_sheet(path: &Path, range: CellRange) -> (WorkbookMetadata, RangeResult) {
    let mut sessions = WorkbookSessions::new();
    let metadata = sessions
        .open_with_locale(path, "en", None, &AtomicBool::new(false))
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let result = loop {
        let result = sessions
            .read_range(&metadata.session_id, &metadata.sheets[0].id, &range)
            .unwrap();
        if result.indexing_complete {
            break result;
        }
        assert!(Instant::now() < deadline, "sheet indexing did not finish");
        std::thread::sleep(Duration::from_millis(5));
    };
    sessions.close(&metadata.session_id).unwrap();
    (metadata, result)
}

#[test]
fn xls_styles_survive_conversion_save_and_reopen() {
    // Upstream 4b55db9ed fixture: an English banner, a custom numeric suffix,
    // palette fills, borders, a styled blank, a percent and a picture.
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/cell-styles.xls");
    let before = std::fs::read(&source).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let converted = dir.path().join("converted.xlsx");
    let saved = dir.path().join("saved.xlsx");
    convert_to_xlsx(&source, &converted, None).unwrap();
    let styles = entry(&converted, "xl/styles.xml");
    assert!(styles.contains(r#"<name val="Arial"/>"#));
    assert!(styles.contains("<b/>"));
    assert!(styles.contains(r#"<fgColor rgb="FF003366"/>"#));
    assert!(styles.contains(r#"<fgColor rgb="FFFFFF99"/>"#));
    assert!(styles.contains(r#"<bottom style="thick"><color rgb="FFFF0000"/></bottom>"#));
    assert!(styles.contains(r##"formatCode="#,##0.00&quot; TL&quot;""##));
    assert!(styles.contains(r#"<alignment horizontal="center" vertical="center" wrapText="1"/>"#));
    assert!(styles.contains(r#"textRotation="45""#));
    assert!(styles.contains("<strike/>") && styles.contains("<u/>"));
    assert!(styles.contains(r#"numFmtId="9" fontId="#));
    let sheet = entry(&converted, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains(r#"<c r="D3" s=""#));
    assert!(sheet.contains(r#"<col min="1" max="1" width="28"#));
    assert!(sheet.contains(r#"<drawing r:id="rId1"/>"#));
    assert!(!sheet.contains("<f>"), "XLS keeps cached formula values");

    archive::save_archive(&converted, &saved, &[], &[], &[]).unwrap();
    assert_eq!(entry(&saved, "xl/styles.xml"), styles);
    assert_eq!(entry(&saved, "xl/worksheets/sheet1.xml"), sheet);
    assert_eq!(std::fs::read(&source).unwrap(), before);
    let (metadata, result) = read_first_sheet(
        &saved,
        CellRange { start_row: 0, end_row: 2, start_column: 0, end_column: 3 },
    );
    let banner = result.cells.iter().find(|c| c.row == 0 && c.column == 0).unwrap();
    let style = &metadata.styles[banner.style_index.unwrap()];
    assert!(style.bold);
    assert_eq!(style.font_family.as_deref(), Some("Arial"));
    assert_eq!(style.font_color.as_deref(), Some("#FFFFFF"));
    assert_eq!(style.fill_color.as_deref(), Some("#003366"));
    let blank = result.cells.iter().find(|c| c.row == 2 && c.column == 3).unwrap();
    assert!(blank.value.is_none());
    assert!(metadata.styles[blank.style_index.unwrap()].border_bottom.is_some());
    assert!(!result.merges.is_empty());
    assert!(!metadata.visuals.is_empty());
}

#[test]
fn ods_inherited_ranges_survive_conversion_save_and_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("inherited.ods");
    let content: String = include_str!("fixtures/inherited-sheet-ranges.content.xml")
        .lines().map(str::trim).collect();
    let mut zip = zip::ZipWriter::new(File::create(&source).unwrap());
    for (name, body) in [
        ("mimetype", "application/vnd.oasis.opendocument.spreadsheet"),
        ("META-INF/manifest.xml", r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>"#),
        ("content.xml", content.as_str()),
    ] {
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    let before = std::fs::read(&source).unwrap();
    let converted = dir.path().join("converted.xlsx");
    let saved = dir.path().join("saved.xlsx");
    assert_eq!(
        convert_to_xlsx(&source, &converted, None).unwrap().sheets,
        3
    );
    let sheet = entry(&converted, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains(r#"<c r="A1"><f>SUM(Data!A1:B2)</f><v>30</v></c>"#));
    assert!(sheet.contains(r#"<c r="B1"><f>SUM('Data Set'!$A$1:$B$2)</f><v>50</v></c>"#));
    // Explicitly different sheets (including self -> named) still keep only
    // their cached result; the inherited endpoint is not a 3D range.
    assert!(sheet.contains(r#"<c r="C1"><v>80</v></c>"#));
    assert!(sheet.contains(r#"<c r="D1"><v>60</v></c>"#));
    assert!(sheet.contains(r#"<c r="E1"><f>SUM(Data!A1:B2)</f><v>30</v></c>"#));
    archive::save_archive(&converted, &saved, &[], &[], &[]).unwrap();
    assert_eq!(entry(&saved, "xl/worksheets/sheet1.xml"), sheet);
    assert_eq!(std::fs::read(&source).unwrap(), before);
    let (_, result) = read_first_sheet(
        &saved,
        CellRange { start_row: 0, end_row: 0, start_column: 0, end_column: 4 },
    );
    let cell = |col| result.cells.iter().find(|c| c.column == col).unwrap();
    assert_eq!(cell(0).formula.as_deref(), Some("=SUM(Data!A1:B2)"));
    assert_eq!(cell(1).formula.as_deref(), Some("=SUM('Data Set'!$A$1:$B$2)"));
    assert_eq!(cell(2).formula, None);
    assert_eq!(cell(2).value, Some(CellValue::Number(80.0)));
    assert_eq!(cell(3).formula, None);
}
