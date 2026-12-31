//! Admit a bounded spreadsheet before calamine materializes its two dense ranges.
use std::fs::File;
use std::io::{Cursor, Write};
use std::path::Path;

use calamine::{Ods, Reader};
use quick_xml::events::{BytesStart, Event};
use zip::{CompressionMethod, ZipArchive, ZipWriter, write::SimpleFileOptions};

use crate::ods_layout::{OdsWorkbookLayout, read_ods_layout};
use crate::{SidecarError, xml_util::copy_entry_bounded};

const CELLS: u64 = 1_000_000;
const TEXT_BYTES: u64 = 32 << 20;
/// `styles.xml` and `meta.xml` only feed the layout; a larger one is left unread.
const STYLES_BYTES: u64 = 4 << 20;
const META_BYTES: u64 = 1 << 20;
const MIME: &[u8] = b"application/vnd.oasis.opendocument.spreadsheet";
const TEMPLATE: &[u8] = b"application/vnd.oasis.opendocument.spreadsheet-template";

fn invalid(reason: impl std::fmt::Display) -> SidecarError {
    SidecarError::Workbook(format!("OpenDocument spreadsheet: {reason}"))
}

fn repeats(e: &BytesStart<'_>, key: &str) -> Result<u64, SidecarError> {
    match e.try_get_attribute(key).map_err(invalid)? {
        None => Ok(1),
        Some(a) => a
            .value
            .parse::<u64>()
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(|| invalid("invalid repeat count")),
    }
}

// Use the same qualified tag/attribute names as the reader. Count the enclosing
// rectangle (not just populated cells) and the bytes of repeated strings/formulas.
fn check_grid(xml: &[u8], cells: u64, text_bytes: u64) -> Result<(), SidecarError> {
    let mut r = quick_xml::Reader::from_str(std::str::from_utf8(xml).map_err(invalid)?);
    r.config_mut().expand_empty_elements = true;
    let (mut sheets, mut used, mut text, mut depth) = (0u64, 0u64, 0u64, 0usize);
    let mut sheet: Option<(u64, u64)> = None; // rows, widest row
    let mut row: Option<(u64, u64, u64)> = None; // repetitions, width, text bytes
    let mut cell: Option<(u64, u64, u64)> = None; // repetitions, opening tag offset, inserted spaces
    loop {
        let start = r.buffer_position();
        match r.read_event().map_err(invalid)? {
            Event::Start(e) => {
                depth += 1;
                if depth > 128 {
                    return Err(invalid("XML nesting limit exceeded"));
                }
                match e.name().as_ref() {
                    "table:table" => {
                        sheets += 1;
                        if sheets > 256 || sheet.replace((0, 0)).is_some() {
                            return Err(invalid("unsupported sheet count or nested table"));
                        }
                    }
                    "table:table-row" => {
                        if sheet.is_none() || row.is_some() {
                            return Err(invalid("unexpected row"));
                        }
                        row = Some((repeats(&e, "table:number-rows-repeated")?, 0, 0));
                    }
                    "table:table-cell" | "table:covered-table-cell" => {
                        if row.is_none() || cell.is_some() {
                            return Err(invalid("unexpected cell"));
                        }
                        cell = Some((repeats(&e, "table:number-columns-repeated")?, start, 0));
                    }
                    "text:s" => {
                        if let Some((_, _, spaces)) = &mut cell {
                            *spaces = spaces.saturating_add(repeats(&e, "text:c")?);
                        }
                    }
                    _ => {}
                }
            }
            Event::End(e) => {
                depth = depth
                    .checked_sub(1)
                    .ok_or_else(|| invalid("unexpected closing tag"))?;
                match e.name().as_ref() {
                    "table:table-cell" | "table:covered-table-cell" => {
                        let (copies, from, spaces) =
                            cell.take().ok_or_else(|| invalid("unexpected cell end"))?;
                        let (_, width, bytes) =
                            row.as_mut().ok_or_else(|| invalid("missing row"))?;
                        *width = width.saturating_add(copies);
                        *bytes = bytes.saturating_add(
                            (r.buffer_position() - from)
                                .saturating_add(spaces)
                                .saturating_mul(copies),
                        );
                    }
                    "table:table-row" => {
                        let (copies, width, bytes) =
                            row.take().ok_or_else(|| invalid("unexpected row end"))?;
                        let (height, widest) =
                            sheet.as_mut().ok_or_else(|| invalid("missing sheet"))?;
                        *height = height.saturating_add(copies);
                        *widest = (*widest).max(width);
                        text = text.saturating_add(bytes.saturating_mul(copies));
                        if *height > 1_048_576
                            || *widest > 16_384
                            || used.saturating_add(height.saturating_mul(*widest)) > cells
                            || text > text_bytes
                        {
                            return Err(invalid("expanded workbook exceeds the import budget"));
                        }
                    }
                    "table:table" => {
                        let (h, w) = sheet
                            .take()
                            .ok_or_else(|| invalid("unexpected sheet end"))?;
                        used += h * w;
                    }
                    _ => {}
                }
            }
            Event::Decl(d) => {
                if let Some(enc) = d.encoding() {
                    if !enc.map_err(invalid)?.eq_ignore_ascii_case("utf-8") {
                        return Err(invalid("unsupported content encoding"));
                    }
                }
            }
            Event::DocType(_) => return Err(invalid("DTD not supported")),
            Event::Eof if depth == 0 && sheets > 0 => return Ok(()),
            Event::Eof => return Err(invalid("incomplete workbook")),
            _ => {}
        }
    }
}

