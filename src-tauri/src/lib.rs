use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

const SINGLE_SCRAPER_TIMEOUT: Duration = Duration::from_secs(30);
const DISCOVER_SCRAPER_TIMEOUT: Duration = Duration::from_secs(300);

static VENV_INIT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static CACHED_PYTHON: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

fn venv_init_lock() -> &'static Mutex<()> {
    VENV_INIT_LOCK.get_or_init(|| Mutex::new(()))
}

fn cached_python_slot() -> &'static Mutex<Option<PathBuf>> {
    CACHED_PYTHON.get_or_init(|| Mutex::new(None))
}

fn get_cached_python() -> Option<PathBuf> {
    let mut guard = cached_python_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(ref p) = *guard {
        if p.exists() || p.to_str() == Some("python3") {
            return Some(p.clone());
        }
        *guard = None;
    }
    None
}

fn set_cached_python(path: PathBuf) {
    let mut guard = cached_python_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    *guard = Some(path);
}

fn venv_python_path(venv_dir: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        venv_dir.join("Scripts").join("python.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        venv_dir.join("bin").join("python3")
    }
}

fn python_has_deps(python_exe: &Path) -> bool {
    Command::new(python_exe)
        .args(["-c", "import requests, bs4, curl_cffi"])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

fn system_python_candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        vec![
            PathBuf::from("/opt/homebrew/bin/python3"),
            PathBuf::from("/usr/local/bin/python3"),
            PathBuf::from("/Library/Frameworks/Python.framework/Versions/Current/bin/python3"),
            PathBuf::from("python3"),
        ]
    }
    #[cfg(not(target_os = "macos"))]
    {
        vec![PathBuf::from("python3")]
    }
}

fn ensure_managed_venv(app: &tauri::AppHandle, resource_dir: &Path) -> Option<PathBuf> {
    let _guard = venv_init_lock().lock().unwrap_or_else(|e| e.into_inner());

    let home = get_home_dir(Some(app));
    let managed_venv = home.join(".flicksieve").join("venv");
    let managed_python = venv_python_path(&managed_venv);

    if managed_python.exists() && python_has_deps(&managed_python) {
        return Some(managed_python);
    }

    let req_candidates = [
        resource_dir.join("requirements.txt"),
        resource_dir.join("_up_").join("requirements.txt"),
    ];
    let Some(req_path) = req_candidates.into_iter().find(|p| p.exists()) else {
        log::warn!(
            "Managed venv setup skipped: requirements.txt not found in {:?}",
            resource_dir
        );
        return None;
    };

    let Some(sys_py) = system_python_candidates()
        .into_iter()
        .find(|p| p.exists() || p.to_str() == Some("python3"))
    else {
        log::error!("Managed venv setup failed: no system python3 interpreter found");
        return None;
    };

    log::info!(
        "Bootstrapping managed Python venv at {:?} using {:?}",
        managed_venv,
        sys_py
    );

    let create_out = match Command::new(&sys_py)
        .args(["-m", "venv", "--clear"])
        .arg(&managed_venv)
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            log::error!("Failed to spawn python venv creation: {}", e);
            return None;
        }
    };

    if !create_out.status.success() || !managed_python.exists() {
        log::error!(
            "Failed to create managed venv (status {:?}): {}",
            create_out.status,
            String::from_utf8_lossy(&create_out.stderr)
        );
        return None;
    }

    let install_out = match Command::new(&managed_python)
        .args(["-m", "pip", "install", "-r"])
        .arg(&req_path)
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            log::error!("Failed to spawn pip install in managed venv: {}", e);
            return None;
        }
    };

    if !install_out.status.success() {
        log::error!(
            "pip install failed in managed venv (status {:?}): {}",
            install_out.status,
            String::from_utf8_lossy(&install_out.stderr)
        );
        return None;
    }

    if python_has_deps(&managed_python) {
        Some(managed_python)
    } else {
        log::error!(
            "Managed venv at {:?} is still missing required dependencies after pip install",
            managed_venv
        );
        None
    }
}

