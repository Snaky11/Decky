fn main() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    for key in [
        "DECKY_UPDATE_ENDPOINT",
        "DECKY_UPDATE_BETA_ENDPOINT",
        "DECKY_UPDATE_PUBLIC_KEY",
        "DECKY_DISCORD_APP_ID",
        "DECKY_DISCORD_LOGO_ASSET",
        "DECKY_DISCORD_GAME_ASSET",
        "DECKY_AUTH_PROVIDERS",
        "DECKY_WORKSHOP_URL",
        "DECKY_WORKSHOP_PUBLISHABLE_KEY",
    ] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    if let Ok(key) = std::env::var("DECKY_WORKSHOP_PUBLISHABLE_KEY") {
        assert!(
            key.trim().is_empty() || key.trim().starts_with("sb_publishable_"),
            "Use a Supabase publishable key for desktop builds."
        );
    }
    if let Ok(key) = std::env::var("DECKY_UPDATE_PUBLIC_KEY") {
        let value = key.trim();
        if !value.is_empty() {
            let bytes = STANDARD
                .decode(value)
                .expect("Use the contents of the Tauri .pub file.");
            let text =
                std::str::from_utf8(&bytes).expect("Use the contents of the Tauri .pub file.");
            assert!(
                text.lines().next().is_some_and(
                    |first| first.starts_with("untrusted comment: minisign public key")
                ) && text
                    .lines()
                    .nth(1)
                    .and_then(|line| STANDARD.decode(line.trim()).ok())
                    .is_some_and(|bytes| bytes.len() == 42),
                "Use the Tauri public key. Keep the private signing key in your secret store."
            );
        }
    }
    tauri_build::build();
}
