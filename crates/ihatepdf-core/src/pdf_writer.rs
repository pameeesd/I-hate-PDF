use crate::{CoreError, DocumentBlock, TextRun};
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};

const PAGE_WIDTH: f32 = 595.28; // A4 width in pt
const PAGE_HEIGHT: f32 = 841.89; // A4 height in pt
const MARGIN_X: f32 = 56.0;
const MARGIN_TOP: f32 = 60.0;
const MARGIN_BOTTOM: f32 = 56.0;
const CONTENT_WIDTH: f32 = PAGE_WIDTH - (MARGIN_X * 2.0);

#[derive(Clone, Copy)]
enum FontVariant {
    Regular,
    Bold,
    Italic,
}

impl FontVariant {
    fn resource_name(self) -> &'static str {
        match self {
            FontVariant::Regular => "F1",
            FontVariant::Bold => "F2",
            FontVariant::Italic => "F3",
        }
    }
}

/// Render parsed `DocumentBlock`s into a paginated, valid PDF document in memory.
pub fn render_blocks_to_pdf(blocks: &[DocumentBlock]) -> Result<Vec<u8>, CoreError> {
    let mut doc = Document::with_version("1.4");
    let pages_id = doc.new_object_id();

    let f1_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
        "Encoding" => "WinAnsiEncoding",
    });
    let f2_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica-Bold",
        "Encoding" => "WinAnsiEncoding",
    });
    let f3_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica-Oblique",
        "Encoding" => "WinAnsiEncoding",
    });

    let resources_id = doc.add_object(dictionary! {
        "Font" => dictionary! {
            "F1" => f1_id,
            "F2" => f2_id,
            "F3" => f3_id,
        },
    });

    let mut page_ops: Vec<Vec<Operation>> = vec![Vec::new()];
    let mut y = PAGE_HEIGHT - MARGIN_TOP;

    let ensure_space = |needed: f32, y_pos: &mut f32, pages: &mut Vec<Vec<Operation>>| {
        if *y_pos - needed < MARGIN_BOTTOM {
            pages.push(Vec::new());
            *y_pos = PAGE_HEIGHT - MARGIN_TOP;
        }
    };

    for block in blocks {
        match block {
            DocumentBlock::PageBreak => {
                if !page_ops.last().map(|p| p.is_empty()).unwrap_or(true) {
                    page_ops.push(Vec::new());
                    y = PAGE_HEIGHT - MARGIN_TOP;
                }
            }
            DocumentBlock::Heading { level, runs } => {
                let font_size = match level {
                    1 => 18.0,
                    2 => 14.5,
                    _ => 12.5,
                };
                let line_height = font_size * 1.38;
                let text = flatten_runs(runs);
                let lines = wrap_text(&text, CONTENT_WIDTH, font_size);
                let total_h = (lines.len() as f32) * line_height + 10.0;
                ensure_space(total_h, &mut y, &mut page_ops);

                y -= 4.0;
                for line in lines {
                    push_text_line(
                        page_ops.last_mut().unwrap(),
                        MARGIN_X,
                        y,
                        FontVariant::Bold,
                        font_size,
                        &line,
                    );
                    y -= line_height;
                }
                y -= 6.0;
            }
            DocumentBlock::Paragraph {
                runs,
                is_list_item,
                list_index: _,
            } => {
                let font_size = 11.0;
                let line_height = 16.0;
                let text = flatten_runs(runs);
                if text.trim().is_empty() {
                    y -= 8.0;
                    if y < MARGIN_BOTTOM {
                        page_ops.push(Vec::new());
                        y = PAGE_HEIGHT - MARGIN_TOP;
                    }
                    continue;
                }

                let indent = if *is_list_item { 16.0 } else { 0.0 };
                let variant = dominant_variant(runs);
                let lines = wrap_text(&text, CONTENT_WIDTH - indent, font_size);

                for (idx, line) in lines.iter().enumerate() {
                    ensure_space(line_height, &mut y, &mut page_ops);
                    if *is_list_item && idx == 0 {
                        push_text_line(
                            page_ops.last_mut().unwrap(),
                            MARGIN_X + 4.0,
                            y,
                            FontVariant::Bold,
                            font_size,
                            "-",
                        );
                    }
                    push_text_line(
                        page_ops.last_mut().unwrap(),
                        MARGIN_X + indent,
                        y,
                        variant,
                        font_size,
                        line,
                    );
                    y -= line_height;
                }
                y -= 6.0;
            }
            DocumentBlock::Table { rows } => {
                let font_size = 10.0;
                let line_height = 13.0;
                let padding = 7.0;
                let page_body = PAGE_HEIGHT - MARGIN_TOP - MARGIN_BOTTOM;

                for (r_idx, row) in rows.iter().enumerate() {
                    let col_w = CONTENT_WIDTH / row.len().max(1) as f32;
                    let max_chars = chars_that_fit(col_w - 12.0, font_size);
                    let cells: Vec<Vec<String>> =
                        row.iter().map(|cell| wrap_chars(cell, max_chars)).collect();
                    let total = cells.iter().map(Vec::len).max().unwrap_or(1);
                    let variant = if r_idx == 0 {
                        FontVariant::Bold
                    } else {
                        FontVariant::Regular
                    };

                    // Una fila que no cabe en una página entera se reparte entre varias.
                    let mut start = 0;
                    while start < total {
                        let remaining = (total - start) as f32 * line_height + padding;
                        let needed = if remaining <= page_body {
                            remaining
                        } else {
                            line_height + padding
                        };
                        ensure_space(needed, &mut y, &mut page_ops);
                        let fit = ((y - MARGIN_BOTTOM - padding) / line_height).floor() as usize;
                        let count = fit.clamp(1, total - start);
                        let height = count as f32 * line_height + padding;
                        let ops = page_ops.last_mut().unwrap();

                        // Draw subtle row border
                        ops.push(Operation::new("q", vec![]));
                        ops.push(Operation::new(
                            "RG",
                            vec![0.85_f32.into(), 0.85_f32.into(), 0.85_f32.into()],
                        ));
                        ops.push(Operation::new("w", vec![0.5_f32.into()]));
                        ops.push(Operation::new(
                            "re",
                            vec![
                                MARGIN_X.into(),
                                (y - height + 5.0).into(),
                                CONTENT_WIDTH.into(),
                                height.into(),
                            ],
                        ));
                        ops.push(Operation::new("S", vec![]));
                        ops.push(Operation::new("Q", vec![]));

                        for (c_idx, lines) in cells.iter().enumerate() {
                            let cell_x = MARGIN_X + (c_idx as f32) * col_w + 6.0;
                            for (l_idx, line) in lines.iter().skip(start).take(count).enumerate() {
                                let line_y = y - 9.0 - l_idx as f32 * line_height;
                                push_text_line(ops, cell_x, line_y, variant, font_size, line);
                            }
                        }
                        y -= height;
                        start += count;
                    }
                }
                y -= 10.0;
            }
        }
    }

    let total_pages = page_ops.len();
    let mut kids = Vec::with_capacity(total_pages);

    for (idx, mut ops) in page_ops.into_iter().enumerate() {
        // Subtle footer with page number
        let footer = format!("Página {} de {}", idx + 1, total_pages);
        push_text_line(
            &mut ops,
            PAGE_WIDTH - MARGIN_X - 72.0,
            28.0,
            FontVariant::Regular,
            8.5,
            &footer,
        );

        let content = Content { operations: ops };
        let content_bytes = content
            .encode()
            .map_err(|e| CoreError::PdfError(format!("Error codificando contenido PDF: {e}")))?;
        let content_id = doc.add_object(Stream::new(dictionary! {}, content_bytes));

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Contents" => content_id,
            "Resources" => resources_id,
            "MediaBox" => vec![0.into(), 0.into(), PAGE_WIDTH.into(), PAGE_HEIGHT.into()],
        });
        kids.push(page_id.into());
    }

    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => total_pages as i64,
        }),
    );

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| CoreError::PdfError(format!("Error generando bytes PDF: {e}")))?;
    Ok(out)
}