fn resolve_script_in_dev(script_name: &str) -> Option<(PathBuf, PathBuf)> {
    // 1. Try current working directory or ancestors (dev mode)
    if let Ok(cwd) = std::env::current_dir() {
        let mut dir = cwd;
        loop {
            let script = dir.join("scripts").join(script_name);
            let venv = venv_python_path(&dir.join(".venv"));
            if script.exists() && venv.exists() {
                if get_cached_python().as_ref() == Some(&venv) || python_has_deps(&venv) {
                    set_cached_python(venv.clone());
                    return Some((venv, script));
                }
            }
            match dir.parent() {
                Some(parent) => dir = parent.to_path_buf(),
                None => break,
            }
        }
    }

    // 2. Dev-only: fall back to repo root derived from CARGO_MANIFEST_DIR so
    // `tauri dev` / `cargo test` started from any directory find the workspace venv.
    #[cfg(debug_assertions)]
    {
        if let Some(repo_root) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
            let dev_workspace_venv = venv_python_path(&repo_root.join(".venv"));
            let dev_workspace_script = repo_root.join("scripts").join(script_name);
            if dev_workspace_venv.exists() && dev_workspace_script.exists() {
                if get_cached_python().as_ref() == Some(&dev_workspace_venv)
                    || python_has_deps(&dev_workspace_venv)
                {
                    set_cached_python(dev_workspace_venv.clone());
                    return Some((dev_workspace_venv, dev_workspace_script));
                }
            }
        }
    }

    None
}

/// Resolves the paths for the Python executable and the scraper script.
/// Supports both development workspace layout (seeking .venv in the workspace)
/// and standalone packaged app (seeking script inside bundle Resources folder
/// and using a healthy managed venv at ~/.flicksieve/venv).
fn resolve_paths(app: &tauri::AppHandle, script_name: &str) -> Result<(PathBuf, PathBuf), String> {
    if let Some(found) = resolve_script_in_dev(script_name) {
        return Ok(found);
    }

    // 3. Packaged distribution: resolve script from bundle Resources and Python from
    // ~/.flicksieve/venv (bootstrapping it automatically if needed), or system python3.
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let bundled_script = [
        resource_dir.join("scripts").join(script_name),
        resource_dir.join("_up_").join("scripts").join(script_name),
    ]
    .into_iter()
    .find(|p| p.exists())
    .unwrap_or_else(|| resource_dir.join("scripts").join(script_name));

    if let Some(cached) = get_cached_python() {
        return Ok((cached, bundled_script));
    }

    if let Some(managed) = ensure_managed_venv(app, &resource_dir) {
        set_cached_python(managed.clone());
        return Ok((managed, bundled_script));
    }

    let candidates = system_python_candidates();
    if let Some(py) = candidates
        .iter()
        .find(|p| (p.exists() || p.to_str() == Some("python3")) && python_has_deps(p))
        .cloned()
    {
        set_cached_python(py.clone());
        return Ok((py, bundled_script));
    }

    log::warn!(
        "No Python interpreter with all required dependencies found; falling back to system python"
    );
    let python_exe = candidates
        .into_iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("python3"));

    Ok((python_exe, bundled_script))
}

/// Runs a configured Command with a timeout, draining stdout and stderr on
/// background threads to prevent pipe deadlocks. Kills and reaps the child
/// process if the deadline expires.
fn run_python_script_with_timeout(
    command: &mut Command,
    timeout: Duration,
) -> Result<Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = command
        .spawn()
        .map_err(|e| format!("Failed to run command: {}", e))?;

    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture stdout pipe".to_string())?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to capture stderr pipe".to_string())?;

    let stdout_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout_pipe.read_to_end(&mut buf);
        buf
    });

    let stderr_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr_pipe.read_to_end(&mut buf);
        buf
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_handle.join();
                    let _ = stderr_handle.join();
                    log::warn!("Scraper script timed out after {}s", timeout.as_secs());
                    return Err(format!(
                        "Scraper script timed out after {}s",
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_handle.join();
                let _ = stderr_handle.join();
                return Err(format!("Failed while waiting for script: {}", e));
            }
        }
    };

    let stdout = stdout_handle.join().unwrap_or_default();
    let stderr = stderr_handle.join().unwrap_or_default();

    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

