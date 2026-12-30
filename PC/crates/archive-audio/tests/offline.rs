#[test]
fn pc_copy_survives_source_disconnect_without_replacing_original() {
    let t = tempfile::tempdir().unwrap();
    let disk = t.path().join("disk");
    let pc = t.path().join("pc");
    std::fs::create_dir(&disk).unwrap();
    let original = disk.join("song.flac");
    std::fs::write(&original, b"original audio bytes").unwrap();
    let before = archive_audio::fingerprint(&original).unwrap();
    let (local, hash, size) = archive_audio::store_copy(&original, &pc, "flac").unwrap();
    assert_eq!(hash, before);
    assert_eq!(size, 20);
    assert_eq!(archive_audio::fingerprint(&original).unwrap(), before);
    std::fs::rename(&disk, t.path().join("unplugged")).unwrap();
    assert!(!original.exists());
    assert_eq!(archive_audio::fingerprint(&local).unwrap(), before);
    assert!(archive_audio::store_copy(&original, &pc, "flac").is_err());
    assert_eq!(std::fs::read_dir(pc).unwrap().count(), 1);
}
