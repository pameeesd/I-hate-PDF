use ihatepdf_core::PageText;
use js_sys::{Array, Uint8Array};
use wasm_bindgen::prelude::*;

fn to_js_err(err: ihatepdf_core::CoreError) -> JsValue {
    JsValue::from_str(&err.to_string())
}

#[wasm_bindgen]
pub fn docx_to_pdf(docx_bytes: &[u8]) -> Result<Vec<u8>, JsValue> {
    ihatepdf_core::docx_to_pdf(docx_bytes).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn pdf_to_docx(pdf_bytes: &[u8], title: Option<String>) -> Result<Vec<u8>, JsValue> {
    ihatepdf_core::pdf_to_docx(pdf_bytes, title.as_deref()).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn build_docx_from_pages_json(pages_json: &str, title: &str) -> Result<Vec<u8>, JsValue> {
    let pages: Vec<PageText> = serde_json::from_str(pages_json)
        .map_err(|e| JsValue::from_str(&format!("JSON de páginas inválido: {e}")))?;
    ihatepdf_core::build_docx_from_pages(&pages, title).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn inspect_pdf(pdf_bytes: &[u8]) -> Result<String, JsValue> {
    let meta = ihatepdf_core::inspect_pdf(pdf_bytes).map_err(to_js_err)?;
    serde_json::to_string(&meta)
        .map_err(|e| JsValue::from_str(&format!("Error serializando metadatos: {e}")))
}

#[wasm_bindgen]
pub fn extract_pdf_text(pdf_bytes: &[u8]) -> Result<String, JsValue> {
    let text = ihatepdf_core::extract_pdf_text(pdf_bytes).map_err(to_js_err)?;
    serde_json::to_string(&text)
        .map_err(|e| JsValue::from_str(&format!("Error serializando texto: {e}")))
}

#[wasm_bindgen]
pub fn merge_pdfs(files: Array) -> Result<Vec<u8>, JsValue> {
    let mut buffers: Vec<Vec<u8>> = Vec::with_capacity(files.length() as usize);
    for item in files.iter() {
        let arr = Uint8Array::new(&item);
        buffers.push(arr.to_vec());
    }
    let slices: Vec<&[u8]> = buffers.iter().map(|b| b.as_slice()).collect();
    ihatepdf_core::merge_pdfs(&slices).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn split_pdf(pdf_bytes: &[u8], page_spec: &str) -> Result<Vec<u8>, JsValue> {
    ihatepdf_core::split_pdf(pdf_bytes, page_spec).map_err(to_js_err)
}
