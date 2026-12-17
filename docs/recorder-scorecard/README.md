# Recorder scorecard

`pnpm recorder:scorecard` drives the real CVM recorder service end to end and scores its speed and reliability. Each metric has a target and an OBS reference, and the rule is that CVM must be at least as good as OBS on every metric. It writes `scorecard.json` and `scorecard.md`, with the gaps ranked worst first (#2212).

```sh
pnpm recorder:scorecard            # full: 10-min take, 50 cycles, 5 preview kills, ~20 min
pnpm recorder:scorecard --quick    # 60 s take, 10 cycles, 3 preview kills, ~6 min
  [--out <dir>]          # default .data/recorder-scorecard/<run>/
  [--long-take <s>] [--cycles <n>] [--fault-repeats <n>] [--keep-footage]
  [--stream-take <s>]    # the streamed Recording Session's length: 300 s, --quick 60 s
  [--stills-take <s>]    # the stills-mid-take take's length: 60 s, --quick 30 s
  [--only <scenario,…>]  # idle, longTake, previewKill, eventLogFailure, stillsMidTake, streamed, cycles, crash
```

The command runs under `nice -n 19 taskset -c 6-9`. The baseline is in [`baseline/`](./baseline/): a run on 2026-11-04, `584bfdd4`, with camera.mkv's frames on its ticks (#2442). Its preview latencies were read by the old probe, before #2440 and #2675, so they are not comparable with a run today: judge those as in "Judging preview metrics" below. It was run in three parts, merged into one report: `--only idle,longTake --long-take 360`, then `--only previewKill,eventLogFailure,crash`, then `--only cycles`. Each part has full-mode cycles and fault repeats, but the long take is 360 s, not 600 s, so that each part fits an agent's 600 s foreground limit. To compare a run with it, diff the two `scorecard.json` files: each metric sits on its own line, in a fixed order. The `ranking` list names the failing metrics, worst first.

## What it runs

- **Service.** The real service (`startRecorderService`) runs in a process of its own. It uses its own port and state folder, and real ffmpeg.exe with NVENC. The only thing swapped is the launcher (`scripts/recorder-scorecard/synthetic-launcher.ts`), which rewrites inputs and fakes listings:
  - The Cam Link becomes a 320x180 lavfi picture, made 4K NV12 on the GPU.
  - The mic becomes a lavfi tone bed with a 2.5 s burst every 6 s.
  - The DELL becomes a lavfi picture made 1080p in D3D11.
  - Every picture burns in its own Windows capture time and its frame index.
  - The device and screen listings are faked.
- **Never touched.** No real device or screen is opened, OBS is never touched, and nothing is written under `/mnt`.
- **Process kills.** Every ffmpeg.exe the run starts carries a marker. Process kills match that marker only; Matt's own recorder uses the same tags, so the real `stop-recorders.ps1` is never run.
- **The Windows guard.** Every Windows process (ffmpeg.exe, PowerShell, nvidia-smi) starts through `guardWindows()` (`scripts/windows-guard.ts`), so it runs at Idle priority on cores 6-9, in a job object that kills it with its launcher.
  - The run exits 3 without starting anything while Matt's recorder service runs at all, while any recorder ffmpeg.exe runs, or while OBS runs.
  - Every 5 s it checks again. If a take of Matt's, his recorder service, or OBS starts, or a process of the run is found off Idle or off cores 6-9, everything of the run is killed at once and the report says so A process whose priority or affinity reads empty (one the run has just killed reads this way while it exits) is read again: gone, it is ignored; still there, it counts.
  - `timer-resolution.ps1` is not run: it raises the capture, the writer and the screen recorder to High priority.
- **Scenarios, in order:**
  1. Idle (preview latency and resources).
  2. The long take (A/V drift, frames, first frames, Stop timings, Optimistic Clip delay).
  3. Takes whose camera and screen previews are killed mid-take, `--fault-repeats` times, for a pass rate.
  4. A take whose `events.jsonl` turns read-only.
  5. Stills mid-take (#2214, #2294): a placed Take's last and first frame, asked for every 6 s while a take records, through the app's own still path and Still Gate (`stills.ts`). `stills_decoded_mid_take` must be 0: a still that decodes the growing camera.mkv cost a streamed Recording Session 14 camera frames. The footage is on WSL's disk, not `/mnt/d`, so frames lost here understate the real cost; the decode count is the bar.
  6. The streamed Recording Session (#2455): Go Live, `--stream-take` seconds, then End Stream. See below.
  7. The Record/Stop cycles. Each Stop lets the writer go and arms the next on the same relay, and the camera capture must live through it (the same Windows PID, never reopened): a pass rate and restarts per Stop.
  8. The service SIGKILLed mid-take and started again on the same state folder.

## The streamed Recording Session

`--only streamed` runs it on its own. It sends Go Live (`start-stream`) to the real service, with the real ffmpeg.exe, on the synthetic sources, so the real Live Stream process composites and encodes the picture.

- **Never YouTube.** The Live Stream pushes to a local RTMP sink: an ffmpeg.exe, started through the Windows guard, that takes the push and throws it away. The service is given the sink as its only ingest, with a fake Stream Key; the real key is never read.
  - `service-child.ts` wraps the launcher with `onlyToSink` (`stream-sink.ts`). A Live Stream process aimed anywhere else is never started. A service started without a sink (the crash scenario's restart) starts no Live Stream at all.
- **Raw footage first.** `streamed_camera_frames_lost` and `streamed_screen_frames_lost` are the service's framesLost for the take. A take that ended before End Stream also loses every frame from its end to End Stream. The files are read back by frame index too, and the result is in the details (`streamed.camera`, `streamed.screen`).
- **The stream's picture.** The stream process's `-progress` reaches the scorecard over the service child's IPC.
  - The steady-state rule is over the whole take (decided 2026-10-31, for smoothness): `stream_dup_frames` and `stream_drop_frames` are 0, summed over every stream process, and `stream_take_fps_off_60`, the average frame rate's distance from 60.0 fps, is within 0.05.
  - The average is the frames the encoder put out per second of the Windows clock, across each process once it is steady: the first from 20 s after it went live to its kill (the sink's drop included), the relaunched one from 5 s after it went live to End Stream. It is one least-squares slope through every 2 s slice's least-late `-progress` block, each process with its own offset. A lag that wanders and comes back does not move it; a stall the stream never catches up from does. The same slope over the relaunched process alone is reported, never a bar (decided 2026-10-31): over its short span it reads the lag's wander, not smoothness, and the whole-take rules already cover the relaunch. It is `streamed.faults.relaunchedFpsOff60` in the details.
  - **It keeps up with real time (#2631).** `stream_low_speed_max_s` (≤ 5) is the longest stretch the stream health's `speed` read under 0.9, over the same steady spans as the average, from the first health under 0.9 to the first back up (`stream-speed.ts`). On 2026-11-03 Local Whisper held the GPU through a stream and its speed read 0.10–0.63 (clean ≈ 0.99), with 24–38 fps and two relaunches.
  - The stream's lag behind the take is reported, never a bar: `streamed.streamLag` in the details. ffmpeg's own `fps` counts its start-up, so it reads a little over 60; it is in the details too.
- **Also in the details:** the stream statuses in order, Go Live → recording and Go Live → live, and the frames the sink received. The scenario fails if the stream never goes live or the sink gets nothing.
- **Room for the Chat Highlight.** `streamed()` takes a `during` step that runs while the stream is live. #2461's checks (click-to-on-screen time, monotonic card opacity) go there, and their metrics go after the streamed ones in `metrics.ts`.

- **Its inputs, not only its output (#2502).** Matt's first real take overflowed and lost its camera + mic feed 30 s in. YouTube then got a frozen camera with no sound for about 225 s, while every gate above passed. So these are gated too, each read outside the injected faults:
  - `stream_feed_overflows`: "FIFO queue full" lines in the camera writer's and screen recorder's logs.
  - `stream_input_eofs`: the stream's "File ended prematurely".
  - `stream_ffmpeg_error_lines`: any `[error]` or `[fatal]` line from the take's ffmpeg processes or the Live Stream. A fault's lines are left out by marking how long each log was when the fault began and when it was over (`stream-logs.ts`). Everything from End Stream on is left out too.
  - `stream_sink_audio_gap_max_ms` (≤ 100) and `stream_sink_camera_still_max_s` (≤ 0.5): each `sink-<n>.flv`, read back with Linux ffprobe and ffmpeg (`sink-checks.ts`). A band of the picture that is the camera's fast frame-index bits in the Camera scene, and the screen's in the others, must never stand still. A sink that a fault ended has its last 20 s left out. Each process's picture starts a little before its feeds reach it, so up to 3 s still at a sink's start is reported, not counted.
  - `stream_back_after_feed_cut`: at 0.78 of the take, the stream ffmpeg.exe is frozen for 8 s (`freezeMarked`), past the stream side's 5 s stall, as one that stops reading its feeds. The real take lost its camera + mic feed and never got it back. The stream must say it is reconnecting, launch again, get its feeds back, and go live onto a new sink.
  - `gpu_streaming_pct` (≤ 85) and `nvenc_streaming_pct` (≤ 90, the spec's 85-90% budget): nvidia-smi averaged over the take.
  - Every scene is switched through, 8 s each, once the card checks are done.
  - The take's logs (`ffmpeg-*.log`, `stream-health.jsonl`, `events.jsonl`, `service.log`) are copied to `<out>/streamed-logs/` whatever happens, footage kept or not.

### What a synthetic pass does not prove

A green streamed scenario is necessary, not sufficient. Reviewers should block a streaming change that claims more than this:

- **Load.** The sources are synthetic: a 320x180 clock grid scaled up on the GPU, and a lavfi screen. There is none of Matt's real desktop: no VS Code, browser or OBS-free capture of a busy screen. The GPU read 31-45% on synthetic runs and 99% on the real take.
- **Priorities.** The Windows guard runs every process, the recorder's included, at Idle priority on cores 6-9, in one job object. Production runs the capture and the writers at High, and the stream at its own class. Contention between them is not reproduced. A production-priorities mode is deliberately not offered: it would mean loosening the guard's job-object limit, which protects Matt's live takes, and that needs Matt's decision.
- **Devices.** There is no Cam Link (its USB timing and dshow buffering), no real mic, and no ddagrab on a real DELL.
- **YouTube.** The sink is a local ffmpeg. RTMPS, the ingest's buffering, and how YouTube judges "not enough video" are untested.

Only a real-device take (#2463's ship gate) proves those.

## Reading it

- **Bar and gap.** A metric's **bar** is the stricter of its target and its OBS value. **Gap** is how far past the bar it is, measured in the metric's own `scale` (`metrics.ts`), so gaps in ms, frames and % rank together.
- **OBS values.** These come only from evidence in the repo: the #1993 rig's 30-minute OBS baseline, [ADR 0042](https://github.com/mattpocock/personal-wiki/issues/1020), #2207 and #2208. Everywhere else the OBS value is `unknown`, never a guess. Add one to `metrics.ts` only with its source.
- **Not simulated.** Disk-full and slow-disk are not simulated: either would need root for a size-limited filesystem, and could fill the footage drive. The scorecard does simulate a disk write failure, by making the event log read-only.
- **Synthetic sources.** The synthetic camera never repeats frames, but the real Cam Link does ([ADR 0042](https://github.com/mattpocock/personal-wiki/issues/1020)). CPU figures include the cost of making the synthetic pictures.
- **Drops and repeats.** These are read from each frame's index, never its clock (#2239). The source runs inside the capture process at Idle priority; when it is starved it makes its late frames back to back, so the clock jumps and bunches with no frame lost. Those jumps are reported as `sourceStalls` in the details: on a real Cam Link a capture stall sits in dshow's buffer.
- **Footage location.** Footage goes to WSL's own disk, while Matt's real footage goes to a Windows drive. Finalisation times therefore include the `\\wsl.localhost` share.

## Judging preview metrics

Preview latency is the Windows time at the first animation frame that has a decoded frame to draw, less the time burned into it (`preview-probe.ts`).

- **The probe reads the decoded frame (#2440).** It copies only the clock's rows out of each `VideoFrame` (`copyTo`), once per new frame, and draws nothing. It used to `drawImage` every 4K camera frame into a software canvas, about 31 ms a frame on cores 6-9, so it drew only about 6 of the camera's 30 fps and its tail tracked the machine's load, not the recorder.
- **Each latency is the median of 5 s windows (#2675).** Idle has 6 windows after a 2 s warm-up; the long take has every window from 1.5 s after Record. A burst of machine load moves one window, not the median. Each window's p95, and every frame pooled, are in the details (`windowP95sMs`, `p95RangeMs`, `pooled`).
- **A Record's preview gap is judged over many Records.** `preview_gap_on_record_ms` is one maximum, from the long take's one Record. `cycles_preview_gap_on_record_p50_ms` and `_p90_ms` are over every Record of the cycles scenario (50 in full mode), and they are the ones to judge a change on.
- **Compare with main on the same night, never with the baseline.** Run `--only idle,longTake` at least three times on main and three on the branch, one after another on the same machine. Call it a change only when the two sides' ranges do not overlap.

## For an agent fixing the worst gap

1. Run `--quick` to iterate, then run the full mode to confirm.
2. Pick the first id in `ranking` and fix it in the recorder.
3. Re-run, and commit the new `baseline/` alongside the fix.

A gap caused by the harness itself (the synthetic sources, or the clock reads) is fixed in `scripts/recorder-scorecard/`, never by moving a target.
