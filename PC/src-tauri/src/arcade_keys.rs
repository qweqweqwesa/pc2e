pub(crate) fn key_valid(key: &str) -> Result<(), String> {
    if key == "profile" || key=="nds-roms" || key=="breakout" || key=="pokemon-cards-v1"
        || key == "roms"
        || (key.starts_with("gba-")
            && key.len() <= 100
            && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-'))
    {
        Ok(())
    } else {
        Err("잘못된 게임 저장 키".into())
    }
}

#[cfg(test)]
mod tests {
    use super::key_valid;
    #[test]
    fn existing_and_new_game_keys_are_explicitly_allowed() {
        for key in ["profile","nds-roms","roms","breakout","pokemon-cards-v1","gba-abc123"] {
            assert!(key_valid(key).is_ok(),"{key}");
        }
    }
    #[test]
    fn arbitrary_keys_and_paths_still_fail_closed() {
        for key in ["pokemon-cards-v2","arbitrary","../profile","gba-../profile","gba-한글","/roms"] {
            assert!(key_valid(key).is_err(),"{key}");
        }
        assert!(key_valid(&("gba-".to_owned()+&"a".repeat(97))).is_err());
    }
}