/// Executes a Python script with the given arguments and timeout, returning its stdout.
fn execute_python_script(
    app: tauri::AppHandle,
    script_name: &str,
    args: Vec<String>,
    timeout: Duration,
) -> Result<String, String> {
    let (python_exe, script_path) = resolve_paths(&app, script_name)?;

    if !script_path.exists() {
        return Err(format!(
            "Python script not found at path: {:?}",
            script_path
        ));
    }

    let mut command = Command::new(&python_exe);
    command.arg(&script_path);
    for arg in &args {
        command.arg(arg);
    }
    command.env("PYTHONUNBUFFERED", "1");
    command.env("PYTHONIOENCODING", "utf-8");

    let reviewers_path = resolve_data_folder(Some(&app)).join("reviewers.json");
    if reviewers_path.exists() {
        command.env("FLICKSIEVE_REVIEWERS", &reviewers_path);
    }

    let output = run_python_script_with_timeout(&mut command, timeout)?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        log::warn!(
            "Scraper {} exited with {}: {}",
            script_name,
            output.status,
            stderr.trim()
        );
        return Err(format!(
            "Scraper script failed with status code {}.\nStderr: {}",
            output.status, stderr
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn get_home_dir(app: Option<&tauri::AppHandle>) -> PathBuf {
    if let Some(app_handle) = app {
        app_handle
            .path()
            .home_dir()
            .unwrap_or_else(|_| PathBuf::from(std::env::var("HOME").unwrap_or_default()))
    } else {
        PathBuf::from(std::env::var("HOME").unwrap_or_default())
    }
}

fn expand_tilde(path_str: &str, home: &Path) -> PathBuf {
    if let Some(rest) = path_str.strip_prefix("~/") {
        home.join(rest)
    } else if path_str == "~" {
        home.to_path_buf()
    } else {
        PathBuf::from(path_str)
    }
}

fn validate_data_filename(filename: &str) -> Result<(), String> {
    if filename.is_empty() || filename.contains('\0') || filename.contains('\\') {
        return Err("Invalid filename".to_string());
    }
    let mut components = Path::new(filename).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err("Invalid filename".to_string()),
    }
}

fn validate_data_folder_path(path: &str) -> Result<(), String> {
    if path.trim().is_empty() || path.contains('\0') {
        return Err("Invalid data folder path".to_string());
    }
    Ok(())
}

/// Atomically writes `bytes` to `path` via a unique temp file in the same
/// directory, `sync_all()`, and `fs::rename()`.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create directory {:?}: {}", parent, e))?;

    let base_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{}.{}.{}.{}.tmp", base_name, pid, nanos, seq));

    let write_res = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp_path, path)?;
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("Failed to write file atomically: {}", e));
    }
    Ok(())
}

#[cfg(any(test, debug_assertions))]
fn test_dir_override() -> Option<PathBuf> {
    std::env::var("FLICKSIEVE_TEST_DIR").ok().map(PathBuf::from)
}

#[cfg(not(any(test, debug_assertions)))]
fn test_dir_override() -> Option<PathBuf> {
    None
}

fn resolve_config_path(app: Option<&tauri::AppHandle>) -> PathBuf {
    if let Some(test_dir) = test_dir_override() {
        return test_dir.join("config.json");
    }
    let home = get_home_dir(app);
    home.join(".flicksieve").join("config.json")
}

fn resolve_data_folder(app: Option<&tauri::AppHandle>) -> PathBuf {
    if let Some(test_dir) = test_dir_override() {
        return test_dir;
    }
    let home = get_home_dir(app);
    let config_path = resolve_config_path(app);
    if config_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&config_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(folder) = val.get("dataFolder").and_then(|v| v.as_str()) {
                    return expand_tilde(folder, &home);
                }
            }
        }
    }
    home.join(".flicksieve")
}

