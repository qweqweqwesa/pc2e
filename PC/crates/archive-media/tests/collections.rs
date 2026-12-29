use archive_media::catalog::{relative, Catalog};
use std::fs;
#[test]
fn multiple_disks_and_libraries_remain_independent() {
    let t = tempfile::tempdir().unwrap();
    let a = t.path().join("disk-a");
    let b = t.path().join("disk-b");
    fs::create_dir(&a).unwrap();
    fs::create_dir(&b).unwrap();
    fs::write(a.join("song.mp3"), b"a").unwrap();
    fs::write(b.join("song.mp3"), b"b").unwrap();
    let mut c = Catalog::default();
    let other = c.create("OST").unwrap();
    let fa = c.attach("main", a.clone()).unwrap();
    let fb = c.attach(&other, b.clone()).unwrap();
    c.attach("main", b.clone()).unwrap();
    assert_eq!(c.folders.len(), 3);
    assert_eq!(c.attach("main", a.clone()).unwrap(), fa);
    fs::rename(&a, t.path().join("unplugged")).unwrap();
    assert!(c
        .folders
        .iter()
        .find(|f| f.id == fa)
        .unwrap()
        .root()
        .is_err());
    assert_eq!(
        fs::read(
            c.folders
                .iter()
                .find(|f| f.id == fb)
                .unwrap()
                .resolve("song.mp3")
                .unwrap()
        )
        .unwrap(),
        b"b"
    );
    assert_eq!(c.collections.len(), 2);
}
#[test]
fn reconnect_keeps_folder_and_collection_ids() {
    let t = tempfile::tempdir().unwrap();
    let old = t.path().join("old");
    let new = t.path().join("new");
    fs::create_dir(&old).unwrap();
    fs::write(old.join("song.mp3"), b"original").unwrap();
    let mut c = Catalog::default();
    let id = c.attach("main", old.clone()).unwrap();
    fs::rename(old, &new).unwrap();
    c.reconnect(&id, new).unwrap();
    let f = &c.folders[0];
    assert_eq!(f.id, id);
    assert_eq!(f.library_id, "main");
    assert_eq!(
        fs::read(f.resolve("song.mp3").unwrap()).unwrap(),
        b"original"
    );
    let p = t.path().join("catalog.json");
    c.save(&p).unwrap();
    assert_eq!(Catalog::read(&p).unwrap().folders[0].id, id);
}
#[test]
fn invalid_relative_paths_and_external_links_are_rejected() {
    for p in ["../secret", "/secret", "x/../../a", "C:/test", "a\\b", ""] {
        assert!(relative(p).is_err(), "{p}");
    }
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    fs::create_dir(&root).unwrap();
    fs::write(t.path().join("secret"), b"secret").unwrap();
    let mut c = Catalog::default();
    c.attach("main", root.clone()).unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(t.path().join("secret"), root.join("link.mp3")).unwrap();
        assert!(c.folders[0].resolve("link.mp3").is_err());
    }
}
