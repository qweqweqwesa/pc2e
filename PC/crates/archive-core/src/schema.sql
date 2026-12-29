BEGIN IMMEDIATE;
CREATE TABLE state(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
INSERT INTO state VALUES(1,0);
CREATE TABLE records(
 scope TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)), revision INTEGER NOT NULL CHECK(revision>0),
 cloud_version TEXT NOT NULL DEFAULT '', local_version TEXT NOT NULL,
 dirty INTEGER NOT NULL DEFAULT 0, tombstone INTEGER NOT NULL DEFAULT 0,
 conflict TEXT,
 PRIMARY KEY(scope,kind,id),
 CHECK((scope='shared' AND kind IN ('track','playlist','music_favorite','play_history'))
 OR ((scope='guest' OR scope LIKE 'account:%') AND kind IN ('note','event','journal','bookmark','note_folder','note_settings')))
);
PRAGMA user_version=2;
COMMIT;