fn push_text_line(
    ops: &mut Vec<Operation>,
    x: f32,
    y: f32,
    variant: FontVariant,
    size: f32,
    text: &str,
) {
    let encoded = encode_winansi(text);
    ops.push(Operation::new("BT", vec![]));
    ops.push(Operation::new(
        "Tf",
        vec![Object::Name(variant.resource_name().as_bytes().to_vec()), size.into()],
    ));
    ops.push(Operation::new("Td", vec![x.into(), y.into()]));
    ops.push(Operation::new("Tj", vec![Object::string_literal(encoded)]));
    ops.push(Operation::new("ET", vec![]));
}

fn flatten_runs(runs: &[TextRun]) -> String {
    let mut s = String::new();
    for r in runs {
        s.push_str(&r.text);
    }
    s
}

fn dominant_variant(runs: &[TextRun]) -> FontVariant {
    let mut bold_chars = 0usize;
    let mut italic_chars = 0usize;
    let mut total_chars = 0usize;
    for r in runs {
        let n = r.text.chars().count();
        total_chars += n;
        if r.bold {
            bold_chars += n;
        }
        if r.italic {
            italic_chars += n;
        }
    }
    if total_chars > 0 && bold_chars * 2 >= total_chars {
        FontVariant::Bold
    } else if total_chars > 0 && italic_chars * 2 >= total_chars {
        FontVariant::Italic
    } else {
        FontVariant::Regular
    }
}

fn chars_that_fit(max_width: f32, font_size: f32) -> usize {
    // Average Helvetica glyph width ~ 0.52 * font_size
    ((max_width / (font_size * 0.52)).floor() as usize).max(1)
}

fn wrap_text(text: &str, max_width: f32, font_size: f32) -> Vec<String> {
    wrap_chars(text, chars_that_fit(max_width, font_size).max(16))
}

