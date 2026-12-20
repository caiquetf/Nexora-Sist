// Sem console: sem isto o Windows abre uma janela preta de terminal atras da
// janela do sistema, que e exatamente a cara de "programa amador" que o
// instalador existe para evitar.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("a janela do NEXORA nao abriu");
}
