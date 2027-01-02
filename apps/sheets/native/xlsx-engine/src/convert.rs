//! Legacy-format import: reads an .xls (or anything calamine understands)
//! and writes a minimal .xlsx with values, formulas, and date number formats.
//! What the binary layer of an .xls holds beyond cells comes along too — the
//! drawing group's embedded pictures with their anchors, merges, column
//! widths, hand-set row heights, fonts, fills, borders, alignment and number
//! formats (see `xls_biff`, `xls_styles` and `escher`). Charts and conditional
//! formats are not carried over — the converted file is a fresh workbook,
//! not a byte-preserving edit. ODF arrives in its own reference dialect, so
//! formulas go through `odf::translate_formula` first and any that cannot be
//! proven correct keep only their cached result; an `.ods` package's column
//! widths, hand-set row heights, merges, page header/footer and cell formats
//! come from its own XML (see `ods_layout`).

use std::collections::HashMap;
use std::fs::File;
use std::io::{Cursor, Read, Seek, Write};
use std::path::Path;

use calamine::{
    Data, Dimensions, Reader, Sheets, Xls, Xlsb, Xlsx, open_workbook, open_workbook_auto,
};

use crate::SidecarError;
use crate::escher::{self, Blip, BlipKind};
use crate::ods_layout::OdsWorkbookLayout;
use crate::spreadsheetml;
use crate::xls_biff::{self, XlsBinary, XlsSheetBinary, XlsSheetProtection};
use crate::xls_crypt::{self, Unlock};
use crate::xls_styles::XlsStyles;
use crate::xlsx_package::{
    STYLES_XML, SheetArt, SheetSpec, cell_reference, escape_xml, iso_serial, worksheet_document,
    write_package,
};

/// `s` indices the converter wrote: per cell, per row, and the column spans.
#[derive(Default)]
struct SheetStyles {
    cells: HashMap<(u32, u32), u16>,
    rows: HashMap<u32, u16>,
    /// plain format -> (short date, date+time) twins: a date value in a
    /// styled cell keeps the style and gains the date format (ODS)
    date_variants: HashMap<u16, (u16, u16)>,
}

/// What a workbook encrypted with a password of its owner's choosing reports
/// without it. Seen only where nobody asks for the password, as in a merge.
const OPEN_PASSWORD_MESSAGE: &str = "This workbook is encrypted and needs a password to open. \
     Save it without the open password and try again.";

pub struct ConvertResult {
    pub sheets: usize,
    pub cells: usize,
}

/// Why the reader refused a file, when the refusal is about the container and
/// a friendlier sentence helps. `None` keeps the reader's own error.
///
/// Legacy workbooks are OLE2/CFB containers; a file that starts with anything
/// else was renamed rather than exported. Excel sniffs content over extension
/// and opens plenty of those happily, so the reader's `Invalid OLE (signature
/// ...)` tells the person holding the file nothing they can act on.
///
/// An XML spreadsheet is not one of these: genoffice#2044 reads it directly,
/// and this only has to speak about files no reader should open at all.
fn unreadable_container_hint(source: &Path) -> Option<String> {
    let mut head = [0u8; 1024];
    let read = File::open(source).ok()?.read(&mut head).ok()?;
    let head = &head[..read];
    if head.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
        // a real CFB container: whatever is wrong inside is the reader's to explain
        return None;
    }
    let text = String::from_utf8_lossy(head);
    let trimmed = text.trim_start_matches('\u{FEFF}').trim_start();
    if !trimmed.starts_with("<?xml") && !trimmed.starts_with('<') {
        return None;
    }
    let first_line = trimmed.lines().next().unwrap_or("").trim();
    let first_line = if first_line.chars().count() > 60 {
        let cut: String = first_line.chars().take(60).collect();
        format!("{cut}…")
    } else {
        first_line.to_string()
    };
    Some(format!(
        "This file is not a workbook container: its content is text or XML rather than \
         an Excel workbook package, and it begins with \"{first_line}\"."
    ))
}

// BIFF8 stores Unicode strings with per-string compression flags. With
// calamine 0.38 a Windows-1252 CODEPAGE can override those flags and turn
// UTF-16LE into mojibake. Keep legacy code pages for pre-BIFF8 workbooks.
fn biff8_1252(mut data: &[u8]) -> bool {
    if !data.starts_with(&[0x09, 0x08, 0x10, 0, 0, 6, 5, 0]) {
        return false;
    }
    while let [a, b, lo, hi, rest @ ..] = data {
        let len = u16::from_le_bytes([*lo, *hi]) as usize;
        let Some((payload, next)) = rest.split_at_checked(len) else {
            return false;
        };
        match u16::from_le_bytes([*a, *b]) {
            0x0042 => return payload == 1252u16.to_le_bytes(),
            0x000a | 0x002f => return false, // EOF or FILEPASS
            _ => data = next,
        }
    }
    false
}

fn needs_unicode_override(source: &Path) -> Option<bool> {
    let mut prefix = [0; 512];
    if let Ok(mut ole) = cfb::CompoundFile::open(File::open(source).ok()?) {
        let mut stream = ole.open_stream("/Workbook").ok()?;
        stream.read_exact(&mut prefix).ok()?;
    } else {
        // Some Java Excel API files have an out-of-order CFB directory.
        // Only probe the first sector for this known layout. Calamine
        // still reads and validates the actual workbook stream.
        let mut file = File::open(source).ok()?;
        file.read_exact(&mut prefix).ok()?;
        if !prefix.starts_with(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
            || prefix[30..32] != [9, 0]
        {
            return None;
        }
        file.read_exact(&mut prefix).ok()?;
        if !prefix[40..].starts_with(b"Java Excel API") {
            return None;
        }
    }
    Some(biff8_1252(&prefix))
}

fn open_import(source: &Path) -> Result<Sheets<std::io::BufReader<File>>, calamine::Error> {
    if source
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("xls"))
        && needs_unicode_override(source) == Some(true)
    {
        let mut options = calamine::XlsOptions::default();
        options.force_codepage = Some(1200);
        let reader = std::io::BufReader::new(File::open(source)?);
        return Ok(Sheets::Xls(calamine::Xls::new_with_options(
            reader, options,
        )?));
    }
    open_workbook_auto(source)
}

/// The workbook stream of an .xls that carries a FILEPASS record, read whole.
fn encrypted_stream(source: &Path) -> Option<Vec<u8>> {
    let mut container = cfb::CompoundFile::open(File::open(source).ok()?).ok()?;
    let mut stream = ["/Workbook", "/Book"]
        .into_iter()
        .find_map(|name| container.open_stream(name).ok())?;
    let mut data = Vec::new();
    Read::by_ref(&mut stream)
        .take(512)
        .read_to_end(&mut data)
        .ok()?;
    if !xls_crypt::has_filepass(&data) {
        return None;
    }
    stream.read_to_end(&mut data).ok()?;
    Some(data)
}

/// calamine refuses every encrypted stream and reads only from a container,
/// so a decrypted stream goes to it in a container of its own.
fn open_unlocked(stream: &[u8]) -> Result<Sheets<Cursor<Vec<u8>>>, calamine::Error> {
    // calamine wants a mini stream in a version 4 container, and a workbook
    // past the mini stream cutoff leaves none
    let mut container =
        cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(Vec::new()))?;
    container.create_stream("/Workbook")?.write_all(stream)?;
    container.flush()?;
    let mut options = calamine::XlsOptions::default();
    if biff8_1252(&stream[..stream.len().min(512)]) {
        options.force_codepage = Some(1200);
    }
    Ok(Sheets::Xls(calamine::Xls::new_with_options(
        container.into_inner(),
        options,
    )?))
}

/// `password` opens an .xls that is encrypted with a password of its owner's
/// choosing. The converted file is not encrypted.
pub fn convert_to_xlsx(
    source: &Path,
    target: &Path,
    password: Option<&str>,
) -> Result<ConvertResult, SidecarError> {
    let odf = source
        .extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| x.eq_ignore_ascii_case("ods") || x.eq_ignore_ascii_case("ots"));
    if odf {
        let (workbook, layout) = crate::odf_input::open(source)?;
        return write_converted_workbook(Sheets::Ods(workbook), None, layout, target);
    }
    let unreadable = |error: calamine::Error| {
        SidecarError::Workbook(format!("Unable to read the workbook: {error}"))
    };
    if let Some(mut stream) = encrypted_stream(source) {
        if xls_crypt::unlock(&mut stream) == Unlock::Locked {
            let Some(password) = password else {
                return Err(SidecarError::Password(OPEN_PASSWORD_MESSAGE));
            };
            if xls_crypt::unlock_with(&mut stream, password) == Unlock::Locked {
                return Err(SidecarError::Password("The password is incorrect."));
            }
        }
        let workbook = open_unlocked(&stream).map_err(unreadable)?;
        let binary = xls_biff::walk(&stream);
        drop(stream);
        return write_converted_workbook(workbook, Some(binary), None, target);
    }
    // For an unknown extension calamine also tries ODS by content. Keep its
    // other probes, but never allow that last probe to bypass the grid budget.
    let ext = source
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or_default();
    let opened = if matches!(ext, "xls" | "xla" | "xlsx" | "xlsm" | "xlam" | "xlsb")
        || (ext.eq_ignore_ascii_case("xls") && needs_unicode_override(source) == Some(true))
    {
        open_import(source)
    } else if let Ok(w) = open_workbook::<Xls<_>, _>(source) {
        Ok(Sheets::Xls(w))
    } else if let Ok(w) = open_workbook::<Xlsx<_>, _>(source) {
        Ok(Sheets::Xlsx(w))
    } else if let Ok(w) = open_workbook::<Xlsb<_>, _>(source) {
        Ok(Sheets::Xlsb(w))
    } else if let Ok((w, layout)) = crate::odf_input::open(source) {
        return write_converted_workbook(Sheets::Ods(w), None, layout, target);
    } else {
        Err(calamine::Error::Msg("Cannot detect file format"))
    };
    let workbook = match opened {
        Ok(workbook) => workbook,
        Err(error) => {
            // Excel opens an XML spreadsheet saved under a legacy name by
            // sniffing content rather than extension, so one reaches here with
            // nothing in its header for calamine to go on. The SpreadsheetML
            // importer is the only reader that can still make sense of it;
            // the container hint below covers everything left over.
            if spreadsheetml::probe(source) {
                return spreadsheetml::convert_to_xlsx(source, target);
            }
            return Err(SidecarError::Workbook(
                match unreadable_container_hint(source) {
                    Some(hint) => hint,
                    None => format!("Unable to read the workbook: {error}"),
                },
            ));
        }
    };
    let binary = if matches!(workbook, Sheets::Xls(_)) {
        xls_biff::read_xls_binary(source)
    } else {
        None
    };
    write_converted_workbook(workbook, binary, None, target)
}