fn set_data_folder_impl(home: &Path, config_path: &Path, path: String) -> Result<(), String> {
    validate_data_folder_path(&path)?;
    let expanded_path = expand_tilde(&path, home);

    std::fs::create_dir_all(&expanded_path)
        .map_err(|e| format!("Failed to create directory: {}", e))?;

    let mut config_map = if config_path.exists() {
        std::fs::read_to_string(config_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|val| val.as_object().cloned())
            .unwrap_or_default()
    } else {
        serde_json::Map::new()
    };

    config_map.insert("dataFolder".to_string(), serde_json::Value::String(path));

    let config_json = serde_json::Value::Object(config_map);
    let content = serde_json::to_string_pretty(&config_json).map_err(|e| e.to_string())?;
    write_atomic(config_path, content.as_bytes())
        .map_err(|e| format!("Failed to write config: {}", e))
}

fn load_data_file_in(folder: &Path, filename: &str) -> Result<String, String> {
    validate_data_filename(filename)?;
    let file_path = folder.join(filename);
    if !file_path.exists() {
        return Err("NOT_FOUND".to_string());
    }
    std::fs::read_to_string(&file_path).map_err(|e| format!("Failed to read file: {}", e))
}

fn save_data_file_in(folder: &Path, filename: &str, content: &str) -> Result<(), String> {
    validate_data_filename(filename)?;
    std::fs::create_dir_all(folder)
        .map_err(|e| format!("Failed to create data directory: {}", e))?;
    let file_path = folder.join(filename);
    write_atomic(&file_path, content.as_bytes())
}

#[tauri::command]
fn get_data_folder(app: tauri::AppHandle) -> String {
    let folder = resolve_data_folder(Some(&app));
    folder.to_string_lossy().to_string()
}

#[tauri::command]
fn set_data_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let home = get_home_dir(Some(&app));
    let config_path = resolve_config_path(Some(&app));
    set_data_folder_impl(&home, &config_path, path)
}

#[tauri::command]
fn load_data_file(app: tauri::AppHandle, filename: String) -> Result<String, String> {
    let folder = resolve_data_folder(Some(&app));
    load_data_file_in(&folder, &filename)
}

#[tauri::command]
fn save_data_file(app: tauri::AppHandle, filename: String, content: String) -> Result<(), String> {
    let folder = resolve_data_folder(Some(&app));
    save_data_file_in(&folder, &filename, &content)
}

#[tauri::command]
async fn run_letterboxd_scraper(
    app: tauri::AppHandle,
    query: String,
    year: String,
    imdb_id: String,
    is_tv: Option<bool>,
) -> Result<String, String> {
    let is_tv_str = if is_tv.unwrap_or(false) { "true" } else { "false" }.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        execute_python_script(
            app,
            "fetch_letterboxd.py",
            vec![query, year, imdb_id, is_tv_str],
            SINGLE_SCRAPER_TIMEOUT,
        )
    })
    .await
    .map_err(|e| format!("Scraper task failed: {}", e))?
}

#[tauri::command]
async fn run_rottentomatoes_scraper(
    app: tauri::AppHandle,
    query: String,
    year: String,
    is_tv: Option<bool>,
) -> Result<String, String> {
    let is_tv_str = if is_tv.unwrap_or(false) { "true" } else { "false" }.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        execute_python_script(
            app,
            "fetch_rottentomatoes.py",
            vec![query, year, is_tv_str],
            SINGLE_SCRAPER_TIMEOUT,
        )
    })
    .await
    .map_err(|e| format!("Scraper task failed: {}", e))?
}

#[tauri::command]
async fn run_91mobiles_scraper(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        execute_python_script(app, "scrape_91mobiles.py", vec![], SINGLE_SCRAPER_TIMEOUT)
    })
    .await
    .map_err(|e| format!("Scraper task failed: {}", e))?
}

