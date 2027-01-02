//! ODS layout the cell reader leaves behind: calamine returns an `.ods` sheet's
//! values and formulas, but the column widths, hand-set row heights, hidden
//! columns, merged areas and the page header/footer live in the package's
//! `content.xml` and `styles.xml` (ODF 1.2 part 1, §9.1 tables, §16.8 page
//! styles), and the title a header can show in `meta.xml`. Without them every column opens at the default width, long text
//! is cut at the next cell, and the printed pages lose their running header
//! and page numbers.
//!
//! All three are a stranger's XML. `odf_input` hands over the bytes it has
//! size-capped, and everything built from them here has its own bound: this
//! reader matches namespaces, so it cannot lean on the grid budget, which
//! counts the prefixed names the cell reader sees.

use std::collections::HashMap;

use quick_xml::events::Event;
use roxmltree::{Document, Node};

const TABLE_NS: &str = "urn:oasis:names:tc:opendocument:xmlns:table:1.0";
const STYLE_NS: &str = "urn:oasis:names:tc:opendocument:xmlns:style:1.0";
const TEXT_NS: &str = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
const DC_NS: &str = "http://purl.org/dc/elements/1.1/";

/// The xlsx width unit is the default face's digit: Calibri 11, 7px at 96 dpi,
/// in every workbook this importer writes.
const DIGIT_PX: f64 = 7.0;
/// Rows the row-height map can address (the shared writer's `u16` rows, whose
/// last value stands for every row past them).
const MAX_HEIGHT_ROWS: u32 = 65_535;
/// A repeated column or row run past this is the table's padding to the
/// format's edge, not content.
const MAX_RUN: u32 = 16_384;

const MAX_ROW: u32 = 1_048_576;
const MAX_COLUMN: u32 = 16_384;
const MAX_SHEETS: usize = 256;
const MAX_XML_DEPTH: usize = 128;
const MAX_ATTRIBUTES: usize = 256;
const MAX_MASTER_PAGES: usize = 1_024;
const MAX_HEADER_BYTES: usize = 4_096;
/// Excel does not open a header or footer with more, its codes included.
const MAX_HEADER_CHARS: usize = 255;
/// Excel's limit for a style name, font name or number format.
const MAX_NAME_BYTES: usize = 255;
const MAX_DATA_STYLES: usize = 4_096;
const MAX_STYLE_PARTS: usize = 64;
/// Distinct cell looks; each takes three `cellXfs` entries.
const MAX_LOOKS: usize = 4_096;
/// Across the workbook.
const MAX_STYLED_CELLS: u64 = 1_000_000;
const MAX_HEIGHT_ENTRIES: u64 = 500_000;
const MAX_MERGES: u64 = 100_000;

/// What the whole workbook may still write.
struct Budget {
    styled_cells: u64,
    row_heights: u64,
    merges: u64,
}

impl Budget {
    fn take(left: &mut u64, amount: u64) -> bool {
        let fits = amount <= *left;
        if fits {
            *left -= amount;
        }
        fits
    }
}

/// The layout of one sheet, in the workbook's sheet order.
#[derive(Default, Debug, PartialEq)]
pub(crate) struct OdsSheetLayout {
    /// `<cols>` (or empty).
    pub cols_xml: String,
    /// Hand-set heights: row -> (twips, custom).
    pub row_heights: HashMap<u16, (u16, bool)>,
    /// `<mergeCells>` (or empty).
    pub merges_xml: String,
    /// `<pageMargins>` and `<headerFooter>` (or empty).
    pub header_footer_xml: String,
    /// The `s` index of every cell holding a value, by (row, column).
    pub cell_styles: HashMap<(u32, u32), u16>,
}

/// The workbook's cell formats: the `styles.xml` written beside the sheets
/// and, per plain format, its short-date and date+time twins (a date value
/// keeps the cell's font and alignment and gains the date number format).
#[derive(Debug, PartialEq)]
pub(crate) struct OdsWorkbookLayout {
    pub sheets: Vec<OdsSheetLayout>,
    pub styles_xml: String,
    pub date_variants: HashMap<u16, (u16, u16)>,
}

/// The layout of every sheet, from the `content.xml`, `styles.xml` and
/// `meta.xml` of an `.ods`; `None` when the content cannot be read, which
/// leaves the cells as calamine gives them.
pub(crate) fn read_ods_layout(
    content: &[u8],
    styles: &[u8],
    meta: &[u8],
) -> Option<OdsWorkbookLayout> {
    let content = parse_bounded(content)?;
    let styles_doc = parse_bounded(styles);

    let automatic = automatic_styles(content.root_element());
    let master_pages = styles_doc
        .as_ref()
        .map(|doc| master_pages(doc.root_element(), &title_code(meta)))
        .unwrap_or_default();

    let mut formats = CellFormats::new(
        content.root_element(),
        styles_doc.as_ref().map(|doc| doc.root_element()),
    );
    let mut budget = Budget {
        styled_cells: MAX_STYLED_CELLS,
        row_heights: MAX_HEIGHT_ENTRIES,
        merges: MAX_MERGES,
    };
    let sheets = content
        .descendants()
        .filter(|node| is_table(*node, "table") && is_top_level_table(*node))
        .take(MAX_SHEETS)
        .map(|table| sheet_layout(table, &automatic, &master_pages, &mut formats, &mut budget))
        .collect();
    let (styles_xml, date_variants) = formats.styles_xml();
    Some(OdsWorkbookLayout {
        sheets,
        styles_xml,
        date_variants,
    })
}

/// What a `text:title` field reads in xlsx header/footer codes: the document's
/// title as literal text, or the file name field for a document without one,
/// which is what LibreOffice shows there.
fn title_code(meta: &[u8]) -> String {
    let title = parse_bounded(meta).and_then(|doc| {
        let title = doc.descendants().find(|node| {
            node.tag_name().namespace() == Some(DC_NS) && node.tag_name().name() == "title"
        })?;
        // in pieces when a comment or CDATA stands in it
        let pieces: String = title
            .children()
            .filter(|node| node.is_text())
            .filter_map(|node| node.text())
            .collect();
        let text: String = pieces
            .trim()
            .chars()
            .take(MAX_HEADER_CHARS)
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect();
        (!text.is_empty()).then(|| text.replace('&', "&&"))
    });
    title.unwrap_or_else(|| "&F".to_string())
}

/// roxmltree recurses over elements and compares an element's attributes
/// pairwise, so both are bounded before it sees the text. DTDs are refused.
fn parse_bounded(xml: &[u8]) -> Option<Document<'_>> {
    let text = std::str::from_utf8(xml).ok()?;
    let mut reader = quick_xml::Reader::from_str(text);
    let mut depth = 0usize;
    let crowded = |e: &quick_xml::events::BytesStart<'_>| {
        e.attributes()
            .with_checks(false)
            .nth(MAX_ATTRIBUTES)
            .is_some()
    };
    loop {
        match reader.read_event().ok()? {
            Event::Start(e) => {
                depth += 1;
                if depth > MAX_XML_DEPTH || crowded(&e) {
                    return None;
                }
            }
            Event::Empty(e) if crowded(&e) => return None,
            Event::End(_) => depth = depth.checked_sub(1)?,
            Event::DocType(_) => return None,
            Event::Eof => break,
            _ => {}
        }
    }
    Document::parse(text).ok()
}

/// The properties of the automatic styles a table, its columns and rows name.
#[derive(Default)]
struct AutomaticStyles {
    column_width_pt: HashMap<String, f64>,
    /// row style -> (height in pt, the height is hand-set)
    row_height: HashMap<String, (f64, bool)>,
    table_master_page: HashMap<String, String>,
}

