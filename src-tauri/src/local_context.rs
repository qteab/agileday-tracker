//! What the user worked on locally, for Claude's suggestions: recent Claude
//! Code sessions (title, repo, branch, last prompt) and the user's own git
//! commits in those repos. Read by the app, so Claude gets a short summary
//! instead of file access to multi-megabyte transcripts.

use serde::Serialize;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::UNIX_EPOCH;

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub branch: Option<String>,
    pub last_prompt: Option<String>,
    pub last_active_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub at_ms: u64,
    pub subject: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoCommits {
    pub repo: String,
    pub commits: Vec<Commit>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalWork {
    /// The user's home folder, so paths can be shown as `~/…`
    pub home: String,
    pub sessions: Vec<SessionSummary>,
    pub commits: Vec<RepoCommits>,
}

/// Title, last prompt, cwd and branch from the end of a session transcript.
pub fn summarize_tail(text: &str) -> SessionSummary {
    let mut summary = SessionSummary::default();
    for line in text.lines() {
        let small = line.len() <= SMALL_LINE;
        if small && line.contains(r#""type":"custom-title""#) {
            if let Some(title) = json_string_field(line, "customTitle") {
                summary.title = Some(title);
            }
        } else if small && line.contains(r#""type":"last-prompt""#) {
            if let Some(prompt) = json_string_field(line, "lastPrompt") {
                summary.last_prompt = Some(prompt);
            }
        } else {
            if let Some(cwd) = raw_string_value(line, "cwd") {
                summary.cwd = Some(cwd);
            }
            if let Some(branch) = raw_string_value(line, "gitBranch") {
                if branch != "HEAD" {
                    summary.branch = Some(branch);
                }
            }
        }
    }
    summary
}

/// Metadata lines are short; message lines can be megabytes and aren't parsed.
const SMALL_LINE: usize = 64 * 1024;
/// How much of the end of a transcript to read, then a larger retry when a huge
/// last message hides the metadata.
const TAIL_BYTES: [u64; 2] = [4 << 20, 24 << 20];

fn json_string_field(line: &str, key: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(line).ok()?;
    let text = value.get(key)?.as_str()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

/// The first top-level `"key":"value"` on a line, without parsing the whole line.
/// Keys inside nested strings are escaped (`\"cwd\"`), so they don't match.
fn raw_string_value(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = line.find(&needle)? + needle.len();
    let rest = &line[start..];
    let mut escaped = false;
    let end = rest.char_indices().find_map(|(i, c)| {
        if escaped {
            escaped = false;
            None
        } else if c == '\\' {
            escaped = true;
            None
        } else if c == '"' {
            Some(i)
        } else {
            None
        }
    })?;
    let value: String = serde_json::from_str(&format!("\"{}\"", &rest[..end])).ok()?;
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn read_tail(path: &Path, bytes: u64) -> Option<(String, bool)> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(bytes);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf).into_owned();
    // A tail read starts mid-line: drop that partial line
    let text = if start > 0 {
        text.split_once('\n').map(|(_, rest)| rest.to_string()).unwrap_or_default()
    } else {
        text
    };
    Some((text, start > 0))
}

fn summarize_file(path: &Path) -> SessionSummary {
    let mut summary = SessionSummary::default();
    for bytes in TAIL_BYTES {
        let Some((text, truncated)) = read_tail(path, bytes) else {
            break;
        };
        summary = summarize_tail(&text);
        if !truncated || summary.title.is_some() || summary.last_prompt.is_some() {
            break;
        }
    }
    summary
}

fn modified_ms(meta: &fs::Metadata) -> Option<u64> {
    let modified = meta.modified().ok()?;
    Some(modified.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// Sessions in `projects_dir` (`~/.claude/projects`) last active between
/// `since_ms` and `until_ms`, newest first. Sessions whose cwd is under
/// `exclude` (the app's own runs) are skipped.
pub fn recent_sessions(
    projects_dir: &Path,
    since_ms: u64,
    until_ms: u64,
    exclude: Option<&Path>,
    max: usize,
) -> Vec<SessionSummary> {
    let mut files: Vec<(u64, PathBuf)> = Vec::new();
    let Ok(projects) = fs::read_dir(projects_dir) else {
        return Vec::new();
    };
    for project in projects.flatten() {
        let Ok(entries) = fs::read_dir(project.path()) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            match modified_ms(&meta) {
                Some(ms) if meta.is_file() && ms >= since_ms && ms <= until_ms => files.push((ms, path)),
                _ => {}
            }
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));

    let mut sessions = Vec::new();
    for (ms, path) in files {
        if sessions.len() >= max {
            break;
        }
        let mut summary = summarize_file(&path);
        let excluded = match (&summary.cwd, exclude) {
            (Some(cwd), Some(prefix)) => Path::new(cwd).starts_with(prefix),
            _ => false,
        };
        let empty = summary.title.is_none() && summary.last_prompt.is_none() && summary.cwd.is_none();
        if excluded || empty {
            continue;
        }
        summary.last_active_ms = ms;
        sessions.push(summary);
    }
    sessions
}

fn git_output(cwd: &str, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// "…/agileday-tracker/.git" → "agileday-tracker", so worktrees share a name.
fn repo_name(common_dir: &str) -> String {
    let path = Path::new(common_dir);
    let dir = if path.file_name().and_then(|n| n.to_str()) == Some(".git") {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    dir.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repo")
        .trim_end_matches(".git")
        .to_string()
}

const MAX_COMMITS_PER_REPO: usize = 30;

/// The user's own commits in the repos of `cwds`, one entry per repository.
pub fn commits_in(cwds: &[String], since_ms: u64, until_ms: u64) -> Vec<RepoCommits> {
    let mut seen = HashSet::new();
    let mut repos = Vec::new();
    for cwd in cwds {
        if !Path::new(cwd).is_dir() {
            continue;
        }
        let Some(common) =
            git_output(cwd, &["rev-parse", "--path-format=absolute", "--git-common-dir"])
        else {
            continue;
        };
        if !seen.insert(common.clone()) {
            continue;
        }
        let Some(email) = git_output(cwd, &["config", "user.email"]) else {
            continue;
        };
        let author = format!("--author=<{email}>");
        let since = format!("--since=@{}", since_ms / 1000);
        let until = format!("--until=@{}", until_ms / 1000);
        let limit = format!("-n{MAX_COMMITS_PER_REPO}");
        let Some(log) = git_output(
            cwd,
            &["log", "--branches", "--remotes", "--no-merges", &author, &since, &until, &limit, "--format=%at%x09%s"],
        ) else {
            continue;
        };
        let commits: Vec<Commit> = log
            .lines()
            .filter_map(|line| {
                let (at, subject) = line.split_once('\t')?;
                let at_ms = at.trim().parse::<u64>().ok()? * 1000;
                let subject = subject.trim();
                (!subject.is_empty()).then(|| Commit { at_ms, subject: subject.to_string() })
            })
            .collect();
        if !commits.is_empty() {
            repos.push(RepoCommits { repo: repo_name(&common), commits });
        }
    }
    repos
}

const MAX_SESSIONS: usize = 25;

/// Sessions active in the window and the user's commits in their repos.
pub fn collect(since_ms: u64, until_ms: u64, exclude: Option<&Path>) -> LocalWork {
    let Some(home) = std::env::var_os("HOME") else {
        return LocalWork::default();
    };
    let projects = Path::new(&home).join(".claude").join("projects");
    let sessions = recent_sessions(&projects, since_ms, until_ms, exclude, MAX_SESSIONS);
    let mut cwds: Vec<String> = Vec::new();
    for cwd in sessions.iter().filter_map(|s| s.cwd.clone()) {
        if !cwds.contains(&cwd) {
            cwds.push(cwd);
        }
    }
    let commits = commits_in(&cwds, since_ms, until_ms);
    LocalWork { home: home.to_string_lossy().into_owned(), sessions, commits }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, SystemTime};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("tt-{name}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn now_ms() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
    }

    fn message(cwd: &str, branch: &str) -> String {
        format!(
            r#"{{"type":"user","cwd":"{cwd}","gitBranch":"{branch}","message":{{"content":"{}"}}}}"#,
            "x".repeat(500)
        )
    }

    #[test]
    fn tail_keeps_the_latest_title_prompt_cwd_and_branch() {
        let text = [
            "partial line from the middle of the file",
            r#"{"type":"custom-title","customTitle":"Old title","sessionId":"s"}"#,
            &message("/work/old", "main"),
            r#"{"type":"last-prompt","lastPrompt":"first ask","sessionId":"s"}"#,
            r#"{"type":"custom-title","customTitle":"Fix logbook access ENG-1142","sessionId":"s"}"#,
            &message("/work/bvb", "fix/logbook-access-ENG-1142"),
            r#"{"type":"last-prompt","lastPrompt":"open the PR","sessionId":"s"}"#,
            "{not json",
        ]
        .join("\n");
        assert_eq!(
            summarize_tail(&text),
            SessionSummary {
                title: Some("Fix logbook access ENG-1142".into()),
                cwd: Some("/work/bvb".into()),
                branch: Some("fix/logbook-access-ENG-1142".into()),
                last_prompt: Some("open the PR".into()),
                last_active_ms: 0,
            }
        );
    }

    #[test]
    fn tail_without_metadata_is_empty() {
        assert_eq!(summarize_tail("{}\n\n"), SessionSummary::default());
    }

    fn write_session(dir: &Path, name: &str, title: &str, cwd: &str, modified: SystemTime) {
        let path = dir.join(name);
        let body = format!(
            "{}\n{}\n",
            format_args!(r#"{{"type":"custom-title","customTitle":"{title}"}}"#),
            message(cwd, "main")
        );
        fs::write(&path, body).unwrap();
        fs::File::options().write(true).open(&path).unwrap().set_modified(modified).unwrap();
    }

    #[test]
    fn recent_sessions_are_in_the_window_newest_first_without_the_apps_own_runs() {
        let root = temp_dir("projects");
        let project = root.join("-work-bvb");
        fs::create_dir_all(project.join("abc/subagents")).unwrap();
        let now = SystemTime::now();
        write_session(&project, "a.jsonl", "Older", "/work/bvb", now - Duration::from_secs(600));
        write_session(&project, "b.jsonl", "Newer", "/work/bvb", now - Duration::from_secs(60));
        write_session(&project, "c.jsonl", "Yesterday", "/work/bvb", now - Duration::from_secs(90_000));
        write_session(&project, "d.jsonl", "App run", "/cache/claude-runs", now);
        write_session(&project.join("abc/subagents"), "e.jsonl", "Subagent", "/work/bvb", now);
        fs::write(project.join("notes.txt"), "ignored").unwrap();

        let since = now_ms() - 3_600_000;
        let until = now_ms() + 60_000;
        let sessions = recent_sessions(&root, since, until, Some(Path::new("/cache")), 10);
        let titles: Vec<_> = sessions.iter().map(|s| s.title.clone().unwrap()).collect();
        assert_eq!(titles, ["Newer", "Older"]);
        assert!(sessions[0].last_active_ms >= since);

        let day_before = recent_sessions(&root, now_ms() - 100_000_000, since, None, 10);
        let titles: Vec<_> = day_before.iter().map(|s| s.title.clone().unwrap()).collect();
        assert_eq!(titles, ["Yesterday"]);

        let capped = recent_sessions(&root, since, until, None, 1);
        assert_eq!(capped.len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    fn git(dir: &Path, args: &[&str]) {
        let ok = Command::new("git").arg("-C").arg(dir).args(args).status().unwrap().success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn commits_are_mine_and_grouped_per_repository() {
        let repo = temp_dir("repo").join("tracker");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["config", "user.email", "me@example.com"]);
        git(&repo, &["config", "user.name", "Me"]);
        git(&repo, &["commit", "-q", "--allow-empty", "-m", "ENG-1050 fix reminders"]);
        git(
            &repo,
            &["commit", "-q", "--allow-empty", "--author", "Other <other@example.com>", "-m", "Not mine"],
        );
        fs::write(repo.join("wip.txt"), "wip").unwrap();
        git(&repo, &["add", "wip.txt"]);
        git(&repo, &["stash", "-q"]);
        let sub = repo.join("src");
        fs::create_dir_all(&sub).unwrap();

        let cwds = vec![
            repo.display().to_string(),
            sub.display().to_string(),
            "/does/not/exist".to_string(),
        ];
        let found = commits_in(&cwds, now_ms() - 3_600_000, now_ms() + 60_000);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].repo, "tracker");
        let subjects: Vec<_> = found[0].commits.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["ENG-1050 fix reminders"]);
        assert!(found[0].commits[0].at_ms > 0);

        assert!(commits_in(&cwds, now_ms() + 3_600_000, now_ms() + 7_200_000).is_empty());
        fs::remove_dir_all(repo.parent().unwrap()).unwrap();
    }
}

