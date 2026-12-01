pub mod docx_parser;
pub mod docx_writer;
pub mod pdf_ops;
pub mod pdf_writer;

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Errors emitted by the pure-Rust document engine.
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("Archivo inválido o corrupto: {0}")]
    InvalidInput(String),

    #[error("El archivo PDF está cifrado o protegido con contraseña")]
    EncryptedPdf,

    #[error("Error al procesar estructura XML/OOXML: {0}")]
    XmlError(String),

    #[error("Error al procesar archivo ZIP/DOCX: {0}")]
    ZipError(String),

    #[error("Error al procesar documento PDF: {0}")]
    PdfError(String),

    #[error("Rango de páginas inválido: {0}")]
    InvalidPageRange(String),
}

/// High-level metadata extracted from a PDF without persisting any document copy.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PdfMetadata {
    pub page_count: usize,
    pub pdf_version: String,
    pub title: Option<String>,
    pub author: Option<String>,
    pub creator: Option<String>,
    pub is_encrypted: bool,
    pub byte_size: usize,
}

/// Text extracted from a single PDF page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PageText {
    pub page_number: usize,
    pub paragraphs: Vec<String>,
}

/// Full text extraction result returned to Web/Tauri clients.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PdfTextResult {
    pub page_count: usize,
    pub pages: Vec<PageText>,
    pub full_text: String,
}

/// Structured block parsed from a DOCX document for rendering into PDF.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocumentBlock {
    Heading {
        level: u8,
        runs: Vec<TextRun>,
    },
    Paragraph {
        runs: Vec<TextRun>,
        is_list_item: bool,
        list_index: Option<usize>,
    },
    Table {
        rows: Vec<Vec<String>>,
    },
    PageBreak,
}

/// Styled text run inside a DOCX paragraph or heading.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
}

/// Convert a DOCX byte slice into a PDF byte vector in memory.
pub fn docx_to_pdf(docx_bytes: &[u8]) -> Result<Vec<u8>, CoreError> {
    let blocks = docx_parser::parse_docx(docx_bytes)?;
    pdf_writer::render_blocks_to_pdf(&blocks)
}

/// Convert a PDF byte slice into a DOCX byte vector in memory.
pub fn pdf_to_docx(pdf_bytes: &[u8], title: Option<&str>) -> Result<Vec<u8>, CoreError> {
    let extracted = pdf_ops::extract_pdf_text(pdf_bytes)?;
    docx_writer::build_docx_from_pages(&extracted.pages, title.unwrap_or("Documento convertido"))
}

/// Build a DOCX archive from pre-extracted page paragraphs (useful when a client
/// decodes complex CID/subsetted fonts via PDF.js and passes clean UTF-8 lines to Rust).
pub fn build_docx_from_pages(pages: &[PageText], title: &str) -> Result<Vec<u8>, CoreError> {
    docx_writer::build_docx_from_pages(pages, title)
}

/// Inspect PDF metadata without modifying or storing the file.
pub fn inspect_pdf(pdf_bytes: &[u8]) -> Result<PdfMetadata, CoreError> {
    pdf_ops::inspect_pdf(pdf_bytes)
}

/// Extract per-page text from a PDF in memory.
pub fn extract_pdf_text(pdf_bytes: &[u8]) -> Result<PdfTextResult, CoreError> {
    pdf_ops::extract_pdf_text(pdf_bytes)
}

/// Merge multiple PDF byte slices into a single PDF in memory.
pub fn merge_pdfs(pdfs: &[&[u8]]) -> Result<Vec<u8>, CoreError> {
    pdf_ops::merge_pdfs(pdfs)
}

/// Split a PDF by keeping only the pages matched by `page_spec` (1-based, e.g. "1-3, 5").
pub fn split_pdf(pdf_bytes: &[u8], page_spec: &str) -> Result<Vec<u8>, CoreError> {
    pdf_ops::split_pdf(pdf_bytes, page_spec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_docx_to_pdf_and_back() {
        let pages = vec![
            PageText {
                page_number: 1,
                paragraphs: vec![
                    "Informe Técnico: Arquitectura Local-First".to_string(),
                    "Este documento contiene caracteres en español: á, é, í, ó, ú, ñ, ¿cómo estás?"
                        .to_string(),
                ],
            },
            PageText {
                page_number: 2,
                paragraphs: vec![
                    "Segunda página de verificación.".to_string(),
                    "Procesamiento 100% en memoria sin servidores externos.".to_string(),
                ],
            },
        ];

        let docx_bytes = build_docx_from_pages(&pages, "Informe").expect("build docx");
        assert!(docx_bytes.starts_with(b"PK"));

        let pdf_bytes = docx_to_pdf(&docx_bytes).expect("docx to pdf");
        assert!(pdf_bytes.starts_with(b"%PDF-"));

        let meta = inspect_pdf(&pdf_bytes).expect("inspect generated pdf");
        assert_eq!(meta.page_count, 2);
        assert!(!meta.is_encrypted);

        let extracted = extract_pdf_text(&pdf_bytes).expect("extract text");
        assert_eq!(extracted.page_count, 2);
        assert!(extracted.full_text.contains("Local-First"));
        assert!(extracted.full_text.contains("Segunda"));

        let roundtrip_docx = pdf_to_docx(&pdf_bytes, Some("Roundtrip")).expect("pdf to docx");
        assert!(roundtrip_docx.starts_with(b"PK"));
    }

    #[test]
    fn merge_and_split_pdfs_work_in_memory() {
        let doc1 = build_docx_from_pages(
            &[PageText {
                page_number: 1,
                paragraphs: vec!["Documento Uno".to_string()],
            }],
            "Doc1",
        )
        .unwrap();
        let doc2 = build_docx_from_pages(
            &[
                PageText {
                    page_number: 1,
                    paragraphs: vec!["Documento Dos - Página 1".to_string()],
                },
                PageText {
                    page_number: 2,
                    paragraphs: vec!["Documento Dos - Página 2".to_string()],
                },
            ],
            "Doc2",
        )
        .unwrap();

        let pdf1 = docx_to_pdf(&doc1).unwrap();
        let pdf2 = docx_to_pdf(&doc2).unwrap();

        let merged = merge_pdfs(&[&pdf1, &pdf2]).unwrap();
        let merged_meta = inspect_pdf(&merged).unwrap();
        assert_eq!(merged_meta.page_count, 3);

        let split = split_pdf(&merged, "2-3").unwrap();
        let split_meta = inspect_pdf(&split).unwrap();
        assert_eq!(split_meta.page_count, 2);
    }
}
