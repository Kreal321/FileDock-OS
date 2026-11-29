use serde_json::{Value, json};

fn sort_folders(folders: &mut [Value]) {
    folders.sort_by(|a, b| {
        a["recoveryOrder"]
            .as_u64()
            .cmp(&b["recoveryOrder"].as_u64())
            .then_with(|| a["name"].as_str().cmp(&b["name"].as_str()))
    });
}

/// Update only the assigned pool. Replaying this after a journal crash retains loss evidence
/// and never mistakes an empty replacement filesystem for surviving data.
pub fn map_pool_report(report: &mut Value, pool: &str, survived: bool, specs: &[Value]) {
    for item in report["items"].as_array_mut().into_iter().flatten() {
        if item["kind"] == "Pool" && item["id"] == pool {
            item["status"] = json!(if survived { "Reattached" } else { "Recreated" });
        }
    }
    for folder in report["folders"].as_array_mut().into_iter().flatten() {
        let Some(spec) = specs
            .iter()
            .find(|s| s["id"] == folder["folderId"] && s["reference"]["poolId"] == pool)
        else {
            continue;
        };
        let mut replacement = spec.clone();
        // An assigned replacement is no longer PoolUnmapped, but has no surviving file data.
        replacement["reference"]["poolId"] = json!("");
        let cfg = json!({"core":{"folders":[replacement]}});
        let outcome = build_report(&cfg, &[], "", "")["folders"][0].clone();
        for key in ["outcome", "detail", "recoveryOrder"] {
            folder[key] = outcome[key].clone();
        }
        if survived {
            folder["outcome"] = json!("DataPresent");
            folder["recoveryOrder"] = json!(0);
            folder["detail"] =
                json!("Existing filesystem reattached without formatting; data remains in place.");
        }
    }
    if let Some(folders) = report["folders"].as_array_mut() {
        sort_folders(folders);
    }
}
pub fn build_report(config: &Value, present: &[String], operation: &str, taken_at: &str) -> Value {
    let mut folders = Vec::new();
    for f in config["core"]["folders"].as_array().into_iter().flatten() {
        let pool = f["reference"]["poolId"].as_str().unwrap_or("");
        let exists = present.iter().any(|p| p == pool);
        let mode = f["storageMode"].as_str().unwrap_or("Unknown");
        let importance = f["dataImportance"].as_str().unwrap_or("");
        let order = if exists {
            0
        } else {
            match (mode, importance) {
                ("HybridBackup", "Critical") => 1,
                ("HybridBackup", "Important") => 2,
                ("CloudMount" | "TieredStorage", _) => 3,
                ("HybridBackup", "Rebuildable")
                    if f["advanced"]["backupEnabled"].as_bool() == Some(true) =>
                {
                    4
                }
                ("HybridBackup", _) => 5,
                _ => 6,
            }
        };
        let (outcome, detail) = if exists {
            ("DataPresent", "Pool survived; data remains in place.")
        } else if !pool.is_empty() {
            (
                "PoolUnmapped",
                "Pool needs a disk assignment before data recovery can proceed.",
            )
        } else {
            match order {
                1 | 2 | 4 => (
                    "AwaitingDataRestore",
                    "Hybrid Backup must restore data to the latest durable recovery point.",
                ),
                3 => (
                    "Reconnected",
                    "Cloud storage reconnects when its capability provider is available.",
                ),
                5 => (
                    "ToRebuild",
                    "Recreated empty; rebuildable/temporary data has no required backup.",
                ),
                _ => (
                    "Lost",
                    "Local-only data had no off-appliance copy and was lost.",
                ),
            }
        };
        folders.push(json!({"folderId":f["id"],"name":f["name"],"storageMode":mode,"dataImportance":importance,"recoveryOrder":order,"outcome":outcome,"detail":detail}));
    }
    sort_folders(&mut folders);
    let mut items = Vec::new();
    for (field, kind) in [
        ("pools", "Pool"),
        ("subsystems", "Extension"),
        ("apps", "ContainerApp"),
        ("connections", "Connection"),
        ("ownedLocations", "OwnedLocation"),
    ] {
        for item in config["core"][field].as_array().into_iter().flatten() {
            let status = match kind {
                "Pool"
                    if item["kind"] == "System"
                        && !present.iter().any(|id| item["id"].as_str() == Some(id)) =>
                {
                    "Unavailable"
                }
                "Pool" if !present.iter().any(|id| item["id"].as_str() == Some(id)) => {
                    "PoolUnmapped"
                }
                "Extension" => "PackageNeeded",
                "ContainerApp" => "AwaitingProvisioning",
                "OwnedLocation" => "RecoveryReader",
                _ => "Restored",
            };
            let id = if kind == "OwnedLocation" {
                json!(format!(
                    "{}:{}/{}",
                    item["connectionId"].as_str().unwrap_or(""),
                    item["bucket"].as_str().unwrap_or(""),
                    item["prefix"].as_str().unwrap_or("")
                ))
            } else {
                item["id"].clone()
            };
            let name = if kind == "OwnedLocation" {
                json!(format!(
                    "{}/{}",
                    item["bucket"].as_str().unwrap_or(""),
                    item["prefix"].as_str().unwrap_or("")
                ))
            } else {
                item["name"].clone()
            };
            items.push(json!({"kind":kind,"id":id,"name":name,"status":status,"detail":if kind=="Extension"{"Package must be installed by its capability provider before it can run."}else{""}}));
        }
    }
    json!({"restoreOperationId":operation,"folders":folders,"items":items,"snapshotTakenAt":taken_at})
}