#[tauri::command]
async fn run_discover_at_home(
    app: tauri::AppHandle,
    days: String,
    min_audience: String,
    sort: String,
    media_type: Option<String>,
) -> Result<String, String> {
    let media_str = media_type.unwrap_or_else(|| "movie".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        execute_python_script(
            app,
            "discover_at_home.py",
            vec![days, min_audience, sort, media_str],
            DISCOVER_SCRAPER_TIMEOUT,
        )
    })
    .await
    .map_err(|e| format!("Scraper task failed: {}", e))?
}

#[tauri::command]
async fn run_discover_indian(
    app: tauri::AppHandle,
    window_days: String,
    languages: String,
    min_rating: String,
    min_critics: String,
    include_youtube: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        execute_python_script(
            app,
            "discover_indian.py",
            vec![window_days, languages, min_rating, min_critics, include_youtube],
            DISCOVER_SCRAPER_TIMEOUT,
        )
    })
    .await
    .map_err(|e| format!("Scraper task failed: {}", e))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            run_letterboxd_scraper,
            run_rottentomatoes_scraper,
            run_91mobiles_scraper,
            run_discover_at_home,
            run_discover_indian,
            get_data_folder,
            set_data_folder,
            load_data_file,
            save_data_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    static ENV_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "flicksieve_unit_{}_{}_{}",
            label,
            std::process::id(),
            nanos
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    struct TempDirGuard(PathBuf);
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    #[ignore = "hits live network"]
    fn test_scraper_run() {
        let (python_exe, script_path) =
            resolve_script_in_dev("scrape_91mobiles.py").expect("Could not find .venv or script");
        let output = Command::new(python_exe)
            .arg(script_path)
            .output()
            .expect("Failed to execute command");
        assert!(output.status.success());
    }

    #[test]
    #[ignore = "hits live network"]
    fn test_letterboxd_run() {
        let (python_exe, script_path) =
            resolve_script_in_dev("fetch_letterboxd.py").expect("Could not find .venv or script");
        let output = Command::new(python_exe)
            .arg(script_path)
            .args(["Inception", "2010", "tt1375666"])
            .output()
            .expect("Failed to execute command");
        assert!(output.status.success());
    }

    #[test]
    #[ignore = "hits live network"]
    fn test_rottentomatoes_run() {
        let (python_exe, script_path) = resolve_script_in_dev("fetch_rottentomatoes.py")
            .expect("Could not find .venv or script");
        let output = Command::new(python_exe)
            .arg(script_path)
            .args(["Inception", "2010", "false"])
            .output()
            .expect("Failed to execute command");
        assert!(output.status.success());
    }

    #[test]
    fn test_validate_data_filename() {
        assert!(validate_data_filename("shows.json").is_ok());
        assert!(validate_data_filename("foo..bar.json").is_ok());
        assert!(validate_data_filename("my-library.v2.json").is_ok());

        for bad in [
            "",
            ".",
            "..",
            "a/b.json",
            "a\\b.json",
            "/etc/passwd",
            "sub/../shows.json",
            "bad\0name.json",
        ] {
            assert!(
                validate_data_filename(bad).is_err(),
                "expected {:?} to be rejected",
                bad
            );
        }
    }

    #[test]
    fn test_write_atomic_and_no_leftover_tmp() {
        let guard = TempDirGuard(make_temp_dir("atomic"));
        let target = guard.0.join("shows.json");

        write_atomic(&target, b"{\"v\":1}").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "{\"v\":1}");

        write_atomic(&target, b"{\"v\":2}").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "{\"v\":2}");

        let entries: Vec<_> = std::fs::read_dir(&guard.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["shows.json"]);
    }

    #[test]
    fn test_set_data_folder_preserves_existing_keys_and_validates() {
        let guard = TempDirGuard(make_temp_dir("config"));
        let home = guard.0.join("home");
        let config_path = home.join(".flicksieve").join("config.json");
        let target_folder = guard.0.join("library");

        write_atomic(
            &config_path,
            br#"{"dataFolder":"/old","theme":"dark","customFlag":true}"#,
        )
        .unwrap();

        assert!(set_data_folder_impl(&home, &config_path, "".to_string()).is_err());
        assert!(set_data_folder_impl(&home, &config_path, "   \t ".to_string()).is_err());
        assert!(set_data_folder_impl(&home, &config_path, "bad\0path".to_string()).is_err());

        set_data_folder_impl(
            &home,
            &config_path,
            target_folder.to_string_lossy().to_string(),
        )
        .unwrap();

        assert!(target_folder.exists());
        let saved: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&config_path).unwrap()).unwrap();
        assert_eq!(saved["theme"], "dark");
        assert_eq!(saved["customFlag"], true);
        assert_eq!(
            saved["dataFolder"],
            target_folder.to_string_lossy().to_string()
        );
    }

    #[test]
    fn test_load_and_save_data_file_in() {
        let guard = TempDirGuard(make_temp_dir("data_ops"));
        assert_eq!(
            load_data_file_in(&guard.0, "shows.json").unwrap_err(),
            "NOT_FOUND"
        );
        save_data_file_in(&guard.0, "foo..bar.json", "[1,2,3]").unwrap();
        assert_eq!(
            load_data_file_in(&guard.0, "foo..bar.json").unwrap(),
            "[1,2,3]"
        );
        assert!(save_data_file_in(&guard.0, "../evil.json", "{}").is_err());
        assert!(load_data_file_in(&guard.0, "../evil.json").is_err());
    }

    #[test]
    fn test_config_and_data_folder_env_override() {
        let _lock = ENV_LOCK.get_or_init(|| Mutex::new(())).lock().unwrap();
        let guard = TempDirGuard(make_temp_dir("env"));

        struct EnvReset;
        impl Drop for EnvReset {
            fn drop(&mut self) {
                std::env::remove_var("FLICKSIEVE_TEST_DIR");
            }
        }
        std::env::set_var("FLICKSIEVE_TEST_DIR", guard.0.to_str().unwrap());
        let _env_reset = EnvReset;

        let home = PathBuf::from(std::env::var("HOME").unwrap_or_default());
        assert_eq!(expand_tilde("~", &home), home);
        assert_eq!(expand_tilde("~/movies", &home), home.join("movies"));
        assert_eq!(expand_tilde("/abc/def", &home), PathBuf::from("/abc/def"));

        assert_eq!(resolve_data_folder(None), guard.0);
        assert_eq!(resolve_config_path(None), guard.0.join("config.json"));
    }

    #[test]
    fn test_run_python_script_with_timeout_handles_large_output_and_kills_slow_child() {
        let (python_exe, _) =
            resolve_script_in_dev("fetch_letterboxd.py").expect("Could not find .venv");

        // Large output (>128KB) must not deadlock pipes
        let mut ok_cmd = Command::new(&python_exe);
        ok_cmd.args(["-c", "import sys; sys.stdout.write('x'*200000); sys.stderr.write('e'*50000)"]);
        let out = run_python_script_with_timeout(&mut ok_cmd, Duration::from_secs(10)).unwrap();
        assert!(out.status.success());
        assert_eq!(out.stdout.len(), 200_000);
        assert_eq!(out.stderr.len(), 50_000);

        // Slow command must time out and be killed promptly
        let mut slow_cmd = Command::new(&python_exe);
        slow_cmd.args(["-c", "import time; time.sleep(30)"]);
        let start = Instant::now();
        let err = run_python_script_with_timeout(&mut slow_cmd, Duration::from_millis(250))
            .unwrap_err();
        let elapsed = start.elapsed();
        assert!(err.contains("timed out"), "unexpected error: {}", err);
        assert!(
            elapsed < Duration::from_secs(5),
            "timeout kill took too long: {:?}",
            elapsed
        );
    }
}