/// The cell reader over the verified parts, and the layout it does not read.
pub(crate) fn open(
    source: &Path,
) -> Result<(Ods<Cursor<Vec<u8>>>, Option<OdsWorkbookLayout>), SidecarError> {
    let file = File::open(source)?;
    if file.metadata()?.len() > 64 << 20 {
        return Err(invalid("input exceeds 64 MiB"));
    }
    let mut zip = ZipArchive::new(file)?;
    let mut part = |name: &str, cap: u64| -> Result<Vec<u8>, SidecarError> {
        let mut e = zip.by_name(name)?;
        let size = e.size();
        if size > cap {
            return Err(invalid(format!("{name} exceeds import limit")));
        }
        let mut bytes = Vec::new();
        copy_entry_bounded(&mut e, size, cap, &mut bytes)?;
        Ok(bytes)
    };
    let mime = part("mimetype", 128)?;
    if mime != MIME && mime != TEMPLATE {
        return Err(invalid("not a spreadsheet or spreadsheet template"));
    }
    let manifest = part("META-INF/manifest.xml", 1 << 20)?;
    let tree = roxmltree::Document::parse(std::str::from_utf8(&manifest).map_err(invalid)?)
        .map_err(invalid)?;
    if tree
        .descendants()
        .any(|n| n.tag_name().name() == "encryption-data")
    {
        return Err(invalid("password required"));
    }
    let xml = part("content.xml", 16 << 20)?;
    check_grid(&xml, CELLS, TEXT_BYTES)?;
    // The layout is optional: a missing or unreadable styles or metadata part
    // must not refuse a workbook whose cells are fine.
    let styles = part("styles.xml", STYLES_BYTES).unwrap_or_default();
    let meta = part("meta.xml", META_BYTES).unwrap_or_default();
    let layout = read_ods_layout(&xml, &styles, &meta);

    // Pass only the verified bytes to the parser. It must not reopen a file
    // that changed after validation or inflate an unrelated package part.
    let mut snapshot = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, data) in [
        ("mimetype", MIME),
        ("META-INF/manifest.xml", &manifest),
        ("content.xml", &xml),
    ] {
        snapshot.start_file(name, options)?;
        snapshot.write_all(data)?;
    }
    let workbook = Ods::new(snapshot.finish()?).map_err(invalid)?;
    Ok((workbook, layout))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accounts_for_the_rectangle_and_repeated_text_before_opening() {
        let data = br#"<table:table><table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="3"><text:s text:c="10"/></table:table-cell></table:table-row></table:table>"#;
        assert!(check_grid(data, 6, 4096).is_ok());
        assert!(check_grid(data, 5, 4096).is_err());
        assert!(check_grid(data, 6, 32).is_err());
    }
}
