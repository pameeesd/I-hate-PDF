use ihatepdf_core::{PageText, PdfMetadata, PdfTextResult};

#[tauri::command]
fn convert_docx_to_pdf(bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    ihatepdf_core::docx_to_pdf(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn convert_pdf_to_docx(bytes: Vec<u8>, title: Option<String>) -> Result<Vec<u8>, String> {
    ihatepdf_core::pdf_to_docx(&bytes, title.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
fn build_docx_from_pages(pages: Vec<PageText>, title: String) -> Result<Vec<u8>, String> {
    ihatepdf_core::build_docx_from_pages(&pages, &title).map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_pdf_bytes(bytes: Vec<u8>) -> Result<PdfMetadata, String> {
    ihatepdf_core::inspect_pdf(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn extract_pdf_text_bytes(bytes: Vec<u8>) -> Result<PdfTextResult, String> {
    ihatepdf_core::extract_pdf_text(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn merge_pdf_files(files: Vec<Vec<u8>>) -> Result<Vec<u8>, String> {
    let slices: Vec<&[u8]> = files.iter().map(|f| f.as_slice()).collect();
    ihatepdf_core::merge_pdfs(&slices).map_err(|e| e.to_string())
}

#[tauri::command]
fn split_pdf_bytes(bytes: Vec<u8>, page_spec: String) -> Result<Vec<u8>, String> {
    ihatepdf_core::split_pdf(&bytes, &page_spec).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            convert_docx_to_pdf,
            convert_pdf_to_docx,
            build_docx_from_pages,
            inspect_pdf_bytes,
            extract_pdf_text_bytes,
            merge_pdf_files,
            split_pdf_bytes,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