fn automatic_styles(root: Node) -> AutomaticStyles {
    let mut styles = AutomaticStyles::default();
    for style in root
        .descendants()
        .filter(|node| node.tag_name().namespace() == Some(STYLE_NS))
        .filter(|node| node.tag_name().name() == "style")
    {
        let Some(name) = style.attribute((STYLE_NS, "name")) else {
            continue;
        };
        let properties = |local: &str| {
            style
                .children()
                .find(|child| child.tag_name().name() == local)
        };
        match style.attribute((STYLE_NS, "family")) {
            Some("table-column") => {
                if let Some(width) = properties("table-column-properties")
                    .and_then(|node| node.attribute((STYLE_NS, "column-width")))
                    .and_then(length_pt)
                {
                    styles.column_width_pt.insert(name.to_string(), width);
                }
            }
            Some("table-row") => {
                if let Some(node) = properties("table-row-properties") {
                    // an optimal-height row is fitted to its content on open;
                    // only a hand-set one keeps the stored height
                    let set = node.attribute((STYLE_NS, "use-optimal-row-height")) == Some("false");
                    if let Some(height) =
                        node.attribute((STYLE_NS, "row-height")).and_then(length_pt)
                    {
                        styles.row_height.insert(name.to_string(), (height, set));
                    }
                }
            }
            Some("table") => {
                if let Some(page) = style.attribute((STYLE_NS, "master-page-name")) {
                    styles
                        .table_master_page
                        .insert(name.to_string(), page.to_string());
                }
            }
            _ => {}
        }
    }
    styles
}

/// Each master page's header and footer, already in xlsx's `&L&C&R` codes.
#[derive(Default, Clone)]
struct HeaderFooter {
    header: Option<String>,
    footer: Option<String>,
    /// `<pageMargins>` from the page layout the master page names
    margins: Option<String>,
}

fn master_pages(root: Node, title: &str) -> HashMap<String, HeaderFooter> {
    let layouts: HashMap<&str, Node> = root
        .descendants()
        .filter(|node| node.tag_name().namespace() == Some(STYLE_NS))
        .filter(|node| node.tag_name().name() == "page-layout")
        .filter_map(|node| Some((node.attribute((STYLE_NS, "name"))?, node)))
        .collect();
    let mut pages = HashMap::new();
    for page in root
        .descendants()
        .filter(|node| node.tag_name().namespace() == Some(STYLE_NS))
        .filter(|node| node.tag_name().name() == "master-page")
        .take(MAX_MASTER_PAGES)
    {
        let Some(name) = page.attribute((STYLE_NS, "name")) else {
            continue;
        };
        let part = |local: &str| {
            page.children()
                .find(|child| child.tag_name().name() == local)
                .filter(|node| node.attribute((STYLE_NS, "display")) != Some("false"))
                .and_then(|node| header_footer_codes(node, title))
                .filter(|codes| codes.len() <= MAX_HEADER_BYTES)
                .map(|codes| fit_header(&codes))
        };
        let shown = |local: &str| {
            page.children().any(|child| {
                child.tag_name().name() == local
                    && child.attribute((STYLE_NS, "display")) != Some("false")
            })
        };
        let margins = page
            .attribute((STYLE_NS, "page-layout-name"))
            .and_then(|layout| layouts.get(layout))
            .map(|layout| page_margins_xml(*layout, shown("header"), shown("footer")));
        pages.insert(
            name.to_string(),
            HeaderFooter {
                header: part("header"),
                footer: part("footer"),
                margins,
            },
        );
    }
    pages
}

/// The start of `codes` that Excel accepts, never ending inside a `&` code.
fn fit_header(codes: &str) -> String {
    let mut fitted = String::new();
    let mut room = MAX_HEADER_CHARS;
    let mut chars = codes.chars();
    while let Some(first) = chars.next() {
        let code = if first == '&' { chars.next() } else { None };
        let size = first.len_utf16() + code.map_or(0, char::len_utf16);
        if size > room {
            break;
        }
        room -= size;
        fitted.push(first);
        fitted.extend(code);
    }
    fitted
}

/// A `style:header` / `style:footer` as xlsx header/footer codes: its three
/// regions as `&L`, `&C`, `&R`, or its bare paragraphs centred (a page style
/// without regions shows its text in the middle). `None` when it holds no text.
fn header_footer_codes(part: Node, title: &str) -> Option<String> {
    let region = |local: &str| {
        part.children()
            .find(|child| child.tag_name().name() == local)
            .map(|region| paragraphs_codes(region, title))
            .filter(|text| !text.is_empty())
    };
    let left = region("region-left");
    let center = region("region-center");
    let right = region("region-right");
    let codes = if left.is_some() || center.is_some() || right.is_some() {
        [("&L", left), ("&C", center), ("&R", right)]
            .into_iter()
            .filter_map(|(code, text)| text.map(|text| format!("{code}{text}")))
            .collect::<String>()
    } else {
        let text = paragraphs_codes(part, title);
        if text.is_empty() {
            return None;
        }
        format!("&C{text}")
    };
    (!codes.is_empty()).then_some(codes)
}

/// The paragraphs under `node`, one line each, with their fields as codes.
fn paragraphs_codes(node: Node, title: &str) -> String {
    let mut text = String::new();
    let paragraphs = node.children().filter(|child| {
        child.tag_name().namespace() == Some(TEXT_NS) && child.tag_name().name() == "p"
    });
    for (index, paragraph) in paragraphs.enumerate() {
        if index > 0 {
            text.push('\n');
        }
        inline_codes(paragraph, title, &mut text);
        if text.len() > MAX_HEADER_BYTES {
            break;
        }
    }
    text
}

fn inline_codes(node: Node, title: &str, out: &mut String) {
    for child in node.children() {
        // an oversized header is dropped, so stop growing it: every title field
        // repeats the whole title
        if out.len() > MAX_HEADER_BYTES {
            return;
        }
        if child.is_text() {
            // a literal ampersand is doubled in header/footer codes
            out.push_str(&child.text().unwrap_or_default().replace('&', "&&"));
            continue;
        }
        if child.tag_name().namespace() != Some(TEXT_NS) {
            continue;
        }
        match child.tag_name().name() {
            "sheet-name" => out.push_str("&A"),
            "page-number" => out.push_str("&P"),
            "page-count" => out.push_str("&N"),
            "title" => out.push_str(title),
            "file-name" => out.push_str("&F"),
            "date" => out.push_str("&D"),
            "time" => out.push_str("&T"),
            "s" => {
                let count = child
                    .attribute((TEXT_NS, "c"))
                    .and_then(|value| value.parse::<usize>().ok())
                    .unwrap_or(1)
                    .min(64);
                out.push_str(&" ".repeat(count));
            }
            "tab" => out.push(' '),
            "line-break" => out.push('\n'),
            _ => inline_codes(child, title, out),
        }
    }
}

