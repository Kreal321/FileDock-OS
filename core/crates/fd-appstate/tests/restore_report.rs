use fd_appstate::restore::report::{build_report, map_pool_report};
use serde_json::json;
#[test]
fn every_folder_loss_is_visible_and_report_has_recovery_order() {
    let cfg = json!({"core":{"folders":[
 {"id":"local","name":"Local","storageMode":"LocalOnly","reference":{"poolId":"missing"}},
 {"id":"present","name":"Present","storageMode":"LocalOnly","reference":{"poolId":"found"}},
 {"id":"critical","name":"Critical","storageMode":"HybridBackup","dataImportance":"Critical","reference":{"poolId":"missing"}},
 {"id":"temporary","name":"Temp","storageMode":"HybridBackup","dataImportance":"Temporary","reference":{"poolId":"missing"}}
 ],"pools":[],"apps":[],"connections":[],"subsystems":[]}});
    let r = build_report(&cfg, &["found".into()], "op", "2026-10-13T00:00:00Z");
    assert_eq!(r["folders"].as_array().unwrap().len(), 4);
    assert_eq!(r["folders"][0]["outcome"], "DataPresent");
    assert!(r.to_string().contains("PoolUnmapped"));
    assert!(r.to_string().contains("snapshotTakenAt"));
}

#[test]
fn replacement_pool_classifies_every_mode_and_reorders_folders() {
    let folders = vec![
        json!({"id":"local","name":"Local","storageMode":"LocalOnly","reference":{"poolId":"p"}}),
        json!({"id":"critical","name":"Critical","storageMode":"HybridBackup","dataImportance":"Critical","reference":{"poolId":"p"}}),
        json!({"id":"important","name":"Important","storageMode":"HybridBackup","dataImportance":"Important","reference":{"poolId":"p"}}),
        json!({"id":"rebuild","name":"Rebuild","storageMode":"HybridBackup","dataImportance":"Rebuildable","advanced":{"backupEnabled":false},"reference":{"poolId":"p"}}),
        json!({"id":"backup","name":"Backup","storageMode":"HybridBackup","dataImportance":"Rebuildable","advanced":{"backupEnabled":true},"reference":{"poolId":"p"}}),
        json!({"id":"cloud","name":"Cloud","storageMode":"CloudMount","reference":{"poolId":"p"}}),
        json!({"id":"unmapped","name":"Unmapped","storageMode":"LocalOnly","reference":{"poolId":"q"}}),
    ];
    let cfg = json!({"core":{"folders":folders,"pools":[{"id":"p","name":"Pool"}]}});
    let mut report = build_report(&cfg, &[], "op", "2026-11-29T00:00:00Z");
    map_pool_report(&mut report, "p", false, &folders);
    let entries = report["folders"].as_array().unwrap();
    let outcome = |id: &str| {
        entries.iter().find(|f| f["folderId"] == id).unwrap()["outcome"]
            .as_str()
            .unwrap()
    };
    assert_eq!(outcome("local"), "Lost");
    assert_eq!(outcome("critical"), "AwaitingDataRestore");
    assert_eq!(outcome("important"), "AwaitingDataRestore");
    assert_eq!(outcome("rebuild"), "ToRebuild");
    assert_eq!(outcome("backup"), "AwaitingDataRestore");
    assert_eq!(outcome("cloud"), "Reconnected");
    assert_eq!(outcome("unmapped"), "PoolUnmapped");
    assert!(
        entries
            .windows(2)
            .all(|w| w[0]["recoveryOrder"].as_u64() <= w[1]["recoveryOrder"].as_u64())
    );
    assert_eq!(report["items"][0]["status"], "Recreated");
    let before = report.clone();
    map_pool_report(&mut report, "p", false, &folders);
    assert_eq!(report, before, "report replay must be idempotent");
}

#[test]
fn adopted_pool_preserves_data_and_unrelated_loss_evidence() {
    let folders = vec![
        json!({"id":"a","name":"A","storageMode":"LocalOnly","reference":{"poolId":"p"}}),
        json!({"id":"b","name":"B","storageMode":"LocalOnly","reference":{"poolId":"q"}}),
    ];
    let cfg = json!({"core":{"folders":folders,"pools":[{"id":"p"},{"id":"q"}]}});
    let mut report = build_report(&cfg, &[], "op", "2026-11-29T00:00:00Z");
    map_pool_report(&mut report, "p", true, &folders);
    assert_eq!(report["folders"][0]["outcome"], "DataPresent");
    assert_eq!(report["folders"][0]["recoveryOrder"], 0);
    assert_eq!(report["folders"][1]["outcome"], "PoolUnmapped");
    assert_eq!(report["items"][0]["status"], "Reattached");
    assert_eq!(report["items"][1]["status"], "PoolUnmapped");
}

#[test]
fn system_pool_and_owned_location_identities_are_truthful() {
    let cfg = json!({"core":{
        "pools":[{"id":"system","kind":"System"},{"id":"missing","kind":"Lvm"}],
        "ownedLocations":[{"connectionId":"c","bucket":"b","prefix":"first"},{"connectionId":"c","bucket":"b","prefix":"second"}]
    }});
    let report = build_report(&cfg, &[], "op", "2026-11-29T00:00:00Z");
    assert_eq!(report["items"][0]["status"], "Unavailable");
    assert_eq!(report["items"][1]["status"], "PoolUnmapped");
    assert_eq!(report["items"][2]["id"], "c:b/first");
    assert_eq!(report["items"][3]["id"], "c:b/second");
}