/// Reparte el texto en líneas de hasta `max_chars`; las palabras más largas se parten.
fn wrap_chars(text: &str, max_chars: usize) -> Vec<String> {
    let mut result = Vec::new();

    for raw_line in text.split('\n') {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            result.push(String::new());
            continue;
        }

        let mut current = String::new();
        for word in trimmed.split_whitespace() {
            if !current.is_empty() {
                if current.chars().count() + 1 + word.chars().count() <= max_chars {
                    current.push(' ');
                    current.push_str(word);
                    continue;
                }
                result.push(std::mem::take(&mut current));
            }
            let mut rest: Vec<char> = word.chars().collect();
            while rest.len() > max_chars {
                result.push(rest.drain(..max_chars).collect());
            }
            current = rest.into_iter().collect();
        }
        if !current.is_empty() {
            result.push(current);
        }
    }

    if result.is_empty() {
        result.push(String::new());
    }
    result
}

/// Encode Unicode string into Windows-1252 (WinAnsiEncoding) bytes so Spanish accents
/// (`áéíóúñü¿¡`) render properly with Type1 Helvetica fonts in PDF.
fn encode_winansi(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for ch in text.chars() {
        let byte = match ch {
            '\u{0020}'..='\u{007E}' => ch as u8,
            '\u{00A0}'..='\u{00FF}' => ch as u8,
            '€' => 0x80,
            '‚' => 0x82,
            'ƒ' => 0x83,
            '„' => 0x84,
            '…' => 0x85,
            '†' => 0x86,
            '‡' => 0x87,
            '‰' => 0x89,
            'Š' => 0x8A,
            '‹' => 0x8B,
            'Œ' => 0x8C,
            'Ž' => 0x8E,
            '‘' => 0x91,
            '’' => 0x92,
            '“' => 0x93,
            '”' => 0x94,
            '•' => 0x95,
            '–' => 0x96,
            '—' => 0x97,
            '™' => 0x99,
            'š' => 0x9A,
            '›' => 0x9B,
            'œ' => 0x9C,
            'ž' => 0x9E,
            'Ÿ' => 0x9F,
            '\t' => b' ',
            _ => b'?',
        };
        out.push(byte);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(prefix: &str, count: usize) -> Vec<String> {
        (0..count).map(|n| format!("{prefix}{n}")).collect()
    }

    fn table(cells: Vec<String>) -> Vec<u8> {
        render_blocks_to_pdf(&[DocumentBlock::Table { rows: vec![cells] }]).expect("render")
    }

    fn assert_contains_all(pdf: &[u8], expected: &[String]) {
        let text = crate::extract_pdf_text(pdf).expect("extract").full_text;
        let found: Vec<&str> = text.split_whitespace().collect();
        for word in expected {
            assert!(found.contains(&word.as_str()), "falta {word}: {text}");
        }
    }

    /// Altura a la que se escribe cada texto del documento.
    fn text_heights(pdf: &[u8]) -> Vec<f32> {
        let doc = Document::load_mem(pdf).unwrap();
        doc.get_pages()
            .values()
            .flat_map(|id| {
                Content::decode(&doc.get_page_content(*id).unwrap())
                    .unwrap()
                    .operations
            })
            .filter(|op| op.operator == "Td")
            .map(|op| match &op.operands[1] {
                Object::Integer(n) => *n as f32,
                Object::Real(n) => *n as f32,
                other => panic!("altura inesperada: {other:?}"),
            })
            .collect()
    }

    #[test]
    fn long_table_cells_are_wrapped_instead_of_cut() {
        let long = words("palabra", 40);
        let pdf = table(vec!["Medicion".into(), long.join(" "), "Resultado".into()]);
        assert_contains_all(&pdf, &long);
    }

    #[test]
    fn a_word_wider_than_its_column_is_split_without_losing_letters() {
        let long: String = ('a'..='z').cycle().take(120).collect();
        let pdf = table(vec![long.clone(), "b".into(), "c".into(), "d".into()]);
        let text = crate::extract_pdf_text(&pdf).expect("extract").full_text;
        let joined: String = text.split_whitespace().collect();
        assert!(!text.contains('\u{2026}'), "{text}");
        assert!(joined.contains(&long[..15]) && joined.contains(&long[105..]), "{text}");
    }

    #[test]
    fn a_row_taller_than_a_page_continues_on_the_next_one() {
        let long = words("dato", 900);
        let pdf = table(vec![long.join(" "), "fin".into()]);

        assert!(crate::inspect_pdf(&pdf).unwrap().page_count > 1);
        assert_contains_all(&pdf, &long);
        // El pie de página se escribe a 28 pt; nada más puede quedar bajo el margen.
        let low: Vec<f32> = text_heights(&pdf)
            .into_iter()
            .filter(|y| *y < MARGIN_BOTTOM - 15.0 && (*y - 28.0).abs() > 0.1)
            .collect();
        assert!(low.is_empty(), "texto fuera de la página: {low:?}");
    }
}