fn sheet_layout(
    table: Node,
    automatic: &AutomaticStyles,
    master_pages: &HashMap<String, HeaderFooter>,
    formats: &mut CellFormats,
    budget: &mut Budget,
) -> OdsSheetLayout {
    let mut layout = OdsSheetLayout::default();
    // the cell style a column hands its cells, by column
    let mut column_cell_style: Vec<(u32, u32, String)> = Vec::new();

    // columns: widths and hidden spans, in order
    let mut cols = String::new();
    let mut column = 0u32;
    for node in table
        .descendants()
        .filter(|node| is_table(*node, "table-column") && owning_table(*node) == Some(table))
    {
        if column >= MAX_COLUMN {
            break;
        }
        let run = repeated(node, "number-columns-repeated");
        let repeat = run.min(MAX_COLUMN - column);
        if let Some(style) = style_name(node, "default-cell-style-name") {
            column_cell_style.push((column, column + repeat, style.to_string()));
        }
        let width = node
            .attribute((TABLE_NS, "style-name"))
            .and_then(|style| automatic.column_width_pt.get(style))
            .copied();
        let hidden = matches!(
            node.attribute((TABLE_NS, "visibility")),
            Some("collapse") | Some("filter")
        );
        if run <= MAX_RUN && (width.is_some() || hidden) {
            let width = width
                .map(|points| format!(r#" width="{}" customWidth="1""#, width_from_pt(points)))
                .unwrap_or_default();
            let hidden = if hidden { r#" hidden="1""# } else { "" };
            cols.push_str(&format!(
                r#"<col min="{}" max="{}"{width}{hidden}/>"#,
                column + 1,
                column + repeat
            ));
        }
        column += repeat;
    }
    if !cols.is_empty() {
        layout.cols_xml = format!("<cols>{cols}</cols>");
    }

    // rows: hand-set heights, and the merged areas the cells span
    let mut merges = Vec::new();
    let mut row = 0u32;
    for node in table
        .descendants()
        .filter(|node| is_table(*node, "table-row") && owning_table(*node) == Some(table))
    {
        if row >= MAX_ROW {
            break;
        }
        let run = repeated(node, "number-rows-repeated");
        let repeat = run.min(MAX_ROW - row);
        if let Some((height, set)) = node
            .attribute((TABLE_NS, "style-name"))
            .and_then(|style| automatic.row_height.get(style))
            .copied()
            && set
            && run <= MAX_RUN
        {
            let twips = (height * 20.0).round().clamp(0.0, f64::from(u16::MAX)) as u16;
            let end = (row + repeat).min(MAX_HEIGHT_ROWS);
            if Budget::take(&mut budget.row_heights, u64::from(end.saturating_sub(row))) {
                for index in row..end {
                    layout.row_heights.insert(index as u16, (twips, true));
                }
            }
        }
        let row_cell_style = style_name(node, "default-cell-style-name");
        let mut cell_column = 0u32;
        for cell in node.children().filter(|child| {
            is_table(*child, "table-cell") || is_table(*child, "covered-table-cell")
        }) {
            if cell_column >= MAX_COLUMN {
                break;
            }
            let cell_run = repeated(cell, "number-columns-repeated");
            let cell_repeat = cell_run.min(MAX_COLUMN - cell_column);
            if is_table(cell, "table-cell")
                && holds_value(cell)
                && run <= MAX_RUN
                && cell_run <= MAX_RUN
            {
                let own = style_name(cell, "style-name").or(row_cell_style);
                // a run past what may still be styled is left as it is
                if u64::from(repeat) * u64::from(cell_repeat) <= budget.styled_cells {
                    // a repeated cell with no style of its own takes the default
                    // of the column each copy lands in
                    for c in cell_column..cell_column + cell_repeat {
                        let style = own
                            .or_else(|| column_default(&column_cell_style, c))
                            .unwrap_or("Default");
                        if let Some(index) = formats.plain(style)
                            && Budget::take(&mut budget.styled_cells, u64::from(repeat))
                        {
                            for r in row..row + repeat {
                                layout.cell_styles.insert((r, c), index);
                            }
                        }
                    }
                }
            }
            // a span stops at the edge of the grid
            let across = repeated(cell, "number-columns-spanned").min(MAX_COLUMN - cell_column);
            let down = repeated(cell, "number-rows-spanned").min(MAX_ROW - row);
            if is_table(cell, "table-cell") && (across > 1 || down > 1) {
                // a repeated row repeats its merges. One spanning rows cannot
                // (the copies would overlap), and past MAX_RUN the run is padding
                let copies = if down == 1 && run <= MAX_RUN {
                    repeat
                } else {
                    1
                };
                for first in row..row + copies {
                    if !Budget::take(&mut budget.merges, 1) {
                        break;
                    }
                    merges.push(format!(
                        r#"<mergeCell ref="{}:{}"/>"#,
                        crate::xlsx_package::cell_reference(first, cell_column),
                        crate::xlsx_package::cell_reference(
                            first + down - 1,
                            cell_column + across - 1
                        ),
                    ));
                }
            }
            cell_column += cell_repeat;
        }
        row += repeat;
    }
    if !merges.is_empty() {
        layout.merges_xml = format!(
            r#"<mergeCells count="{}">{}</mergeCells>"#,
            merges.len(),
            merges.concat()
        );
    }

    // the page style's running header and footer
    let page = table
        .attribute((TABLE_NS, "style-name"))
        .and_then(|style| automatic.table_master_page.get(style))
        .map(String::as_str)
        .unwrap_or("Default");
    if let Some(parts) = master_pages.get(page) {
        let mut xml = String::new();
        if let Some(header) = &parts.header {
            xml.push_str(&format!(
                "<oddHeader>{}</oddHeader>",
                crate::xlsx_package::escape_xml(header)
            ));
        }
        if let Some(footer) = &parts.footer {
            xml.push_str(&format!(
                "<oddFooter>{}</oddFooter>",
                crate::xlsx_package::escape_xml(footer)
            ));
        }
        let margins = parts.margins.clone().unwrap_or_default();
        let header_footer = if xml.is_empty() {
            String::new()
        } else {
            format!("<headerFooter>{xml}</headerFooter>")
        };
        // pageMargins precedes headerFooter in a worksheet
        layout.header_footer_xml = format!("{margins}{header_footer}");
    }
    layout
}

/// The default cell style of the column, from spans that are in column order
/// and do not overlap.
fn column_default(spans: &[(u32, u32, String)], column: u32) -> Option<&str> {
    let after = spans.partition_point(|(first, _, _)| *first <= column);
    spans[..after]
        .last()
        .filter(|(_, end, _)| column < *end)
        .map(|(_, _, style)| style.as_str())
}

const FO_NS: &str = "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0";

/// xlsx `<pageMargins>` for an ODF page layout. ODF keeps the header and
/// footer inside the page margins, as boxes of their own height and spacing;
/// xlsx measures the body margin from the paper edge and the header from the
/// edge too, so a shown header's box adds to the top margin and the header
/// itself sits on the page margin (Excel opening an `.ods`: margin 0, header
/// 0.75cm + 0.25cm spacing -> top 1cm, header 0). Unset lengths are 0 (ODF).
fn page_margins_xml(layout: Node, header: bool, footer: bool) -> String {
    let child = |local: &str| {
        layout
            .children()
            .find(|node| node.tag_name().name() == local)
    };
    let page = child("page-layout-properties");
    let length = |node: Option<Node>, name: &str| {
        node.and_then(|node| node.attribute((FO_NS, name)))
            .and_then(length_pt)
            .unwrap_or(0.0)
    };
    let band = |style: &str, gap: &str| {
        let properties = child(style).and_then(|node| {
            node.children()
                .find(|inner| inner.tag_name().name() == "header-footer-properties")
        });
        length(properties, "min-height").max(length(properties, "height")) + length(properties, gap)
    };
    let top = length(page, "margin-top");
    let bottom = length(page, "margin-bottom");
    let header_band = if header {
        band("header-style", "margin-bottom")
    } else {
        0.0
    };
    let footer_band = if footer {
        band("footer-style", "margin-top")
    } else {
        0.0
    };
    // Excel's own margin fields stop at 49 inches
    let inches = |points: f64| ((points / 72.0).min(49.0) * 10_000.0).round() / 10_000.0;
    format!(
        r#"<pageMargins left="{}" right="{}" top="{}" bottom="{}" header="{}" footer="{}"/>"#,
        inches(length(page, "margin-left")),
        inches(length(page, "margin-right")),
        inches(top + header_band),
        inches(bottom + footer_band),
        inches(top),
        inches(bottom),
    )
}

const NUMBER_NS: &str = "urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0";
/// Excel shows at most this many decimal places.
const MAX_DIGITS: usize = 30;

/// An ODF data style (ODF 1.2 part 1, §16.27) as an Excel format code; `None`
/// for a style this cannot spell (boolean, unknown parts). `style:map`
/// conditions become Excel sections: each mapped style (positive, zero) in
/// order, the style itself last (the negative section of `value()>=0`).
fn data_style_code(name: &str, styles: &HashMap<String, Node>, depth: usize) -> Option<String> {
    let style = styles.get(name)?;
    let own = data_style_body(*style)?;
    if depth > 4 {
        return Some(own);
    }
    // a format code has four sections at most: three mapped ones and its own
    let mut sections: Vec<String> = style
        .children()
        .take(MAX_STYLE_PARTS)
        .filter(|child| {
            child.tag_name().namespace() == Some(STYLE_NS) && child.tag_name().name() == "map"
        })
        .filter_map(|map| map.attribute((STYLE_NS, "apply-style-name")))
        .take(3)
        .filter_map(|applied| data_style_code(applied, styles, depth + 1))
        .collect();
    if sections.is_empty() {
        return Some(own);
    }
    sections.push(own);
    Some(sections.join(";")).filter(|code| code.len() <= MAX_NAME_BYTES)
}

fn data_style_body(style: Node) -> Option<String> {
    let kind = style.tag_name().name();
    if kind == "boolean-style" {
        return None;
    }
    if kind == "text-style" {
        return Some("@".to_string());
    }
    let mut code = String::new();
    for part in style
        .children()
        .take(MAX_STYLE_PARTS)
        .filter(|child| child.is_element())
    {
        if code.len() > MAX_NAME_BYTES
            || part.text().is_some_and(|text| text.len() > MAX_NAME_BYTES)
        {
            return None;
        }
        if part.tag_name().namespace() != Some(NUMBER_NS) {
            continue;
        }
        let attr = |name: &str| part.attribute((NUMBER_NS, name));
        let long = attr("style") == Some("long");
        match part.tag_name().name() {
            "number" => {
                // no decimal-places: as many as the value needs (General)
                let Some(decimals) = attr("decimal-places")
                    .and_then(|v| v.parse::<usize>().ok())
                    .map(|v| v.min(MAX_DIGITS))
                else {
                    code.push_str("General");
                    continue;
                };
                let integers = attr("min-integer-digits")
                    .and_then(|v| v.parse::<usize>().ok())
                    .unwrap_or(1)
                    .min(MAX_DIGITS);
                let min_decimals = part
                    .attributes()
                    .find(|a| a.name() == "min-decimal-places")
                    .and_then(|a| a.value().parse::<usize>().ok())
                    .unwrap_or(decimals)
                    .min(decimals);
                let mut integer = if integers == 0 {
                    "#".to_string()
                } else {
                    "0".repeat(integers)
                };
                if attr("grouping") == Some("true") {
                    // #,##0 / #,#00: the digit pattern padded to four places, comma after the first
                    while integer.len() < 4 {
                        integer.insert(0, '#');
                    }
                    integer.insert(integer.len() - 3, ',');
                }
                code.push_str(&integer);
                if decimals > 0 {
                    code.push('.');
                    code.push_str(&"0".repeat(min_decimals));
                    code.push_str(&"#".repeat(decimals - min_decimals));
                }
            }
            "scientific-number" => {
                let decimals = attr("decimal-places")
                    .and_then(|v| v.parse::<usize>().ok())
                    .unwrap_or(2)
                    .min(MAX_DIGITS);
                let exponent = attr("min-exponent-digits")
                    .and_then(|v| v.parse::<usize>().ok())
                    .unwrap_or(2)
                    .min(MAX_DIGITS);
                code.push_str(&format!(
                    "0.{}E+{}",
                    "0".repeat(decimals),
                    "0".repeat(exponent.max(1))
                ));
            }
            "fraction" => code.push_str("# ?/?"),
            "text" => {
                let text = part.text().unwrap_or_default();
                if text == "%" {
                    code.push('%');
                } else if !text.is_empty() {
                    code.push('"');
                    code.push_str(&text.replace('"', ""));
                    code.push('"');
                }
            }
            "currency-symbol" => {
                let symbol = part.text().unwrap_or_default().replace(['"', ']'], "");
                if !symbol.is_empty() {
                    code.push_str(&format!("[${symbol}]"));
                }
            }
            "day" => code.push_str(if long { "dd" } else { "d" }),
            "month" => code.push_str(match (attr("textual") == Some("true"), long) {
                (true, true) => "mmmm",
                (true, false) => "mmm",
                (false, true) => "mm",
                (false, false) => "m",
            }),
            "year" => code.push_str(if long { "yyyy" } else { "yy" }),
            "day-of-week" => code.push_str(if long { "dddd" } else { "ddd" }),
            "hours" => code.push_str(if long { "hh" } else { "h" }),
            "minutes" => code.push_str(if long { "mm" } else { "m" }),
            "seconds" => code.push_str(if long { "ss" } else { "s" }),
            "am-pm" => code.push_str("AM/PM"),
            "fill-character" | "embedded-text" => {}
            _ => return None,
        }
    }
    if code.len() > MAX_NAME_BYTES {
        return None;
    }
    Some(if code.is_empty() {
        "General".to_string()
    } else {
        code
    })
}

/// A cell that carries a value or text (calamine writes only those).
fn holds_value(cell: Node) -> bool {
    cell.attribute((
        "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
        "value-type",
    ))
    .is_some()
        || cell
            .children()
            .any(|child| child.tag_name().namespace() == Some(TEXT_NS))
}

/// The look of a cell style once its parent chain is applied.
#[derive(Clone, Default, PartialEq)]
struct CellLook {
    font: String,
    size_pt: f64,
    bold: bool,
    italic: bool,
    underline: bool,
    color: Option<String>,
    fill: Option<String>,
    horizontal: Option<&'static str>,
    vertical: Option<&'static str>,
    wrap: bool,
    /// Excel format code from the style's data style (number, date, currency…)
    number_format: Option<String>,
}

/// The cell styles a package declares (automatic ones in content.xml, named
/// ones in styles.xml, the table-cell default style at the root of every
/// chain) and the xlsx formats the sheets use, numbered as they are met.
struct CellFormats {
    styles: HashMap<String, (Option<String>, Vec<(String, String)>)>,
    /// data style name -> Excel format code
    data_styles: HashMap<String, String>,
    fonts: HashMap<String, String>,
    base: CellLook,
    looks: Vec<CellLook>,
    by_name: HashMap<String, Option<u16>>,
}

/// cellXfs 0..2 are the default, short date and date+time formats, as in
/// STYLES_XML: a style's plain format starts at 3, its date twins follow it.
const FIRST_STYLE_XF: u16 = 3;
const DEFAULT_FONT: &str = "Arial";
/// ODF's default text size where a document states none (LibreOffice writes
/// none for its own 10pt default).
const DEFAULT_SIZE_PT: f64 = 10.0;

impl CellFormats {
    fn new(content: Node, styles: Option<Node>) -> Self {
        let mut formats = CellFormats {
            styles: HashMap::new(),
            data_styles: HashMap::new(),
            fonts: HashMap::new(),
            base: CellLook {
                font: DEFAULT_FONT.to_string(),
                size_pt: DEFAULT_SIZE_PT,
                ..CellLook::default()
            },
            looks: Vec::new(),
            by_name: HashMap::new(),
        };
        for root in [Some(content), styles].into_iter().flatten() {
            for face in root.descendants().filter(|n| {
                n.tag_name().namespace() == Some(STYLE_NS) && n.tag_name().name() == "font-face"
            }) {
                if let (Some(name), Some(family)) = (
                    face.attribute((STYLE_NS, "name")),
                    face.attribute((
                        "urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0",
                        "font-family",
                    )),
                ) {
                    if family.len() <= MAX_NAME_BYTES {
                        formats.fonts.insert(
                            name.to_string(),
                            family.trim_matches(['\'', '"']).to_string(),
                        );
                    }
                }
            }
            for style in root.descendants().filter(|n| {
                n.tag_name().namespace() == Some(STYLE_NS)
                    && n.tag_name().name() == "style"
                    && n.attribute((STYLE_NS, "family")) == Some("table-cell")
            }) {
                let Some(name) = style_value(style, (STYLE_NS, "name")) else {
                    continue;
                };
                let parent =
                    style_value(style, (STYLE_NS, "parent-style-name")).map(str::to_string);
                let mut props = properties(style);
                if let Some(data) = style_value(style, (STYLE_NS, "data-style-name")) {
                    props.push(("data-style-name".to_string(), data.to_string()));
                }
                formats.styles.insert(name.to_string(), (parent, props));
            }
        }
        // data styles may sit in either part and name each other through style:map
        let data_nodes: HashMap<String, Node> = [Some(content), styles]
            .into_iter()
            .flatten()
            .flat_map(|root| root.descendants())
            .filter(|n| {
                n.tag_name().namespace() == Some(NUMBER_NS)
                    && n.tag_name().name().ends_with("-style")
            })
            .filter_map(|n| Some((n.attribute((STYLE_NS, "name"))?.to_string(), n)))
            .take(MAX_DATA_STYLES)
            .collect();
        for name in data_nodes.keys() {
            if let Some(code) = data_style_code(name, &data_nodes, 0) {
                formats.data_styles.insert(name.clone(), code);
            }
        }
        for root in [Some(content), styles].into_iter().flatten() {
            if let Some(default) = root.descendants().find(|n| {
                n.tag_name().namespace() == Some(STYLE_NS)
                    && n.tag_name().name() == "default-style"
                    && n.attribute((STYLE_NS, "family")) == Some("table-cell")
            }) {
                let base = formats.base.clone();
                formats.base = formats.apply(base, &properties(default));
            }
        }
        formats
    }

    /// The plain format of a style; `None` for a style that looks like the
    /// default (the cell keeps xf 0).
    fn plain(&mut self, name: &str) -> Option<u16> {
        if let Some(found) = self.by_name.get(name) {
            return *found;
        }
        let look = self.resolve(name, 0);
        let index = if look == self.base {
            None
        } else {
            let position = match self.looks.iter().position(|seen| *seen == look) {
                Some(position) => Some(position),
                None if self.looks.len() < MAX_LOOKS => {
                    self.looks.push(look);
                    Some(self.looks.len() - 1)
                }
                None => None,
            };
            position.map(|position| FIRST_STYLE_XF + 3 * position as u16)
        };
        self.by_name.insert(name.to_string(), index);
        index
    }

    fn resolve(&self, name: &str, depth: usize) -> CellLook {
        let Some((parent, props)) = self.styles.get(name) else {
            return self.base.clone();
        };
        let inherited = match parent {
            Some(parent) if depth < 16 => self.resolve(parent, depth + 1),
            _ => self.base.clone(),
        };
        self.apply(inherited, props)
    }

    fn apply(&self, mut look: CellLook, props: &[(String, String)]) -> CellLook {
        let mut fixed_alignment = true;
        let mut horizontal = None;
        for (key, value) in props {
            match key.as_str() {
                "font-name" => {
                    look.font = self
                        .fonts
                        .get(value)
                        .cloned()
                        .unwrap_or_else(|| value.clone());
                }
                "font-size" => {
                    if let Some(points) = length_pt(value) {
                        look.size_pt = points.clamp(1.0, 409.0);
                    }
                }
                "font-weight" => {
                    look.bold = value == "bold" || value.parse::<u32>().is_ok_and(|w| w >= 600);
                }
                "font-style" => look.italic = value == "italic" || value == "oblique",
                "text-underline-style" => look.underline = value != "none",
                "color" => look.color = hex_color(value),
                "background-color" => look.fill = hex_color(value),
                "text-align-source" => fixed_alignment = value == "fix",
                "text-align" => {
                    horizontal = match value.as_str() {
                        "start" | "left" => Some("left"),
                        "center" => Some("center"),
                        "end" | "right" => Some("right"),
                        "justify" => Some("justify"),
                        _ => None,
                    }
                }
                "vertical-align" => {
                    look.vertical = match value.as_str() {
                        "top" => Some("top"),
                        "middle" => Some("center"),
                        "bottom" => Some("bottom"),
                        _ => look.vertical,
                    }
                }
                "wrap-option" => look.wrap = value == "wrap",
                "data-style-name" => {
                    // the General style ("N0" with no decimals) is no format
                    look.number_format = self
                        .data_styles
                        .get(value)
                        .filter(|code| code.as_str() != "General")
                        .cloned();
                }
                _ => {}
            }
        }
        if fixed_alignment && horizontal.is_some() {
            look.horizontal = horizontal;
        }
        look
    }

    /// styles.xml, and each plain format's (short date, date+time) twins.
    fn styles_xml(&self) -> (String, HashMap<u16, (u16, u16)>) {
        let mut fonts = vec![font_xml(&self.base)];
        let mut fills = vec![
            r#"<fill><patternFill patternType="none"/></fill>"#.to_string(),
            r#"<fill><patternFill patternType="gray125"/></fill>"#.to_string(),
        ];
        let mut xfs = vec![
            r#"<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>"#.to_string(),
            r#"<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>"#.to_string(),
            r#"<xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>"#.to_string(),
        ];
        let mut variants = HashMap::new();
        let mut number_formats: Vec<String> = Vec::new();
        for (position, look) in self.looks.iter().enumerate() {
            let own_format = look
                .number_format
                .as_ref()
                .map(|code| 164 + intern(&mut number_formats, code.clone()));
            let font = intern(&mut fonts, font_xml(look));
            let fill = match &look.fill {
                Some(rgb) => intern(
                    &mut fills,
                    format!(
                        r#"<fill><patternFill patternType="solid"><fgColor rgb="FF{rgb}"/><bgColor indexed="64"/></patternFill></fill>"#
                    ),
                ),
                None => 0,
            };
            let mut alignment = String::new();
            if let Some(horizontal) = look.horizontal {
                alignment.push_str(&format!(r#" horizontal="{horizontal}""#));
            }
            if let Some(vertical) = look.vertical {
                alignment.push_str(&format!(r#" vertical="{vertical}""#));
            }
            if look.wrap {
                alignment.push_str(r#" wrapText="1""#);
            }
            let alignment_xml = if alignment.is_empty() {
                String::new()
            } else {
                format!("<alignment{alignment}/>")
            };
            let apply = if alignment.is_empty() {
                ""
            } else {
                r#" applyAlignment="1""#
            };
            // a style with its own data style keeps it for dates too
            let twins = match own_format {
                Some(id) => [id, id, id],
                None => [0, 14, 22],
            };
            for number_format in twins {
                let number = if number_format == 0 {
                    ""
                } else {
                    r#" applyNumberFormat="1""#
                };
                let body = if alignment_xml.is_empty() {
                    "/>".to_string()
                } else {
                    format!(">{alignment_xml}</xf>")
                };
                xfs.push(format!(
                    r#"<xf numFmtId="{number_format}" fontId="{font}" fillId="{fill}" borderId="0" xfId="0" applyFont="1"{}{apply}{number}{body}"#,
                    if fill > 0 { r#" applyFill="1""# } else { "" }
                ));
            }
            let plain = FIRST_STYLE_XF + 3 * position as u16;
            if own_format.is_none() {
                variants.insert(plain, (plain + 1, plain + 2));
            }
        }
        let num_fmts = if number_formats.is_empty() {
            String::new()
        } else {
            format!(
                r#"<numFmts count="{}">{}</numFmts>"#,
                number_formats.len(),
                number_formats
                    .iter()
                    .enumerate()
                    .map(|(index, code)| format!(
                        r#"<numFmt numFmtId="{}" formatCode="{}"/>"#,
                        164 + index,
                        crate::xlsx_package::escape_xml(code)
                    ))
                    .collect::<String>()
            )
        };
        let xml = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">{num_fmts}<fonts count="{}">{}</fonts><fills count="{}">{}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="{}">{}</cellXfs></styleSheet>"#,
            fonts.len(),
            fonts.concat(),
            fills.len(),
            fills.concat(),
            xfs.len(),
            xfs.concat()
        );
        (xml, variants)
    }
}

fn intern(list: &mut Vec<String>, xml: String) -> usize {
    match list.iter().position(|seen| *seen == xml) {
        Some(index) => index,
        None => {
            list.push(xml);
            list.len() - 1
        }
    }
}

fn font_xml(look: &CellLook) -> String {
    let mut xml = String::from("<font>");
    if look.bold {
        xml.push_str("<b/>");
    }
    if look.italic {
        xml.push_str("<i/>");
    }
    if look.underline {
        xml.push_str("<u/>");
    }
    xml.push_str(&format!(
        r#"<sz val="{}"/>"#,
        (look.size_pt * 100.0).round() / 100.0
    ));
    if let Some(rgb) = &look.color {
        xml.push_str(&format!(r#"<color rgb="FF{rgb}"/>"#));
    }
    xml.push_str(&format!(
        r#"<name val="{}"/></font>"#,
        crate::xlsx_package::escape_xml(&look.font)
    ));
    xml
}

/// `#rrggbb` as `RRGGBB`; `transparent` and anything else is no color.
fn hex_color(value: &str) -> Option<String> {
    let hex = value.strip_prefix('#')?;
    (hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| hex.to_ascii_uppercase())
}

/// The property names `CellFormats::apply` reads.
const CELL_PROPERTIES: [&str; 11] = [
    "font-name",
    "font-size",
    "font-weight",
    "font-style",
    "text-underline-style",
    "color",
    "background-color",
    "text-align-source",
    "text-align",
    "vertical-align",
    "wrap-option",
];

/// The formatting attributes of a style's property elements, by local name:
/// only those read here, each once, so resolving a parent chain stays cheap.
fn properties(style: Node) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    for child in style
        .children()
        .take(MAX_STYLE_PARTS)
        .filter(|child| child.is_element())
    {
        for attribute in child.attributes() {
            let (name, value) = (attribute.name(), attribute.value());
            if !CELL_PROPERTIES.contains(&name) || value.len() > MAX_NAME_BYTES {
                continue;
            }
            match found.iter_mut().find(|(key, _)| key == name) {
                Some(entry) => entry.1 = value.to_string(),
                None => found.push((name.to_string(), value.to_string())),
            }
        }
    }
    found
}

fn style_value<'a>(node: Node<'a, '_>, name: (&str, &str)) -> Option<&'a str> {
    node.attribute(name)
        .filter(|value| value.len() <= MAX_NAME_BYTES)
}

/// A table element's reference to a style.
fn style_name<'a>(node: Node<'a, '_>, attribute: &str) -> Option<&'a str> {
    style_value(node, (TABLE_NS, attribute))
}

fn is_table(node: Node, local: &str) -> bool {
    node.tag_name().namespace() == Some(TABLE_NS) && node.tag_name().name() == local
}

/// A sheet, not a table nested in a cell or a shape.
fn is_top_level_table(node: Node) -> bool {
    !node
        .ancestors()
        .skip(1)
        .any(|ancestor| is_table(ancestor, "table"))
}

fn owning_table<'a, 'input>(node: Node<'a, 'input>) -> Option<Node<'a, 'input>> {
    node.ancestors()
        .skip(1)
        .find(|ancestor| is_table(*ancestor, "table"))
}

fn repeated(node: Node, attribute: &str) -> u32 {
    node.attribute((TABLE_NS, attribute))
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value >= 1)
        .unwrap_or(1)
}

/// An ODF length in points: cm, mm, in, pt, pc or px (at 96 dpi).
fn length_pt(text: &str) -> Option<f64> {
    let text = text.trim();
    let split = text.find(|c: char| c.is_ascii_alphabetic())?;
    let value: f64 = text[..split].parse().ok()?;
    let points = match &text[split..] {
        "cm" => value * 72.0 / 2.54,
        "mm" => value * 72.0 / 25.4,
        "in" => value * 72.0,
        "pt" => value,
        "pc" => value * 12.0,
        "px" => value * 0.75,
        _ => return None,
    };
    (points.is_finite() && points >= 0.0).then_some(points)
}

/// An xlsx column width (default-face digits) for a width in points, rounded
/// up to the 1/256 the format stores.
fn width_from_pt(points: f64) -> f64 {
    // 255 digits is Excel's widest column
    ((points * 96.0 / 72.0 / DIGIT_PX * 256.0).ceil() / 256.0).min(255.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layout_of(content: &str, styles: &str) -> Option<OdsWorkbookLayout> {
        read_ods_layout(content.as_bytes(), styles.as_bytes(), b"")
    }

    /// A one-sheet `content.xml` with these automatic styles and table body.
    fn one_sheet(styles: &str, table: &str) -> String {
        format!(
            r#"<office:document-content {NS}><office:automatic-styles>{styles}</office:automatic-styles><office:body><office:spreadsheet><table:table>{table}</table:table></office:spreadsheet></office:body></office:document-content>"#
        )
    }

    #[test]
    fn repeated_cells_take_the_default_style_of_their_own_columns() {
        let content = one_sheet(
            r#"<style:style style:name="percent" style:family="table-cell"><style:text-properties fo:font-weight="bold"/></style:style>
<style:style style:name="money" style:family="table-cell"><style:text-properties fo:font-style="italic"/></style:style>"#,
            r#"<table:table-column table:default-cell-style-name="percent"/><table:table-column table:default-cell-style-name="money"/><table:table-column/>
<table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="3" office:value-type="float" office:value="1"/></table:table-row>"#,
        );
        let layout = layout_of(&content, "").unwrap();
        let styled = &layout.sheets[0].cell_styles;
        let percent = styled[&(0, 0)];
        let money = styled[&(0, 1)];
        assert_ne!(percent, money);
        assert_eq!((styled[&(1, 0)], styled[&(1, 1)]), (percent, money));
        // the third column has no default
        assert_eq!(styled.len(), 4);
    }

    #[test]
    fn a_repeated_row_repeats_its_merges_up_to_a_bound() {
        let merged =
            r#"<table:table-cell table:number-columns-spanned="2"/><table:covered-table-cell/>"#;
        let merges_of = |repeat: u32| {
            let content = one_sheet(
                "",
                &format!(
                    r#"<table:table-row table:number-rows-repeated="{repeat}">{merged}</table:table-row>"#
                ),
            );
            layout_of(&content, "").unwrap().sheets[0]
                .merges_xml
                .clone()
        };
        assert_eq!(
            merges_of(2),
            r#"<mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="A2:B2"/></mergeCells>"#
        );
        assert!(merges_of(MAX_RUN).starts_with(r#"<mergeCells count="16384">"#));
        // a run to the format's edge is padding
        assert!(merges_of(1_048_576).starts_with(r#"<mergeCells count="1">"#));

        // many long runs stop at the workbook's budget
        let rows = format!(
            r#"<table:table-row table:number-rows-repeated="16384">{merged}</table:table-row>"#
        )
        .repeat(10);
        let layout = layout_of(&one_sheet("", &rows), "").unwrap();
        assert!(
            layout.sheets[0]
                .merges_xml
                .starts_with(r#"<mergeCells count="100000">"#)
        );
    }

    #[test]
    fn a_title_field_reads_the_document_title_and_a_file_name_field_stays_one() {
        let content = one_sheet("", "<table:table-column/>");
        let header_of = |meta: &str, paragraphs: &str| {
            let styles = format!(
                r#"<office:document-styles {NS}><office:master-styles><style:master-page style:name="Default"><style:header>{paragraphs}</style:header></style:master-page></office:master-styles></office:document-styles>"#
            );
            read_ods_layout(content.as_bytes(), styles.as_bytes(), meta.as_bytes())
                .unwrap()
                .sheets[0]
                .header_footer_xml
                .clone()
        };
        let meta = |title: &str| {
            format!(
                r#"<office:document-meta {NS} xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:title>{title}</dc:title></office:meta></office:document-meta>"#
            )
        };
        let fields = "<text:p><text:title>cached</text:title> / <text:file-name/></text:p>";
        assert_eq!(
            header_of(&meta("Annual Plan"), fields),
            "<headerFooter><oddHeader>&amp;CAnnual Plan / &amp;F</oddHeader></headerFooter>"
        );
        // a literal ampersand is doubled, so `&P` in a title is not a page number
        assert_eq!(
            header_of(&meta("R&amp;D &amp;P"), "<text:p><text:title/></text:p>"),
            "<headerFooter><oddHeader>&amp;CR&amp;&amp;D &amp;&amp;P</oddHeader></headerFooter>"
        );
        for untitled in [String::new(), meta("  "), "not xml".to_string()] {
            assert_eq!(
                header_of(&untitled, "<text:p><text:title/></text:p>"),
                "<headerFooter><oddHeader>&amp;C&amp;F</oddHeader></headerFooter>"
            );
        }
        assert_eq!(
            header_of(
                &meta("Annual<!--note--> Plan<![CDATA[ & more]]>"),
                "<text:p><text:title/></text:p>"
            ),
            "<headerFooter><oddHeader>&amp;CAnnual Plan &amp;&amp; more</oddHeader></headerFooter>"
        );
        // Excel's 255 characters include the codes, and none is cut in half
        assert_eq!(
            header_of(
                &meta(&"t".repeat(300)),
                "<text:p>Report: <text:title/></text:p>"
            ),
            format!(
                "<headerFooter><oddHeader>&amp;CReport: {}</oddHeader></headerFooter>",
                "t".repeat(245)
            )
        );
        assert_eq!(
            header_of(
                &meta(&format!("{}&amp;x", "t".repeat(252))),
                "<text:p><text:title/></text:p>"
            ),
            format!(
                "<headerFooter><oddHeader>&amp;C{}</oddHeader></headerFooter>",
                "t".repeat(252)
            )
        );
        // a title repeated past what a header holds drops the header
        let crowded = format!("<text:p>{}</text:p>", "<text:title/>".repeat(10_000));
        assert_eq!(header_of(&meta(&"t".repeat(100_000)), &crowded), "");
    }

    const NS: &str = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0""#;

    #[test]
    fn widths_heights_merges_and_the_page_header_come_along() {
        let content = format!(
            r#"<office:document-content {NS}><office:automatic-styles>
<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="2.54cm"/></style:style>
<style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="72pt"/></style:style>
<style:style style:name="ro1" style:family="table-row"><style:table-row-properties style:row-height="0.5in" style:use-optimal-row-height="false"/></style:style>
<style:style style:name="ro2" style:family="table-row"><style:table-row-properties style:row-height="0.452cm" style:use-optimal-row-height="true"/></style:style>
<style:style style:name="ta1" style:family="table" style:master-page-name="Default"/>
</office:automatic-styles><office:body><office:spreadsheet>
<table:table table:name="S1" table:style-name="ta1">
<table:table-column table:style-name="co1"/>
<table:table-column table:style-name="co2" table:number-columns-repeated="2"/>
<table:table-column table:style-name="co2" table:visibility="collapse"/>
<table:table-column table:number-columns-repeated="1020"/>
<table:table-row table:style-name="ro1"><table:table-cell table:number-columns-spanned="2" table:number-rows-spanned="2"><text:p>a</text:p></table:table-cell><table:covered-table-cell/><table:table-cell/></table:table-row>
<table:table-row table:style-name="ro2"><table:covered-table-cell table:number-columns-repeated="2"/><table:table-cell/></table:table-row>
<table:table-row table:style-name="ro2" table:number-rows-repeated="1048574"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
</table:table></office:spreadsheet></office:body></office:document-content>"#
        );
        let styles = format!(
            r#"<office:document-styles {NS}><office:master-styles>
<style:master-page style:name="Default"><style:header><text:p><text:sheet-name>???</text:sheet-name> &amp; co</text:p></style:header><style:header-left style:display="false"/><style:footer><style:region-right><text:p>Page <text:page-number>1</text:page-number> of <text:page-count>9</text:page-count></text:p></style:region-right></style:footer></style:master-page>
</office:master-styles></office:document-styles>"#
        );
        let layouts = layout_of(&content, &styles).unwrap().sheets;
        assert_eq!(layouts.len(), 1);
        let layout = &layouts[0];
        // 2.54cm = 72pt = 96px = 13.71 Calibri 11 digits
        assert_eq!(
            layout.cols_xml,
            r#"<cols><col min="1" max="1" width="13.71484375" customWidth="1"/><col min="2" max="3" width="13.71484375" customWidth="1"/><col min="4" max="4" width="13.71484375" customWidth="1" hidden="1"/></cols>"#
        );
        // only the hand-set row keeps its height: 0.5in = 36pt = 720 twips
        assert_eq!(layout.row_heights, HashMap::from([(0, (720, true))]));
        assert_eq!(
            layout.merges_xml,
            r#"<mergeCells count="1"><mergeCell ref="A1:B2"/></mergeCells>"#
        );
        assert_eq!(
            layout.header_footer_xml,
            "<headerFooter><oddHeader>&amp;C&amp;A &amp;&amp; co</oddHeader><oddFooter>&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>"
        );
    }

    #[test]
    fn cell_styles_resolve_through_their_parents_into_xlsx_formats() {
        let content = format!(
            r##"<office:document-content {NS} xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"><office:font-face-decls><style:font-face style:name="Lib" svg:font-family="&apos;Liberation Sans&apos;"/></office:font-face-decls><office:automatic-styles>
<style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties style:text-align-source="fix" fo:background-color="#ffcc00" fo:wrap-option="wrap"/><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="11pt" fo:font-weight="bold"/></style:style>
<style:style style:name="ce2" style:family="table-cell" style:parent-style-name="Default"/>
</office:automatic-styles><office:body><office:spreadsheet>
<table:table table:name="S1">
<table:table-column table:default-cell-style-name="ce2"/><table:table-column/>
<table:table-row><table:table-cell table:style-name="ce1" office:value-type="string"><text:p>head</text:p></table:table-cell><table:table-cell office:value-type="date" table:style-name="ce1" office:date-value="2026-03-05"><text:p>05/03/26</text:p></table:table-cell></table:table-row>
<table:table-row><table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell><table:table-cell/></table:table-row>
</table:table></office:spreadsheet></office:body></office:document-content>"##
        );
        let styles = format!(
            r#"<office:document-styles {NS}><office:styles><style:default-style style:family="table-cell"><style:text-properties style:font-name="Lib"/></style:default-style><style:style style:name="Default" style:family="table-cell"/></office:styles></office:document-styles>"#
        );
        // font-face decls live in content.xml here; the default style names one
        let layout = layout_of(&content, &styles).unwrap();
        // ce1 is the first look (xf 3, twins 4 and 5); ce2 looks like the default
        assert_eq!(
            layout.sheets[0].cell_styles,
            HashMap::from([((0, 0), 3), ((0, 1), 3)])
        );
        assert_eq!(layout.date_variants, HashMap::from([(3, (4, 5))]));
        assert!(layout.styles_xml.contains(r#"<font><sz val="10"/><name val="Liberation Sans"/></font><font><b/><sz val="11"/><name val="Liberation Sans"/></font>"#), "{}", layout.styles_xml);
        assert!(
            layout.styles_xml.contains(r#"<fgColor rgb="FFFFCC00"/>"#),
            "{}",
            layout.styles_xml
        );
        assert!(layout.styles_xml.contains(r#"<xf numFmtId="14" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1"><alignment horizontal="center" wrapText="1"/></xf>"#), "{}", layout.styles_xml);
    }

    #[test]
    fn page_margins_hold_the_header_and_footer_bands_as_excel_opens_them() {
        let content = format!(
            r#"<office:document-content {NS}><office:body><office:spreadsheet><table:table table:name="S1"><table:table-row><table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>"#
        );
        let styles = format!(
            r#"<office:document-styles {NS}><office:automatic-styles><style:page-layout style:name="Mpm1"><style:page-layout-properties style:writing-mode="lr-tb"/><style:header-style><style:header-footer-properties fo:min-height="0.75cm" fo:margin-bottom="0.25cm"/></style:header-style><style:footer-style><style:header-footer-properties fo:min-height="0.75cm" fo:margin-top="0.25cm"/></style:footer-style></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="Mpm1"><style:header><text:p><text:sheet-name>???</text:sheet-name></text:p></style:header><style:footer><text:p>Page <text:page-number>1</text:page-number></text:p></style:footer></style:master-page></office:master-styles></office:document-styles>"#
        );
        let layout = layout_of(&content, &styles).unwrap();
        // Excel resaving such an .ods writes the same margins
        assert_eq!(
            layout.sheets[0].header_footer_xml,
            r#"<pageMargins left="0" right="0" top="0.3937" bottom="0.3937" header="0" footer="0"/><headerFooter><oddHeader>&amp;C&amp;A</oddHeader><oddFooter>&amp;CPage &amp;P</oddFooter></headerFooter>"#
        );
    }

    #[test]
    fn content_that_is_not_xml_has_no_layout() {
        assert_eq!(layout_of("not xml", ""), None);
    }

    /// The grid budget counts `table:` names; another prefix for the same
    /// namespace reaches this reader unbudgeted.
    #[test]
    fn huge_repeats_and_spans_stay_inside_the_grid_and_the_budgets() {
        let content = format!(
            r#"<office:document-content {NS} xmlns:t="urn:oasis:names:tc:opendocument:xmlns:table:1.0"><office:automatic-styles>
<style:style style:name="co" style:family="table-column"><style:table-column-properties style:column-width="100000000cm"/></style:style>
<style:style style:name="ro" style:family="table-row"><style:table-row-properties style:row-height="1in" style:use-optimal-row-height="false"/></style:style>
<style:style style:name="ce" style:family="table-cell"><style:text-properties fo:font-weight="bold"/></style:style>
</office:automatic-styles><office:body><office:spreadsheet><t:table>
<t:table-column t:style-name="co"/><t:table-column t:number-columns-repeated="4294967295" t:style-name="co"/><t:table-column t:style-name="co"/>
<t:table-row t:style-name="ro" t:number-rows-repeated="16384"><t:table-cell t:number-columns-repeated="16384" t:style-name="ce" office:value-type="string"/></t:table-row>
<t:table-row><t:table-cell t:number-columns-spanned="4294967295" t:number-rows-spanned="4294967295"/></t:table-row>
<t:table-row t:style-name="ro" t:number-rows-repeated="4294967295"><t:table-cell t:number-columns-repeated="4294967295" t:style-name="ce" office:value-type="string"/><t:table-cell t:number-columns-spanned="2"/></t:table-row>
<t:table-row t:style-name="ro"><t:table-cell/></t:table-row>
</t:table></office:spreadsheet></office:body></office:document-content>"#
        );
        let layout = layout_of(&content, "").unwrap();
        let sheet = &layout.sheets[0];
        assert_eq!(
            sheet.cols_xml,
            r#"<cols><col min="1" max="1" width="255" customWidth="1"/></cols>"#
        );
        // 16384 x 16384 styled cells are past the budget, so none is written
        assert!(sheet.cell_styles.is_empty());
        assert_eq!(sheet.row_heights.len(), 16_384);
        assert_eq!(
            sheet.merges_xml,
            r#"<mergeCells count="1"><mergeCell ref="A16385:XFD1048576"/></mergeCells>"#
        );
    }

    #[test]
    fn styles_that_are_too_deep_or_carry_a_dtd_are_left_unread() {
        let content = format!(
            r#"<office:document-content {NS}><office:body><office:spreadsheet><table:table><table:table-column/></table:table></office:spreadsheet></office:body></office:document-content>"#
        );
        let deep = format!(
            "<office:document-styles {NS}>{}{}</office:document-styles>",
            "<text:span>".repeat(100_000),
            "</text:span>".repeat(100_000)
        );
        let dtd = format!(r#"<!DOCTYPE x><office:document-styles {NS}/>"#);
        for styles in [deep, dtd] {
            assert_eq!(layout_of(&content, &styles).unwrap().sheets.len(), 1);
        }
        assert_eq!(layout_of(&deep_content(), ""), None);
    }

    fn deep_content() -> String {
        format!("{}{}", "<a>".repeat(100_000), "</a>".repeat(100_000))
    }

    #[test]
    fn odf_data_styles_become_excel_format_codes() {
        let xml = r#"<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"><office:styles>
<number:number-style style:name="N0"><number:number number:min-integer-digits="1"/></number:number-style>
<number:number-style style:name="N2"><number:number number:decimal-places="2" loext:min-decimal-places="2" number:min-integer-digits="1"/></number:number-style>
<number:number-style style:name="N4"><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/></number:number-style>
<number:number-style style:name="N9"><number:number number:decimal-places="3" loext:min-decimal-places="1" number:min-integer-digits="1"/></number:number-style>
<number:percentage-style style:name="N11"><number:number number:decimal-places="2" number:min-integer-digits="1"/><number:text>%</number:text></number:percentage-style>
<number:date-style style:name="N37"><number:day number:style="long"/><number:text>/</number:text><number:month number:style="long"/><number:text>/</number:text><number:year number:style="long"/></number:date-style>
<number:date-style style:name="N50"><number:month number:textual="true"/><number:text> </number:text><number:year/><number:text> </number:text><number:hours/><number:text>:</number:text><number:minutes number:style="long"/></number:date-style>
<number:number-style style:name="N60P0"><number:number number:decimal-places="0" number:min-integer-digits="1"/></number:number-style>
<number:number-style style:name="N60"><number:text>(</number:text><number:number number:decimal-places="0" number:min-integer-digits="1"/><number:text>)</number:text><style:map style:condition="value()&gt;=0" style:apply-style-name="N60P0"/></number:number-style>
</office:styles></office:document-styles>"#;
        let doc = Document::parse(xml).unwrap();
        let nodes: HashMap<String, Node> = doc
            .descendants()
            .filter(|n| {
                n.tag_name().namespace() == Some(NUMBER_NS)
                    && n.tag_name().name().ends_with("-style")
            })
            .map(|n| (n.attribute((STYLE_NS, "name")).unwrap().to_string(), n))
            .collect();
        let code = |name: &str| data_style_code(name, &nodes, 0);
        assert_eq!(code("N0").as_deref(), Some("General"));
        assert_eq!(code("N2").as_deref(), Some("0.00"));
        assert_eq!(code("N4").as_deref(), Some("#,##0.00"));
        assert_eq!(code("N9").as_deref(), Some("0.0##"));
        assert_eq!(code("N11").as_deref(), Some("0.00%"));
        assert_eq!(code("N37").as_deref(), Some(r#"dd"/"mm"/"yyyy"#));
        assert_eq!(code("N50").as_deref(), Some(r#"mmm" "yy" "h":"mm"#));
        assert_eq!(code("N60").as_deref(), Some(r#"0;"("0")""#));
    }

    #[test]
    fn odf_lengths_convert_to_points() {
        assert_eq!(length_pt("2.54cm"), Some(72.0));
        assert_eq!(length_pt("25.4mm"), Some(72.0));
        assert_eq!(length_pt("1in"), Some(72.0));
        assert_eq!(length_pt("6pc"), Some(72.0));
        assert_eq!(length_pt("96px"), Some(72.0));
        assert_eq!(length_pt("12"), None);
    }
}