fn write_converted_workbook<R: Read + Seek>(
    mut workbook: Sheets<R>,
    binary: Option<xls_biff::XlsBinary>,
    // ODF keeps its layout beside the cells calamine reads
    ods: Option<OdsWorkbookLayout>,
    target: &Path,
) -> Result<ConvertResult, SidecarError> {
    let names = workbook.sheet_names().to_vec();
    if names.is_empty() {
        return Err(SidecarError::Workbook("The workbook has no sheets.".into()));
    }
    let is_odf = matches!(workbook, Sheets::Ods(_));
    let is_xls = matches!(workbook, Sheets::Xls(_));
    let mut sheet_xmls: Vec<String> = Vec::new();
    let mut cells = 0usize;
    for (index, name) in names.iter().enumerate() {
        let range = workbook
            .worksheet_range(name)
            .map_err(|error| SidecarError::Workbook(format!("Sheet {name}: {error}")))?;
        // calamine 0.36.0's BIFF8 (`Sheets::Xls`) formula parser fails to mask
        // `ColRelU` flag bits (`0xC000`) on `PtgArea` (`SUM(B2:B4)` ->
        // `SUM($USN$2:$USN$4)`), corrupts `PtgRef3d` columns with `colu << 2`
        // and omits quotes around sheet names with spaces/diacritics, and emits
        // literal `"Unrecognised formula ..."` strings on unsupported tokens.
        // Keep the cached cell values from `worksheet_range` and omit `<f>` for
        // `.xls` so converted workbooks never carry corrupted formulas.
        let formulas = if is_xls {
            None
        } else {
            workbook.worksheet_formula(name).ok()
        };
        let mut formula_map: HashMap<(u32, u32), String> = HashMap::new();
        if let Some(formula_range) = formulas {
            let (start_row, start_col) = formula_range.start().unwrap_or((0, 0));
            for (row, column, formula) in formula_range.used_cells() {
                let formula = if is_odf {
                    crate::odf::translate_formula(formula)
                } else {
                    Some(formula.to_owned())
                };
                if let Some(formula) = formula.filter(|f| !f.is_empty()) {
                    formula_map
                        .insert((start_row + row as u32, start_col + column as u32), formula);
                }
            }
        }
        let sheet_binary = binary.as_ref().and_then(|b| b.sheets.get(index));
        let styles = binary.as_ref().map(|b| &b.styles);
        let ods_sheet = ods.as_ref().and_then(|layout| layout.sheets.get(index));
        let columns = match (sheet_binary, styles) {
            (Some(sheet), Some(styles)) => cols_xml(sheet, styles),
            _ => ods_sheet
                .map(|layout| layout.cols_xml.clone())
                .unwrap_or_default(),
        };
        let sheet_styles = match (sheet_binary, styles) {
            (Some(sheet), Some(styles)) => sheet_styles(sheet, styles),
            _ => match (ods_sheet, &ods) {
                (Some(sheet), Some(workbook)) => SheetStyles {
                    cells: sheet.cell_styles.clone(),
                    rows: HashMap::new(),
                    date_variants: workbook.date_variants.clone(),
                },
                _ => SheetStyles::default(),
            },
        };
        let heights = match sheet_binary {
            Some(sheet) => sheet
                .row_heights
                .iter()
                .map(|(row, twips, custom)| (*row, (*twips, *custom)))
                .collect(),
            None => ods_sheet
                .map(|layout| layout.row_heights.clone())
                .unwrap_or_default(),
        };
        let mut tail = match &mut workbook {
            Sheets::Xls(reader) => {
                merges_xml(&reader.merge_cells_by_sheet_name(name).unwrap_or_default())
            }
            _ => ods_sheet
                .map(|layout| format!("{}{}", layout.merges_xml, layout.header_footer_xml))
                .unwrap_or_default(),
        };
        // protecting a sheet whose unlocked cells are not all carried over
        // would lock the cells its author left open
        if let Some(sheet) = sheet_binary
            && styles.is_some_and(|styles| locks_carried(sheet, styles))
        {
            tail.insert_str(0, &sheet_protection_xml(&sheet.protection));
        }
        if sheet_binary.is_some_and(|sheet| sheet.drawing.is_some()) {
            // the drawing part is written beside this sheet, always rId1 there
            tail.push_str(r#"<drawing r:id="rId1"/>"#);
        }
        let (xml, sheet_cells) = worksheet_xml(
            &range,
            &formula_map,
            &columns,
            &tail,
            &heights,
            &sheet_styles,
        );
        cells += sheet_cells;
        sheet_xmls.push(xml);
    }

    let mut media_names: HashMap<usize, String> = HashMap::new();
    let art: Vec<Option<SheetArt>> = names
        .iter()
        .enumerate()
        .map(|(index, _)| {
            let binary = binary.as_ref()?;
            let sheet = binary.sheets.get(index)?;
            let drawing = sheet.drawing.as_ref()?;
            sheet_art(sheet, drawing, &binary.blips, &mut media_names)
        })
        .collect();

    let sheets: Vec<SheetSpec> = names
        .iter()
        .map(|name| SheetSpec {
            name: name.clone(),
            state: None,
        })
        .collect();
    let styles_xml = match (&binary, &ods) {
        (Some(binary), _) if !binary.styles.is_empty() => binary.styles.styles_xml(),
        (_, Some(ods)) => ods.styles_xml.clone(),
        _ => STYLES_XML.to_string(),
    };
    let workbook_head = binary.as_ref().map(workbook_head_xml).unwrap_or_default();
    write_package(
        target,
        &sheets,
        &workbook_head,
        "",
        &sheet_xmls,
        &art,
        &styles_xml,
    )?;
    Ok(ConvertResult {
        sheets: names.len(),
        cells,
    })
}

/// Whether every cell the source leaves unlocked is unlocked in the converted
/// sheet. A cell without a style of its own is locked there, so the default
/// XF must be locked, and an unlocked column must be one `cols_xml` writes:
/// one with a COLINFO of the same span.
fn locks_carried(sheet: &XlsSheetBinary, styles: &XlsStyles) -> bool {
    let locked = |ixfe: u16| styles.xfs.get(usize::from(ixfe)).map(|xf| xf.locked);
    locked(default_xf(styles)) == Some(true)
        && sheet.col_styles.iter().all(|(first, last, ixfe)| {
            locked(*ixfe) != Some(false)
                || (first <= last
                    && sheet
                        .col_infos
                        .iter()
                        .any(|(f, l, _)| f == first && l == last))
        })
}

/// `<fileSharing>` and `<workbookProtection>`, in schema order, for a workbook
/// that reserves writing or protects its structure or windows. Both password
/// attributes take the 16-bit hash the .xls records already hold.
fn workbook_head_xml(binary: &XlsBinary) -> String {
    let mut xml = String::new();
    let sharing = &binary.sharing;
    if sharing.read_only_recommended || sharing.password != 0 {
        xml.push_str("<fileSharing");
        if sharing.read_only_recommended {
            xml.push_str(r#" readOnlyRecommended="1""#);
        }
        if !sharing.user_name.is_empty() {
            xml.push_str(&format!(
                r#" userName="{}""#,
                escape_xml(&sharing.user_name)
            ));
        }
        if sharing.password != 0 {
            xml.push_str(&format!(
                r#" reservationPassword="{:04X}""#,
                sharing.password
            ));
        }
        xml.push_str("/>");
    }
    let protection = &binary.protection;
    if protection.structure || protection.windows {
        xml.push_str("<workbookProtection");
        if protection.password != 0 {
            xml.push_str(&format!(
                r#" workbookPassword="{:04X}""#,
                protection.password
            ));
        }
        if protection.structure {
            xml.push_str(r#" lockStructure="1""#);
        }
        if protection.windows {
            xml.push_str(r#" lockWindows="1""#);
        }
        xml.push_str("/>");
    }
    xml
}

/// `<sheetProtection>` for a protected sheet. Its attributes name what is
/// locked, so an action the source allows is spelled `0`; only the ones that
/// differ from the schema defaults are written.
fn sheet_protection_xml(protection: &XlsSheetProtection) -> String {
    if !protection.protected {
        return String::new();
    }
    let mut xml = String::from("<sheetProtection");
    if protection.password != 0 {
        xml.push_str(&format!(r#" password="{:04X}""#, protection.password));
    }
    xml.push_str(r#" sheet="1""#);
    if protection.objects {
        xml.push_str(r#" objects="1""#);
    }
    if protection.scenarios {
        xml.push_str(r#" scenarios="1""#);
    }
    // (EnhancedProtection bit, attribute, locked unless stated otherwise)
    const ACTIONS: [(u16, &str, bool); 13] = [
        (2, "formatCells", true),
        (3, "formatColumns", true),
        (4, "formatRows", true),
        (5, "insertColumns", true),
        (6, "insertRows", true),
        (7, "insertHyperlinks", true),
        (8, "deleteColumns", true),
        (9, "deleteRows", true),
        (10, "selectLockedCells", false),
        (11, "sort", true),
        (12, "autoFilter", true),
        (13, "pivotTables", true),
        (14, "selectUnlockedCells", false),
    ];
    // a sheet protected before these options existed lets cells be selected
    let allowed = protection.allowed.unwrap_or(1 << 10 | 1 << 14);
    for (bit, name, locked_by_default) in ACTIONS {
        let locked = allowed & (1 << bit) == 0;
        if locked != locked_by_default {
            xml.push_str(&format!(r#" {name}="{}""#, u8::from(locked)));
        }
    }
    xml.push_str("/>");
    xml
}

/// `<mergeCells>` for the ranges calamine reports, or nothing at zero.
fn merges_xml(merges: &[Dimensions]) -> String {
    if merges.is_empty() {
        return String::new();
    }
    let cells: String = merges
        .iter()
        .map(|range| {
            format!(
                r#"<mergeCell ref="{}:{}"/>"#,
                cell_reference(range.start.0, range.start.1),
                cell_reference(range.end.0, range.end.1),
            )
        })
        .collect();
    format!(
        r#"<mergeCells count="{}">{cells}</mergeCells>"#,
        merges.len()
    )
}

/// `<cols>` from the sheet's COLINFO entries. LibreOffice echoes the sheet's
/// default width as one span covering every column; a span that wide is the
/// default, not a custom width, and goes back out only through the anchor
/// arithmetic — unless it leaves its columns unlocked, which only their style
/// says.
fn cols_xml(sheet: &XlsSheetBinary, styles: &XlsStyles) -> String {
    let entries: String = sheet
        .col_infos
        .iter()
        .filter(|(first, last, _)| *first <= *last && *first < 16384)
        .filter_map(|(first, last, width)| {
            let ixfe = sheet
                .col_styles
                .iter()
                .find(|(f, l, _)| f == first && l == last)
                .map(|(_, _, ixfe)| *ixfe);
            let wide = *last >= CUSTOM_COLUMN_LIMIT;
            let unlocked = ixfe
                .and_then(|ixfe| styles.xfs.get(usize::from(ixfe)))
                .is_some_and(|xf| !xf.locked);
            if wide && !unlocked {
                return None;
            }
            let style = ixfe
                .and_then(|ixfe| styles.cell_style(ixfe))
                .map(|s| format!(r#" style="{s}""#))
                .unwrap_or_default();
            let custom = if wide { "" } else { r#" customWidth="1""# };
            Some(format!(
                r#"<col min="{}" max="{}" width="{:.2}"{custom}{style}/>"#,
                first + 1,
                (*last).min(16383) + 1,
                f64::from(*width) / 256.0,
            ))
        })
        .collect();
    if entries.is_empty() {
        return String::new();
    }
    format!("<cols>{entries}</cols>")
}

/// Every `s` the sheet's records ask for, resolved against the XF table. The
/// general XF (index 15 in a Excel-written file, 0 in a bare one) is the
/// default and stays implicit, so untouched cells do not pick up an `s`.
fn sheet_styles(sheet: &XlsSheetBinary, styles: &XlsStyles) -> SheetStyles {
    let mut out = SheetStyles::default();
    let default = default_xf(styles);
    for (row, col, ixfe) in &sheet.cell_styles {
        if *ixfe == default {
            continue;
        }
        if let Some(s) = styles.cell_style(*ixfe) {
            out.cells.insert((u32::from(*row), u32::from(*col)), s);
        }
    }
    for (row, ixfe) in &sheet.row_styles {
        if *ixfe == default {
            continue;
        }
        if let Some(s) = styles.cell_style(*ixfe) {
            out.rows.insert(u32::from(*row), s);
        }
    }
    out
}

/// The cell XF Excel hands unformatted cells: the first XF that is not a
/// style XF — index 15 in Excel's own files, where 0–14 are style XFs.
fn default_xf(styles: &XlsStyles) -> u16 {
    styles
        .xfs
        .iter()
        .position(|xf| !xf.is_style)
        .map_or(0, |index| index as u16)
}

/// Column widths below this index can carry their own COLINFO width; a span
/// reaching past it is the sheet's default echoed back (see `cols_xml`).
const CUSTOM_COLUMN_LIMIT: u16 = 100;

/// The most pictures taken from one sheet; a drawing with more is hostile and
/// the rest are skipped.
const MAX_PICTURES_PER_SHEET: usize = 1_000;

/// A sheet's column and row geometry in pixels, built once so each picture
/// anchor is a lookup instead of a scan over every COLINFO / ROW record.
/// `*_edge[n]` is the sum of the first `n` sizes, added in order.
struct SheetMetrics {
    col_px: Vec<f64>,
    row_px: Vec<f64>,
    col_edge: Vec<f64>,
    row_edge: Vec<f64>,
}

impl SheetMetrics {
    fn new(sheet: &XlsSheetBinary) -> Self {
        // Width in characters of the default font: the first custom COLINFO
        // entry covering the column, else the wide default span, else the
        // spec's 8.43. Only columns below the limit can be custom.
        let mut default = 8.43;
        let mut custom: Vec<Option<f64>> = vec![None; usize::from(CUSTOM_COLUMN_LIMIT)];
        for (first, last, width) in &sheet.col_infos {
            let chars = f64::from(*width) / 256.0;
            if *last >= CUSTOM_COLUMN_LIMIT {
                default = chars;
            } else {
                for column in *first..=*last {
                    custom[usize::from(column)].get_or_insert(chars);
                }
            }
        }
        // Calibri-11 metrics: the same 7 px per character the workbook DSL's
        // width ops use.
        let col_px: Vec<f64> = (0..=u16::MAX)
            .map(|column| {
                let chars = custom.get(usize::from(column)).copied().flatten();
                (chars.unwrap_or(default) * 7.0).round() + 5.0
            })
            .collect();
        // Twips -> points -> pixels at 96 dpi. Rows the file describes carry
        // their own height (the first record wins); the rest get 12.75 pt.
        let mut twips = vec![255u16; usize::from(u16::MAX) + 1];
        let mut seen = vec![false; twips.len()];
        for (row, height, _) in &sheet.row_heights {
            if !seen[usize::from(*row)] {
                seen[usize::from(*row)] = true;
                twips[usize::from(*row)] = *height;
            }
        }
        let row_px: Vec<f64> = twips.iter().map(|t| f64::from(*t) / 15.0).collect();
        SheetMetrics {
            col_edge: edges(&col_px),
            row_edge: edges(&row_px),
            col_px,
            row_px,
        }
    }

    /// The left edge of `column` plus `offset` 1024ths of its width, in pixels.
    fn column_span_px(&self, column: u16, offset: u16) -> f64 {
        let column = usize::from(column);
        self.col_edge[column] + self.col_px[column] * f64::from(offset) / 1024.0
    }

    /// The top edge of `row` plus `offset` 1024ths of its height, in pixels.
    fn row_span_px(&self, row: u16, offset: u16) -> f64 {
        let row = usize::from(row);
        self.row_edge[row] + self.row_px[row] * f64::from(offset) / 1024.0
    }
}

fn edges(sizes: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(sizes.len());
    let mut sum = 0.0;
    for size in sizes {
        out.push(sum);
        sum += size;
    }
    out
}

fn px_to_emu(px: f64) -> i64 {
    (px * 9525.0).round() as i64
}

/// The drawing part of one sheet: every picture the Escher stream holds, as a
/// twoCellAnchor over the sheet's own column widths and row heights. Pictures
/// with an unsupported blip format, an out-of-range BSE index or an edge
/// sentinel in the anchor are left out.
fn sheet_art(
    sheet: &XlsSheetBinary,
    drawing: &[u8],
    blips: &[Blip],
    media_names: &mut HashMap<usize, String>,
) -> Option<SheetArt> {
    let pictures = escher::parse_pictures(drawing);
    let metrics = SheetMetrics::new(sheet);
    let mut anchors_xml = String::new();
    let mut rels_xml = String::new();
    let mut media: Vec<(String, Vec<u8>)> = Vec::new();
    let mut rel_count = 0usize;
    let mut rel_of_blip: HashMap<usize, usize> = HashMap::new();
    for (position, picture) in pictures.iter().take(MAX_PICTURES_PER_SHEET).enumerate() {
        let [col_l, dx_l, row_t, dy_t, col_r, dx_r, row_b, dy_b] = picture.anchor;
        if col_r == u16::MAX || row_b == u16::MAX {
            // "runs to the sheet's edge" — an extent the cell grid cannot name
            continue;
        }
        let blip_index = match picture.blip.checked_sub(1) {
            Some(index) if (index as usize) < blips.len() => index as usize,
            _ => continue,
        };
        let blip = &blips[blip_index];
        if blip.bytes.is_empty() || matches!(blip.kind, BlipKind::Other) {
            continue;
        }
        let rel = match rel_of_blip.get(&blip_index) {
            Some(rel) => *rel,
            None => {
                rel_count += 1;
                let rel = rel_count;
                // the media map carries the bare file name (the drawing's
                // relationship target); the package part gets the media path
                let name = match media_names.get(&blip_index) {
                    Some(name) => name.clone(),
                    None => {
                        let name =
                            format!("image{}.{}", media_names.len() + 1, blip.kind.extension());
                        media_names.insert(blip_index, name.clone());
                        media.push((format!("xl/media/{name}"), blip.bytes.clone()));
                        name
                    }
                };
                rels_xml.push_str(&format!(
                    r#"<Relationship Id="rId{rel}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/{name}"/>"#,
                ));
                rel_of_blip.insert(blip_index, rel);
                rel
            }
        };
        let from_x = metrics.column_span_px(col_l, dx_l);
        let from_y = metrics.row_span_px(row_t, dy_t);
        let to_x = metrics.column_span_px(col_r, dx_r);
        let to_y = metrics.row_span_px(row_b, dy_b);
        anchors_xml.push_str(&format!(
            r#"<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>{col_l}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{row_t}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:from><xdr:to><xdr:col>{col_r}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{row_b}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{}" name="Picture {}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId{rel}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>"#,
            px_to_emu(metrics.col_px[usize::from(col_l)] * f64::from(dx_l) / 1024.0),
            px_to_emu(metrics.row_px[usize::from(row_t)] * f64::from(dy_t) / 1024.0),
            px_to_emu(metrics.col_px[usize::from(col_r)] * f64::from(dx_r) / 1024.0),
            px_to_emu(metrics.row_px[usize::from(row_b)] * f64::from(dy_b) / 1024.0),
            position + 1,
            position + 1,
            px_to_emu(from_x),
            px_to_emu(from_y),
            px_to_emu((to_x - from_x).max(0.0)),
            px_to_emu((to_y - from_y).max(0.0)),
        ));
    }
    if rel_count == 0 {
        return None;
    }
    Some(SheetArt {
        xml: format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">{anchors_xml}</xdr:wsDr>"#,
        ),
        rels: format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels_xml}</Relationships>"#,
        ),
        media,
    })
}

fn worksheet_xml(
    range: &calamine::Range<Data>,
    formulas: &HashMap<(u32, u32), String>,
    columns: &str,
    tail: &str,
    heights: &HashMap<u16, (u16, bool)>,
    styles: &SheetStyles,
) -> (String, usize) {
    // Rows carrying values plus rows carrying only formulas or a height.
    let mut rows: HashMap<u32, Vec<(u32, String)>> = HashMap::new();
    let mut cells = 0usize;
    let (start_row, start_col) = range.start().unwrap_or((0, 0));
    for (row, column, value) in range.used_cells() {
        let absolute = (start_row + row as u32, start_col + column as u32);
        let formula = formulas.get(&absolute).map(String::as_str);
        let style = date_twin(value, styles.cells.get(&absolute).copied(), styles);
        if let Some(cell) = cell_xml(absolute, value, formula, style) {
            cells += 1;
            rows.entry(absolute.0).or_default().push((absolute.1, cell));
        }
    }
    for (position, formula) in formulas {
        let covered = range
            .get_value((position.0, position.1))
            .is_some_and(|v| *v != Data::Empty);
        if !covered {
            cells += 1;
            let style = styles
                .cells
                .get(position)
                .map(|s| format!(r#" s="{s}""#))
                .unwrap_or_default();
            rows.entry(position.0).or_default().push((
                position.1,
                format!(
                    r#"<c r="{}"{style}><f>{}</f></c>"#,
                    cell_reference(position.0, position.1),
                    escape_xml(formula),
                ),
            ));
        }
    }
    for (row, (_, custom)) in heights {
        if *custom && !rows.contains_key(&u32::from(*row)) {
            rows.insert(u32::from(*row), Vec::new());
        }
    }
    // A formatted empty cell (borders, a fill) has no value for calamine to
    // report; it exists only through its style.
    for (position, style) in &styles.cells {
        let covered = range
            .get_value((position.0, position.1))
            .is_some_and(|v| *v != Data::Empty)
            || formulas.contains_key(position);
        if !covered {
            rows.entry(position.0).or_default().push((
                position.1,
                format!(
                    r#"<c r="{}" s="{style}"/>"#,
                    cell_reference(position.0, position.1)
                ),
            ));
        }
    }
    for row in styles.rows.keys() {
        rows.entry(*row).or_default();
    }

    let mut row_numbers: Vec<u32> = rows.keys().copied().collect();
    row_numbers.sort_unstable();
    let mut body = String::new();
    for row in row_numbers {
        let mut line = rows.remove(&row).unwrap_or_default();
        line.sort_unstable_by_key(|(column, _)| *column);
        let height = match heights.get(&u16::try_from(row).unwrap_or(u16::MAX)) {
            // a hand-set height goes out with the custom flag; the sheet
            // default the file echoed back stays with the reader
            Some((twips, true)) => {
                format!(r#" ht="{:.2}" customHeight="1""#, f64::from(*twips) / 20.0)
            }
            _ => String::new(),
        };
        let row_style = match styles.rows.get(&row) {
            Some(s) => format!(r#" s="{s}" customFormat="1""#),
            None => String::new(),
        };
        body.push_str(&format!(r#"<row r="{}"{height}{row_style}>"#, row + 1));
        for (_, cell) in line {
            body.push_str(&cell);
        }
        body.push_str("</row>");
    }

    let dimension = match (range.start(), range.end()) {
        (Some(start), Some(end)) => format!(
            "{}:{}",
            cell_reference(start.0, start.1),
            cell_reference(end.0, end.1),
        ),
        _ => "A1:A1".into(),
    };
    (worksheet_document(&dimension, columns, &body, tail), cells)
}

fn cell_xml(
    position: (u32, u32),
    value: &Data,
    formula: Option<&str>,
    style: Option<u16>,
) -> Option<String> {
    let reference = cell_reference(position.0, position.1);
    let head = match style {
        Some(s) => format!(r#"r="{reference}" s="{s}""#),
        None => format!(r#"r="{reference}""#),
    };
    let formula_xml = formula
        .map(|text| format!("<f>{}</f>", escape_xml(text)))
        .unwrap_or_default();
    let cell = match value {
        Data::Empty => {
            if formula.is_none() {
                return None;
            }
            format!(r#"<c {head}>{formula_xml}</c>"#)
        }
        Data::String(text) => format!(
            r#"<c {head} t="inlineStr">{formula_xml}<is><t xml:space="preserve">{}</t></is></c>"#,
            escape_xml(text),
        ),
        Data::Float(number) => format!(r#"<c {head}>{formula_xml}<v>{number}</v></c>"#),
        Data::Int(number) => format!(r#"<c {head}>{formula_xml}<v>{number}</v></c>"#),
        Data::Bool(flag) => format!(
            r#"<c {head} t="b">{formula_xml}<v>{}</v></c>"#,
            if *flag { 1 } else { 0 },
        ),
        Data::DateTime(datetime) => date_cell(&reference, &formula_xml, datetime.as_f64(), style),
        Data::Error(error) => format!(
            r#"<c {head} t="e">{formula_xml}<v>{}</v></c>"#,
            escape_xml(&error.to_string()),
        ),
        // ODF keeps a date as ISO text (`office:date-value="2026-03-05"`) rather
        // than as a serial, so the text form is turned back into one here: left
        // as text, every imported date would sort and calculate as a string.
        Data::DateTimeIso(text) => match iso_serial(text) {
            Some(serial) => date_cell(&reference, &formula_xml, serial, style),
            None => text_cell(&head, &formula_xml, text),
        },
        Data::DurationIso(text) => text_cell(&head, &formula_xml, text),
    };
    Some(cell)
}

/// The format a cell writes with: a date in a styled ODS cell takes the
/// style's date twin (short date for a whole day, date+time otherwise).
fn date_twin(value: &Data, style: Option<u16>, styles: &SheetStyles) -> Option<u16> {
    let style = style?;
    let Some((date, datetime)) = styles.date_variants.get(&style) else {
        return Some(style);
    };
    let serial = match value {
        Data::DateTime(datetime) => Some(datetime.as_f64()),
        Data::DateTimeIso(text) => iso_serial(text),
        _ => None,
    };
    Some(match serial {
        Some(serial) if serial.fract() == 0.0 => *date,
        Some(_) => *datetime,
        None => style,
    })
}

/// A date cell keeps the file's own number format when it has one; otherwise
/// whole serials take the short-date format, timed ones the date+time one
/// (xf 1 / xf 2 of STYLES_XML).
fn date_cell(reference: &str, formula_xml: &str, serial: f64, style: Option<u16>) -> String {
    let style = style.unwrap_or(if serial.fract() == 0.0 { 1 } else { 2 });
    format!(r#"<c r="{reference}" s="{style}">{formula_xml}<v>{serial}</v></c>"#)
}

fn text_cell(head: &str, formula_xml: &str, text: &str) -> String {
    format!(
        r#"<c {head} t="inlineStr">{formula_xml}<is><t xml:space="preserve">{}</t></is></c>"#,
        escape_xml(text),
    )
}

#[cfg(test)]
mod ods_layout_tests {
    use std::io::{Read, Write};

    use super::*;

    #[test]
    fn an_ods_converts_with_its_layout_beside_its_cells() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("layout.ods");
        let ns = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0""#;
        let content = format!(
            r#"<office:document-content {ns}><office:automatic-styles><style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="72pt"/></style:style><style:style style:name="ce1" style:family="table-cell"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S1"><table:table-column table:style-name="co1"/><table:table-row><table:table-cell table:style-name="ce1" table:number-columns-spanned="2" office:value-type="date" office:date-value="2026-03-05"/><table:covered-table-cell/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>"#
        );
        let styles = format!(
            r#"<office:document-styles {ns}><office:master-styles><style:master-page style:name="Default"><style:header><text:p>Head <text:title/></text:p></style:header></style:master-page></office:master-styles></office:document-styles>"#
        );
        let mut zip = zip::ZipWriter::new(File::create(&source).unwrap());
        let stored = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, body) in [
            ("mimetype", "application/vnd.oasis.opendocument.spreadsheet"),
            ("META-INF/manifest.xml", "<manifest/>"),
            ("content.xml", content.as_str()),
            ("styles.xml", styles.as_str()),
            (
                "meta.xml",
                r#"<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:title>Annual Plan</dc:title></office:meta></office:document-meta>"#,
            ),
        ] {
            zip.start_file(name, stored).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();

        let target = dir.path().join("out.xlsx");
        convert_to_xlsx(&source, &target, None).unwrap();
        let mut archive = zip::ZipArchive::new(File::open(&target).unwrap()).unwrap();
        let mut part = |name: &str| {
            let mut text = String::new();
            archive
                .by_name(name)
                .unwrap()
                .read_to_string(&mut text)
                .unwrap();
            text
        };
        let sheet = part("xl/worksheets/sheet1.xml");
        for expected in [
            r#"<col min="1" max="1" width="13.71484375" customWidth="1"/>"#,
            // the date keeps the bold style through its short-date twin
            r#"<c r="A1" s="4">"#,
            r#"<mergeCell ref="A1:B1"/>"#,
            "<oddHeader>&amp;CHead Annual Plan</oddHeader>",
        ] {
            assert!(sheet.contains(expected), "{expected} in {sheet}");
        }
        assert!(part("xl/styles.xml").contains("<b/>"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::{Read, Write};
    use zip::ZipWriter;
    use zip::write::SimpleFileOptions;

    fn convert_to_xlsx(source: &Path, target: &Path) -> Result<ConvertResult, SidecarError> {
        super::convert_to_xlsx(source, target, None)
    }

    fn read_entry(path: &Path, name: &str) -> String {
        let mut archive = zip::ZipArchive::new(File::open(path).unwrap()).unwrap();
        let mut entry = archive.by_name(name).unwrap();
        let mut content = String::new();
        entry.read_to_string(&mut content).unwrap();
        content
    }

    fn read_bytes(path: &Path, name: &str) -> Vec<u8> {
        let mut archive = zip::ZipArchive::new(File::open(path).unwrap()).unwrap();
        let mut entry = archive.by_name(name).unwrap();
        let mut content = Vec::new();
        entry.read_to_end(&mut content).unwrap();
        content
    }

    #[test]
    fn unicode_override_requires_complete_biff8_globals_and_1252() {
        let fixture = include_bytes!("../tests/fixtures/biff8-1252.xls");
        let mut prefix = fixture[512..1024].to_vec();
        assert!(biff8_1252(&prefix));
        let cp = prefix
            .windows(6)
            .position(|w| w == [0x42, 0, 2, 0, 0xe4, 4])
            .unwrap();
        assert!(!biff8_1252(&prefix[..cp + 5]));
        prefix[cp + 4] = 0xb0; // Unicode (1200).
        assert!(!biff8_1252(&prefix));
        prefix[cp + 4] = 0xe4;
        prefix[5] = 5; // BIFF5.
        assert!(!biff8_1252(&prefix));
    }

    #[test]
    fn biff8_unicode_despite_1252_codepage() {
        // Synthetic xlwt sheet with CODEPAGE changed from 1200 to 1252.
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("converted.xlsx");
        let fixture = Path::new("tests/fixtures/biff8-1252.xls");
        let original = std::fs::read(fixture).unwrap();
        convert_to_xlsx(fixture, &target).unwrap();
        assert_eq!(std::fs::read(fixture).unwrap(), original);
        let mut book = open_workbook_auto(&target).unwrap();
        assert_eq!(book.sheet_names(), ["测试Sheet"]);
        let cells = book.worksheet_range("测试Sheet").unwrap();
        assert_eq!(cells[(0, 0)], Data::String("中文测试".into()));
        assert_eq!(cells[(0, 1)], Data::String("Café".into()));
        assert_eq!(cells[(0, 2)], Data::Float(123.45));
    }

    #[test]
    fn carries_pictures_merges_widths_and_heights_from_a_legacy_workbook() {
        // A real BIFF8 file written by LibreOffice: one PNG anchored beside
        // the data, a merged banner, a custom first column and row height,
        // and borders.
        let fixture = Path::new("tests/fixtures/merges-widths-picture.xls");
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("converted.xlsx");
        convert_to_xlsx(fixture, &target).unwrap();

        let image = read_bytes(&target, "xl/media/image1.png");
        assert!(
            image.starts_with(&[0x89, b'P', b'N', b'G']),
            "the extracted picture is not a PNG: {:02x?}",
            &image[..image.len().min(32)]
        );
        let drawing = read_entry(&target, "xl/drawings/drawing1.xml");
        assert!(drawing.contains("<xdr:twoCellAnchor"));
        assert!(drawing.contains("<xdr:col>4</xdr:col>"));
        assert!(drawing.contains("<xdr:row>1</xdr:row>"));
        assert!(drawing.contains(r#"<a:blip r:embed="rId1"/>"#));
        let sheet = read_entry(&target, "xl/worksheets/sheet1.xml");
        assert!(sheet.contains(r#"<mergeCells count="1"><mergeCell ref="A5:C5"/></mergeCells>"#));
        assert!(sheet.contains(r#"<col min="1" max="1" width="27.98" customWidth="1"/>"#));
        assert!(sheet.contains(r#"<row r="2" ht="30.00" customHeight="1">"#));
        assert!(sheet.contains(r#"<drawing r:id="rId1"/>"#));
        let types = read_entry(&target, "[Content_Types].xml");
        assert!(types.contains(r#"<Default Extension="png" ContentType="image/png"/>"#));
        assert!(types.contains(r#"<Override PartName="/xl/drawings/drawing1.xml""#));
    }

    fn sheet_binary(
        col_infos: Vec<(u16, u16, u16)>,
        row_heights: Vec<(u16, u16, bool)>,
    ) -> XlsSheetBinary {
        XlsSheetBinary {
            col_infos,
            col_styles: Vec::new(),
            row_styles: Vec::new(),
            cell_styles: Vec::new(),
            row_heights,
            drawing: None,
            protection: Default::default(),
        }
    }

    #[test]
    fn cols_xml_skips_spans_that_would_wrap_or_run_backwards() {
        let sheet = sheet_binary(
            vec![(65535, 5, 2560), (3, 1, 2560), (2, 2, 2560), (0, 400, 2304)],
            Vec::new(),
        );
        assert_eq!(
            cols_xml(&sheet, &XlsStyles::default()),
            r#"<cols><col min="3" max="3" width="10.00" customWidth="1"/></cols>"#
        );
    }

    #[test]
    fn sheet_metrics_match_the_per_step_scan_they_replace() {
        let sheet = sheet_binary(
            vec![(0, 400, 2304), (1, 2, 4096), (2, 3, 1024)],
            vec![(2, 600, true), (2, 900, true), (65535, 300, false)],
        );
        let metrics = SheetMetrics::new(&sheet);
        // first matching COLINFO wins, then the wide default span
        assert_eq!(metrics.col_px[1], (16.0f64 * 7.0).round() + 5.0);
        assert_eq!(metrics.col_px[3], (4.0f64 * 7.0).round() + 5.0);
        assert_eq!(metrics.col_px[200], (9.0f64 * 7.0).round() + 5.0);
        // first ROW record wins, rows without one get 12.75 pt
        assert_eq!(metrics.row_px[2], 600.0 / 15.0);
        assert_eq!(metrics.row_px[7], 255.0 / 15.0);
        // the edge is the in-order sum of everything before it
        let by_sum: f64 = metrics.col_px[..150].iter().sum();
        assert_eq!(metrics.column_span_px(150, 0), by_sum);
        let by_sum: f64 = metrics.row_px[..65535].iter().sum();
        assert_eq!(
            metrics.row_span_px(65535, 512),
            by_sum + metrics.row_px[65535] / 2.0
        );
    }

    #[test]
    fn a_sheet_takes_at_most_the_picture_cap() {
        fn record(ver_inst: u16, kind: u16, body: &[u8]) -> Vec<u8> {
            let mut out = Vec::new();
            out.extend_from_slice(&ver_inst.to_le_bytes());
            out.extend_from_slice(&kind.to_le_bytes());
            out.extend_from_slice(&(body.len() as u32).to_le_bytes());
            out.extend_from_slice(body);
            out
        }
        let mut anchor = vec![0u8; 18];
        anchor[4..6].copy_from_slice(&1u16.to_le_bytes());
        anchor[12..14].copy_from_slice(&2u16.to_le_bytes());
        anchor[14..16].copy_from_slice(&3u16.to_le_bytes());
        anchor[16..18].copy_from_slice(&4u16.to_le_bytes());
        let mut opt = Vec::new();
        opt.extend_from_slice(&0x0104u16.to_le_bytes());
        opt.extend_from_slice(&1u32.to_le_bytes());
        let mut shape = record(0x0, 0xF010, &anchor);
        shape.extend(record(0x0, 0xF00B, &opt));
        let shape = record(0xF, 0xF004, &shape);
        let drawing: Vec<u8> = (0..MAX_PICTURES_PER_SHEET + 5)
            .flat_map(|_| shape.clone())
            .collect();
        let blips = [Blip {
            kind: BlipKind::Png,
            bytes: vec![1, 2, 3],
        }];
        let sheet = sheet_binary(Vec::new(), Vec::new());
        let art = sheet_art(&sheet, &drawing, &blips, &mut HashMap::new()).unwrap();
        assert_eq!(
            art.xml.matches("<xdr:twoCellAnchor ").count(),
            MAX_PICTURES_PER_SHEET
        );
    }

    #[test]
    fn converts_a_calamine_readable_workbook_into_minimal_xlsx() {
        // calamine reads xlsx through the same auto-detect path as xls, so a
        // generated xlsx fixture exercises the converter end to end.
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.xlsx");
        convert_fixture(&source);
        let target = dir.path().join("converted.xlsx");

        let result = convert_to_xlsx(&source, &target).unwrap();
        assert_eq!(result.sheets, 1);
        assert!(result.cells >= 4);

        let sheet = read_entry(&target, "xl/worksheets/sheet1.xml");
        assert!(sheet.contains(
            r#"<c r="A1" t="inlineStr"><is><t xml:space="preserve">Name &amp; Co</t></is></c>"#
        ));
        assert!(sheet.contains(r#"<c r="B1"><v>42</v></c>"#));
        assert!(sheet.contains(r#"<c r="B2"><f>B1*2</f>"#));
        let workbook = read_entry(&target, "xl/workbook.xml");
        assert!(workbook.contains(r#"<sheet name="Data" sheetId="1" r:id="rId1"/>"#));
    }

    #[test]
    fn biff8_xls_conversion_drops_corrupted_calamine_formulas_and_preserves_cached_values() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/vn-budget.xls");
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("vn-budget.xlsx");

        let result = convert_to_xlsx(&source, &target).unwrap();
        assert_eq!(result.sheets, 3);

        let sheet1 = read_entry(&target, "xl/worksheets/sheet1.xml");
        let sheet2 = read_entry(&target, "xl/worksheets/sheet2.xml");
        let sheet3 = read_entry(&target, "xl/worksheets/sheet3.xml");

        // Never emit corrupted calamine BIFF8 formulas ($USN, $USO, unquoted 3D ref)
        for xml in [&sheet1, &sheet2, &sheet3] {
            assert!(
                !xml.contains("<f>"),
                "expected no <f> in BIFF8 conversion, got: {xml}"
            );
            assert!(!xml.contains("USN"));
            assert!(!xml.contains("USO"));
            assert!(!xml.contains("USP"));
            assert!(!xml.contains("Unrecognised formula"));
        }

        // Cached numeric values in formula cells are preserved intact
        assert!(sheet1.contains(r#"<c r="B6"><v>4908000000</v></c>"#));
        assert!(sheet1.contains(r#"<c r="C6"><v>5408000000</v></c>"#));
        assert!(sheet2.contains(r#"<c r="D2"><v>270</v></c>"#));
        assert!(sheet2.contains(r#"<c r="B5"><v>415</v></c>"#));
        assert!(sheet2.contains(r#"<c r="D5"><v>900</v></c>"#));
        assert!(sheet3.contains(r#"<c r="B1"><v>990</v></c>"#));
    }

    #[test]
    fn iso_dates_become_serials_and_suspicious_ones_stay_text() {
        assert_eq!(iso_serial("2026-03-05"), Some(46_086.0));
        assert_eq!(iso_serial("1900-03-01"), Some(61.0));
        assert_eq!(iso_serial("2026-03-05T12:00:00"), Some(46_086.5));
        let timed = iso_serial("2026-03-05T06:30:15.5").unwrap();
        assert!((timed - 46_086.271_012_731_48).abs() < 1e-9);
        // Excel's phantom 1900 leap day sits under the 61 line.
        assert_eq!(iso_serial("1900-02-28"), None);
        assert_eq!(iso_serial("2026-02-30"), None);
        assert_eq!(iso_serial("2026-13-01"), None);
        assert_eq!(iso_serial("2026-03-05T1:2"), None);
        assert_eq!(iso_serial("2026-03-05T10:20:30Z"), None);
        assert_eq!(iso_serial("PT1H30M"), None);
    }

    #[test]
    fn converts_an_odf_workbook_translating_formulas_and_dates() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("probe.ods");
        ods_fixture(&source);
        let target = dir.path().join("converted.xlsx");

        let result = convert_to_xlsx(&source, &target).unwrap();
        assert_eq!(result.sheets, 2);

        let sheet = read_entry(&target, "xl/worksheets/sheet1.xml");
        // the `of:` reference dialect comes back as A1 semantics
        assert!(sheet.contains(r#"<c r="C1"><f>A1+B1*2</f><v>20</v></c>"#));
        assert!(sheet.contains(r#"<c r="A2"><f>SUM(A1:B1)</f><v>15</v></c>"#));
        assert!(sheet.contains(r#"<c r="B2"><f>Other!B1*2</f><v>100</v></c>"#));
        // a construct with no OOXML spelling keeps its cached result only
        assert!(sheet.contains(r#"<c r="D1"><v>7</v></c>"#));
        assert!(!sheet.contains("$Sales"));
        // office:date-value lands as a dated number, not the text it arrived as
        assert!(sheet.contains(r#"<c r="A3" s="1"><v>46086</v></c>"#));
        let workbook = read_entry(&target, "xl/workbook.xml");
        assert!(workbook.contains(r#"<sheet name="Other" sheetId="2" r:id="rId2"/>"#));
    }

    // A workbook saved by LibreOffice itself, committed rather than generated
    // because CI has no LibreOffice. Regenerate with
    /// `soffice --headless --convert-to ods --outdir <dir> <repo>/apps/sheets/native/xlsx-engine/tests/fixtures/cross-sheet-references.fods`
    /// from the committed `.fods` source next to it.
    ///
    /// It pins the dialect a real save produces: every other-sheet reference is
    /// absolute-sheet and apostrophe-quoted (`[$Other.A1]`, `[$'My Sheet'.A1]`,
    /// `SUM([$Data.A1:$Data.B2])`), which a hand-written fixture never produces.
    #[test]
    fn converts_a_libreoffice_saved_workbook_with_absolute_sheet_references() {
        let dir = tempfile::tempdir().unwrap();
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/cross-sheet-references.ods");
        let target = dir.path().join("converted.xlsx");

        let result = convert_to_xlsx(&source, &target).unwrap();
        assert_eq!(result.sheets, 4);

        let sheet = read_entry(&target, "xl/worksheets/sheet1.xml");
        assert!(sheet.contains(r#"<c r="C1"><f>Other!A1*2</f><v>200</v></c>"#));
        assert!(sheet.contains(r#"<c r="D1"><f>'My Sheet'!A1+1</f><v>11</v></c>"#));
        assert!(sheet.contains(r#"<c r="E1"><f>SUM(Data!A1:B2)</f><v>30</v></c>"#));
        assert!(sheet.contains(r#"<c r="F1"><f>SUM(Data!$A$1:$B$2)</f><v>30</v></c>"#));
        // the self-sheet form LibreOffice shares with every other ODF writer
        assert!(sheet.contains(r#"<c r="G1"><f>SUM(A1:B1)</f><v>15</v></c>"#));
        // no reference keeps ODF's `$` sheet marker or its doubled quoting
        assert!(!sheet.contains("'$"), "{sheet}");
        let workbook = read_entry(&target, "xl/workbook.xml");
        assert!(workbook.contains(r#"<sheet name="My Sheet""#));
    }

    /// A minimal ODF spreadsheet: the `mimetype` entry first, then a
    /// `content.xml` kept free of inter-element whitespace, which the ODF
    /// reader treats as cell text.
    fn ods_fixture(path: &Path) {
        ods_fixture_with_mimetype(path, "application/vnd.oasis.opendocument.spreadsheet");
    }

    /// `.ots` templates carry the base mimetype with a `-template` suffix; the
    /// ODF reader compares only the first 46 bytes, which keeps accepting them —
    /// this pins that behavior, the .ots import route depends on it.
    #[test]
    fn converts_an_odf_spreadsheet_template() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("probe.ots");
        ods_fixture_with_mimetype(
            &source,
            "application/vnd.oasis.opendocument.spreadsheet-template",
        );
        let target = dir.path().join("converted.xlsx");

        let result = convert_to_xlsx(&source, &target).unwrap();
        assert_eq!(result.sheets, 2);
        let sheet = read_entry(&target, "xl/worksheets/sheet1.xml");
        assert!(sheet.contains(r#"<c r="C1"><f>A1+B1*2</f><v>20</v></c>"#));
    }

    fn ods_fixture_with_mimetype(path: &Path, mimetype: &str) {
        const NAMESPACES: &str = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2""#;
        let cell = |attributes: &str, text: &str| {
            format!(r#"<table:table-cell {attributes}><text:p>{text}</text:p></table:table-cell>"#)
        };
        let probe = [
            "<table:table table:name=\"Probe\"><table:table-row>",
            &cell(r#"office:value-type="float" office:value="10""#, "10"),
            &cell(r#"office:value-type="float" office:value="5""#, "5"),
            &cell(
                r#"table:formula="of:=[.A1]+[.B1]*2" office:value-type="float" office:value="20""#,
                "20",
            ),
            &cell(
                r#"table:formula="of:=$Sales" office:value-type="float" office:value="7""#,
                "7",
            ),
            "</table:table-row><table:table-row>",
            &cell(
                r#"table:formula="of:=SUM([.A1:.B1])" office:value-type="float" office:value="15""#,
                "15",
            ),
            &cell(
                r#"table:formula="of:=[Other.B1]*2" office:value-type="float" office:value="100""#,
                "100",
            ),
            "</table:table-row><table:table-row>",
            &cell(
                r#"office:value-type="date" office:date-value="2026-03-05""#,
                "2026-03-05",
            ),
            "</table:table-row></table:table>",
        ]
        .join("");
        let other = format!(
            r#"<table:table table:name="Other"><table:table-row>{}</table:table-row></table:table>"#,
            cell(r#"office:value-type="float" office:value="50""#, "50"),
        );
        let content = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content {NAMESPACES}><office:body><office:spreadsheet>{probe}{other}</office:spreadsheet></office:body></office:document-content>"#
        );

        let file = File::create(path).unwrap();
        let mut writer = ZipWriter::new(file);
        let options = SimpleFileOptions::default();
        let mut add = |name: &str, body: &str| {
            writer.start_file(name, options).unwrap();
            writer.write_all(body.as_bytes()).unwrap();
        };
        add("mimetype", mimetype);
        add(
            "META-INF/manifest.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>"#,
        );
        add("content.xml", &content);
        writer.finish().unwrap();
    }

    fn convert_fixture(path: &Path) {
        let file = File::create(path).unwrap();
        let mut writer = ZipWriter::new(file);
        let options = SimpleFileOptions::default();
        let mut add = |name: &str, content: &str| {
            writer.start_file(name, options).unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        };
        add(
            "[Content_Types].xml",
            r#"<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#,
        );
        add(
            "_rels/.rels",
            r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
        );
        add(
            "xl/workbook.xml",
            r#"<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
        );
        add(
            "xl/_rels/workbook.xml.rels",
            r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#,
        );
        add(
            "xl/worksheets/sheet1.xml",
            r#"<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B2"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name &amp; Co</t></is></c><c r="B1"><v>42</v></c></row><row r="2"><c r="A2" t="b"><v>1</v></c><c r="B2"><f>B1*2</f><v>84</v></c></row></sheetData></worksheet>"#,
        );
        writer.finish().unwrap();
    }

    #[test]
    fn an_xml_spreadsheet_is_the_converter_s_business_not_a_dead_end() {
        // genoffice#2044 opens this shape instead of refusing it: the XML
        // spreadsheet converts, and the container hint keeps speaking only
        // for text a reader cannot open at all.
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("report.xls");
        std::fs::write(
            &source,
            r#"<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Data">
  <Table><Row><Cell><Data ss:Type="Number">42</Data></Cell></Row></Table>
 </Worksheet>
</Workbook>
"#,
        )
        .unwrap();
        let result = convert_to_xlsx(&source, &dir.path().join("out.xlsx"))
            .expect("an XML spreadsheet under a legacy name converts (genoffice#2044)");
        assert_eq!(result.sheets, 1, "sheets: {}", result.sheets);
        assert_eq!(result.cells, 1, "cells: {}", result.cells);
    }

    #[test]
    fn a_binary_file_that_is_no_container_at_all_keeps_the_reader_error() {
        // Neither a CFB nor anything text-shaped. Guessing what it might have
        // been would be worse than the reader's own message, and this is the
        // branch that keeps it.
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("blob.xls");
        std::fs::write(&source, [0x00u8, 0x01, 0x02, 0x03, 0xFE, 0xFF]).unwrap();
        let Err(error) = convert_to_xlsx(&source, &dir.path().join("out.xlsx")) else {
            panic!("a binary blob must not convert");
        };
        let message = error.to_string();
        assert!(message.contains("Unable to read the workbook"), "{message}");
    }

    #[test]
    fn other_text_content_says_what_the_file_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("page.xls");
        std::fs::write(
            &source,
            "<html><body><table><tr><td>1</td></tr></table></body></html>\n",
        )
        .unwrap();
        let Err(error) = convert_to_xlsx(&source, &dir.path().join("out.xlsx")) else {
            panic!("html is not a workbook");
        };
        let message = error.to_string();
        assert!(message.contains("not a workbook container"), "{message}");
        assert!(message.contains("<html>"), "{message}");
    }

    #[test]
    fn a_real_container_keeps_the_reader_error() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("broken.xls");
        let mut bytes = vec![0xD0u8, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
        bytes.extend(vec![0u8; 600]);
        std::fs::write(&source, &bytes).unwrap();
        let Err(error) = convert_to_xlsx(&source, &dir.path().join("out.xlsx")) else {
            panic!("a truncated container must not convert");
        };
        let message = error.to_string();
        assert!(message.contains("Unable to read the workbook"), "{message}");
    }

    fn workbook_stream(fixture: &str) -> Vec<u8> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(fixture);
        let mut container = cfb::CompoundFile::open(File::open(path).unwrap()).unwrap();
        let mut data = Vec::new();
        container
            .open_stream("/Workbook")
            .unwrap()
            .read_to_end(&mut data)
            .unwrap();
        data
    }

    fn write_xls(path: &Path, stream: &[u8]) {
        let mut container = cfb::CompoundFile::create(File::create(path).unwrap()).unwrap();
        container
            .create_stream("/Workbook")
            .unwrap()
            .write_all(stream)
            .unwrap();
        container.flush().unwrap();
    }

    fn package_parts(path: &Path) -> Vec<(String, Vec<u8>)> {
        let mut archive = zip::ZipArchive::new(File::open(path).unwrap()).unwrap();
        let mut parts: Vec<(String, Vec<u8>)> = (0..archive.len())
            .map(|index| {
                let mut entry = archive.by_index(index).unwrap();
                let mut content = Vec::new();
                entry.read_to_end(&mut content).unwrap();
                (entry.name().unwrap().into_owned(), content)
            })
            .collect();
        parts.sort();
        parts
    }

    // The fixture is saved by LibreOffice from the `.fods` beside it
    // (`soffice --headless --convert-to "xls:MS Excel 97"`): only its
    // structure is protected, and for that alone the stream is RC4-encrypted
    // under the default password (genoffice#3327).
    #[test]
    fn opens_a_protected_workbook_encrypted_with_the_default_password() {
        let dir = tempfile::tempdir().unwrap();
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/default-password.xls");
        assert!(encrypted_stream(&source).is_some());
        let target = dir.path().join("converted.xlsx");

        let result = convert_to_xlsx(&source, &target).unwrap();
        assert_eq!((result.sheets, result.cells), (2, 9));

        let workbook = read_entry(&target, "xl/workbook.xml");
        assert!(workbook.contains(r#"<sheet name="Order" sheetId="1" r:id="rId1"/>"#));
        assert!(workbook.contains(r#"<sheet name="Notes" sheetId="2" r:id="rId2"/>"#));
        let order = read_entry(&target, "xl/worksheets/sheet1.xml");
        assert!(order.contains(r#"<is><t xml:space="preserve">Quantity</t></is>"#));
        assert!(order.contains(r#"<v>30</v></c>"#));
        let notes = read_entry(&target, "xl/worksheets/sheet2.xml");
        assert!(notes.contains("Only the quantity may be edited."));

        // the sheet stays protected, and the one cell its author unlocked
        // stays unlocked
        assert!(order.contains(r#"</sheetData><sheetProtection sheet="1"/>"#));
        assert!(!notes.contains("<sheetProtection"));
        assert!(workbook.contains(r#"<workbookProtection lockStructure="1"/><sheets>"#));
        let styles = read_entry(&target, "xl/styles.xml");
        let unlocked = styles
            .split("<cellXfs")
            .nth(1)
            .unwrap()
            .split("<xf ")
            .skip(1)
            .position(|xf| xf.contains(r#"<protection locked="0""#))
            .unwrap();
        assert!(order.contains(&format!(r#"<c r="B2" s="{unlocked}"><v>12</v></c>"#)));
    }

    #[test]
    fn every_legacy_cipher_converts_like_the_plain_workbook() {
        use crate::xls_crypt::testing::{Scheme, lock};
        let dir = tempfile::tempdir().unwrap();
        for fixture in [
            "tests/fixtures/cell-styles.xls",
            "tests/fixtures/merges-widths-picture.xls",
            "tests/fixtures/biff8-1252.xls",
        ] {
            let plain = workbook_stream(fixture);
            let plain_target = dir.path().join("plain.xlsx");
            convert_to_xlsx(
                &Path::new(env!("CARGO_MANIFEST_DIR")).join(fixture),
                &plain_target,
            )
            .unwrap();
            let expected = package_parts(&plain_target);
            for scheme in [
                Scheme::Xor,
                Scheme::Rc4,
                Scheme::CryptoApi(40),
                Scheme::CryptoApi(128),
            ] {
                let source = dir.path().join("locked.xls");
                write_xls(&source, &lock(&plain, scheme, xls_crypt::DEFAULT_PASSWORD));
                let target = dir.path().join("locked.xlsx");
                convert_to_xlsx(&source, &target).unwrap();
                assert_eq!(package_parts(&target), expected, "{fixture} {scheme:?}");
            }
        }
    }

    #[test]
    fn a_workbook_with_an_open_password_opens_with_it_only() {
        use crate::xls_crypt::testing::{Scheme, lock};
        let dir = tempfile::tempdir().unwrap();
        let fixture = "tests/fixtures/cell-styles.xls";
        let plain = workbook_stream(fixture);
        let plain_target = dir.path().join("plain.xlsx");
        convert_to_xlsx(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join(fixture),
            &plain_target,
        )
        .unwrap();
        let expected = package_parts(&plain_target);
        for scheme in [Scheme::Xor, Scheme::Rc4, Scheme::CryptoApi(128)] {
            let source = dir.path().join("locked.xls");
            write_xls(&source, &lock(&plain, scheme, "secret"));
            let target = dir.path().join(format!("{scheme:?}.xlsx"));
            for (password, reason) in [
                (None, "needs a password to open."),
                (Some("wrong"), "The password is incorrect."),
            ] {
                let result = super::convert_to_xlsx(&source, &target, password);
                let Err(SidecarError::Password(message)) = result else {
                    panic!("{scheme:?} with {password:?}: {:?}", result.err());
                };
                assert!(message.contains(reason), "{message}");
                assert!(!target.exists());
            }
            super::convert_to_xlsx(&source, &target, Some("secret")).unwrap();
            assert_eq!(package_parts(&target), expected, "{scheme:?}");
        }
    }

    // Both fixtures are saved by LibreOffice as "xls:MS Excel 97": the first
    // from the `.fods` beside it, whose structure is protected with the
    // password "test"; the second from an .xlsx whose workbook.xml carries
    // `<fileSharing readOnlyRecommended="1"/>`.
    #[test]
    fn a_protected_workbook_structure_stays_protected_with_its_password() {
        let dir = tempfile::tempdir().unwrap();
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/workbook-password.xls");
        assert!(encrypted_stream(&source).is_some());
        let target = dir.path().join("converted.xlsx");
        convert_to_xlsx(&source, &target).unwrap();

        let workbook = read_entry(&target, "xl/workbook.xml");
        assert!(workbook.contains(
            r#"<workbookProtection workbookPassword="CBEB" lockStructure="1"/><sheets><sheet name="Budget""#
        ));
        assert!(!workbook.contains("<fileSharing"));
        // what the app reads to refuse sheet changes and to ask for the password
        let mut archive = zip::ZipArchive::new(File::open(&target).unwrap()).unwrap();
        let (_, protection, _, _) = crate::workbook::read_sheet_declarations(&mut archive).unwrap();
        let protection = protection.unwrap();
        assert!(protection.lock_structure && protection.has_password);
    }

    #[test]
    fn a_workbook_recommended_read_only_stays_so() {
        let dir = tempfile::tempdir().unwrap();
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/read-only-recommended.xls");
        let target = dir.path().join("converted.xlsx");
        convert_to_xlsx(&source, &target).unwrap();

        let workbook = read_entry(&target, "xl/workbook.xml");
        assert!(
            workbook.contains(r#"<fileSharing readOnlyRecommended="1" userName="Calc"/><sheets>"#)
        );
        assert!(!workbook.contains("<workbookProtection"));
    }

    #[test]
    fn reads_workbook_protection_and_the_write_reservation() {
        let record = |id: u16, payload: &[u8]| {
            let mut out = id.to_le_bytes().to_vec();
            out.extend_from_slice(&(payload.len() as u16).to_le_bytes());
            out.extend_from_slice(payload);
            out
        };
        let stream = |version: u8, sharing: &[u8]| {
            let mut stream = record(0x0809, &[0, version, 5, 0, 0, 0, 0, 0]);
            stream.extend(record(0x005B, sharing));
            stream.extend(record(0x0019, &[1, 0]));
            stream.extend(record(0x0012, &[1, 0]));
            stream.extend(record(0x0013, &[0xEB, 0xCB]));
            stream.extend(record(0x000A, &[]));
            // a chart sheet's own protection is not the workbook's
            stream.extend(record(0x0809, &[0, version, 0x20, 0, 0, 0, 0, 0]));
            stream.extend(record(0x0012, &[0, 0]));
            stream.extend(record(0x0013, &[0, 0]));
            stream.extend(record(0x000A, &[]));
            xls_biff::walk(&stream)
        };

        // "A&B" in 16-bit characters, then in 8-bit ones
        let wide = stream(6, &[1, 0, 0xF9, 0xCC, 3, 0, 1, b'A', 0, b'&', 0, b'B', 0]);
        assert!(wide.protection.structure && wide.protection.windows);
        assert_eq!(wide.protection.password, 0xCBEB);
        assert!(wide.sharing.read_only_recommended);
        assert_eq!(wide.sharing.password, 0xCCF9);
        assert_eq!(wide.sharing.user_name, "A&B");
        assert_eq!(
            workbook_head_xml(&wide),
            r#"<fileSharing readOnlyRecommended="1" userName="A&amp;B" reservationPassword="CCF9"/><workbookProtection workbookPassword="CBEB" lockStructure="1" lockWindows="1"/>"#
        );
        let narrow = stream(6, &[0, 0, 0xF9, 0xCC, 3, 0, 0, b'A', b'&', b'B']);
        assert_eq!(narrow.sharing.user_name, "A&B");
        assert!(!narrow.sharing.read_only_recommended);

        // before BIFF8 the name is counted in one byte
        let old = stream(5, &[1, 0, 0, 0, 2, b'M', b'e']);
        assert_eq!(old.sharing.user_name, "Me");
        assert!(old.protection.structure);

        // a reservation nobody set, and a name cut short
        let unset = stream(6, &[0, 0, 0, 0, 0, 0]);
        assert_eq!(
            workbook_head_xml(&unset),
            r#"<workbookProtection workbookPassword="CBEB" lockStructure="1" lockWindows="1"/>"#
        );
        let cut = stream(6, &[1, 0, 0, 0, 9, 0, 1, b'A', 0]);
        assert_eq!(cut.sharing.user_name, "");
        assert_eq!(xls_biff::walk(&[]).sharing.password, 0);
    }

    #[test]
    fn sheet_protection_spells_what_the_source_locks() {
        let mut protection = XlsSheetProtection::default();
        assert_eq!(sheet_protection_xml(&protection), "");
        protection.protected = true;
        assert_eq!(
            sheet_protection_xml(&protection),
            r#"<sheetProtection sheet="1"/>"#
        );
        protection.password = 0xCCF9;
        protection.objects = true;
        protection.scenarios = true;
        // sorting and formatting cells allowed, selecting locked cells not
        protection.allowed = Some(1 << 2 | 1 << 11 | 1 << 14);
        assert_eq!(
            sheet_protection_xml(&protection),
            r#"<sheetProtection password="CCF9" sheet="1" objects="1" scenarios="1" formatCells="0" selectLockedCells="1" sort="0"/>"#
        );
    }

    #[test]
    fn a_sheet_stays_unprotected_when_an_unlocked_column_is_not_carried() {
        let record = |id: u16, payload: &[u8]| {
            let mut out = id.to_le_bytes().to_vec();
            out.extend_from_slice(&(payload.len() as u16).to_le_bytes());
            out.extend_from_slice(payload);
            out
        };
        let xf = |flags: u16| {
            let mut payload = [0u8; 20];
            payload[4..6].copy_from_slice(&flags.to_le_bytes());
            record(0x00E0, &payload)
        };
        let colinfo = |first: u16, last: u16, ixfe: u16| {
            let mut payload = Vec::new();
            for value in [first, last, 2304, ixfe, 0, 0] {
                payload.extend_from_slice(&value.to_le_bytes());
            }
            record(0x007D, &payload)
        };
        let sheet_with = |default_flags: u16, columns: &[u8]| {
            let bof = record(0x0809, &[0, 6, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
            let mut globals = bof.clone();
            // a style XF, the default cell XF, an unlocked cell XF
            globals.extend(xf(0x0005));
            globals.extend(xf(default_flags));
            globals.extend(xf(0x0000));
            let mut boundsheet = vec![0, 0, 0, 0, 0, 0, 1, 0, b'S'];
            let sheet_at = (globals.len() + 4 + boundsheet.len() + 4) as u32;
            boundsheet[..4].copy_from_slice(&sheet_at.to_le_bytes());
            globals.extend(record(0x0085, &boundsheet));
            globals.extend(record(0x000A, &[]));
            globals.extend(bof);
            globals.extend_from_slice(columns);
            globals.extend(record(0x000A, &[]));
            xls_biff::walk(&globals)
        };
        let carried = |binary: &XlsBinary| locks_carried(&binary.sheets[0], &binary.styles);

        assert!(carried(&sheet_with(0x0001, &[])));
        assert!(carried(&sheet_with(0x0001, &colinfo(1, 1, 2))));
        // every column unlocked: written for its style, the width is the default
        assert!(carried(&sheet_with(0x0001, &colinfo(0, 255, 2))));
        assert!(!carried(&sheet_with(0x0000, &[])));
        // an unlocked column past the custom-width limit (CW) keeps its style
        let wide = sheet_with(0x0001, &colinfo(100, 100, 2));
        assert!(carried(&wide));
        let cols = cols_xml(&wide.sheets[0], &wide.styles);
        assert!(cols.contains(r#"<col min="101" max="101""#), "{cols}");
        assert!(cols.contains(" style="), "{cols}");
    }

    #[test]
    fn reads_sheet_protection_records() {
        let record = |id: u16, payload: &[u8]| {
            let mut out = id.to_le_bytes().to_vec();
            out.extend_from_slice(&(payload.len() as u16).to_le_bytes());
            out.extend_from_slice(payload);
            out
        };
        let bof = record(0x0809, &[0, 6, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        let mut stream = bof.clone();
        let mut boundsheet = vec![0, 0, 0, 0, 0, 0, 1, 0, b'S'];
        let sheet_at = (stream.len() + 4 + boundsheet.len() + 4) as u32;
        boundsheet[..4].copy_from_slice(&sheet_at.to_le_bytes());
        stream.extend(record(0x0085, &boundsheet));
        stream.extend(record(0x000A, &[]));
        stream.extend(bof);
        stream.extend(record(0x0012, &[1, 0]));
        stream.extend(record(0x0063, &[1, 0]));
        stream.extend(record(0x0013, &[0xF9, 0xCC]));
        let mut feature = vec![0x67, 0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1];
        feature.extend_from_slice(&[0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x44, 0, 0]);
        stream.extend(record(0x0867, &feature));
        stream.extend(record(0x000A, &[]));

        let binary = xls_biff::walk(&stream);
        let protection = &binary.sheets[0].protection;
        assert!(protection.protected && protection.objects && !protection.scenarios);
        assert_eq!(protection.password, 0xCCF9);
        assert_eq!(protection.allowed, Some(0x4400));
    }
}
