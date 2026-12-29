//! The project's state on its way to the interface, after every change from any origin.
//!
//! It goes as raw bytes through a channel per window, like the meters, and not as a Tauri event. An event's payload is
//! pasted into a script the page runs, and a large song written as script held the page up for 15 ms on a fast computer
//! after every placed note. Bytes cost it nothing until it reads them, and it reads the project only when it has to
//! (`stateOf` in `ui/src/api/backend.ts`): after its own edits it has it already and needs just the rest.
//!
//! A frame is the length of the head (`u32`, little endian), the head (the `StateDto` without its project, and
//! `nextId`) and the project, both as JSON.
use std::collections::HashMap;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use wave_engine::{Id, StateDto, TransportDto};

/// One channel per window label (a reloaded window replaces its old channel).
static SINKS: Mutex<Vec<(String, Channel<InvokeResponseBody>)>> = Mutex::new(Vec::new());

/// Everything a [`StateDto`] holds but the project.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Head<'a> {
    /// `project.nextId`, for a page that leaves the project unread.
    next_id: Id,
    revision: u64,
    can_undo: bool,
    can_redo: bool,
    undo_label: &'a Option<String>,
    redo_label: &'a Option<String>,
    transport: &'a TransportDto,
    path: &'a Option<String>,
    dirty: bool,
    replaced_at: u64,
    fx_errors: &'a HashMap<Id, String>,
    audition: &'a HashMap<Id, Id>,
    stretching: &'a [Id],
    stretch_errors: &'a HashMap<Id, String>,
    overridden_autos: &'a [Id],
    missing: &'a HashMap<Id, String>,
}

fn frame(dto: &StateDto) -> serde_json::Result<Vec<u8>> {
    // every field by name: one that is added to the state must be added here too, or this does not compile
    let StateDto {
        project,
        revision,
        can_undo,
        can_redo,
        undo_label,
        redo_label,
        transport,
        path,
        dirty,
        replaced_at,
        fx_errors,
        audition,
        stretching,
        stretch_errors,
        overridden_autos,
        missing,
    } = dto;
    let head = Head {
        next_id: project.next_id,
        revision: *revision,
        can_undo: *can_undo,
        can_redo: *can_redo,
        undo_label,
        redo_label,
        transport,
        path,
        dirty: *dirty,
        replaced_at: *replaced_at,
        fx_errors,
        audition,
        stretching,
        stretch_errors,
        overridden_autos,
        missing,
    };
    let mut out = vec![0; 4];
    serde_json::to_writer(&mut out, &head)?;
    let len = (out.len() - 4) as u32;
    out[..4].copy_from_slice(&len.to_le_bytes());
    serde_json::to_writer(&mut out, project)?;
    Ok(out)
}

/// The window `label` gets every state from now on.
pub fn subscribe(label: &str, channel: Channel<InvokeResponseBody>) {
    let mut v = SINKS.lock();
    v.retain(|(l, _)| l != label);
    v.push((label.to_string(), channel));
}

/// The window is closed: nothing is copied for it any more.
pub fn unsubscribe(label: &str) {
    SINKS.lock().retain(|(l, _)| l != label);
}

pub fn send(dto: &StateDto) {
    let mut v = SINKS.lock();
    if v.is_empty() {
        return;
    }
    match frame(dto) {
        Ok(bytes) => v.retain(|(_, c)| c.send(InvokeResponseBody::Raw(bytes.clone())).is_ok()),
        Err(e) => log::error!("state for the interface: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde_json::Value;
    use wave_engine::{Engine, NoPlugins, Project};

    use super::frame;

    /// With the project put back where it was, the page has the whole state.
    #[test]
    fn a_frame_carries_the_whole_state() {
        let dto = Engine::new(Project::sketch(), Arc::new(NoPlugins)).state();
        let bytes = frame(&dto).unwrap();
        let end = 4 + u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
        let mut head: Value = serde_json::from_slice(&bytes[4..end]).unwrap();
        let project: Value = serde_json::from_slice(&bytes[end..]).unwrap();
        assert_eq!(head["nextId"], project["nextId"]);
        head["project"] = project;
        head.as_object_mut().unwrap().remove("nextId");
        let whole: Value = serde_json::from_str(&serde_json::to_string(&dto).unwrap()).unwrap();
        assert!(head == whole, "the frame and the state differ");
    }
}
