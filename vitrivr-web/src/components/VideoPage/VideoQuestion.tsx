import {useEffect, useRef, useState, type FormEvent} from "react";
import {mediaCaptureUrl} from "../../lib/mediaProxy.ts";
import {videoCaptureBases} from "../../lib/mediaSources.ts";
import {VIDEO_QA_TIMEOUT_MS, videoQaErrorMessage} from "../../lib/videoQa.ts";
import {thumbnailTimes, videoDescription, videoThumbnail, VIDEO_CLIP_MAX_BYTES, VIDEO_QUESTION_LIMIT,
    type QuestionVideo, type VideoDescription, type VideoEvidence, type VideoQuestionAnswer, type VideoQuestionRequest} from "../../lib/videoQuestion.ts";
import {isHlsSource} from "../../lib/videoPlayback.ts";
import {loadVideoDescriptions, postVideoQuestion} from "../../vitirvr/api/client.ts";
import {generateVideoThumbnail} from "./ThumbnailUtils.ts";

type Mode = "descriptions" | "thumbnails" | "video";
type DescriptionDraft = {id: number; text: string; start: string; end: string};
type Props = {
    schema: string;
    sourcePath?: string;
    fileUrl: string;
    playbackUrl: string;
    player: () => HTMLVideoElement | null;
};

async function downloadMp4(url: string, signal: AbortSignal): Promise<Blob> {
    if (!url) throw new Error("The original MP4 is unavailable. Select an MP4 clip to attach.");
    const proxy = import.meta.env.VITE_MEDIA_CAPTURE_PROXY ?? (import.meta.env.DEV ? "/frame-media" : "");
    const response = await fetch(mediaCaptureUrl(url, videoCaptureBases(), proxy), {signal});
    if (!response.ok || !response.body) throw new Error("Could not download the original MP4. Select an MP4 clip to attach.");
    const sizeError = "MP4 files must be at most 16 MiB. Select a smaller clip.";
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
        if (Number(response.headers.get("content-length")) > VIDEO_CLIP_MAX_BYTES) throw new Error(sizeError);
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > VIDEO_CLIP_MAX_BYTES) throw new Error(sizeError);
            chunks.push(new Uint8Array(value));
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
    return new Blob(chunks);
}

async function prepareMp4(blob: Blob, startSeconds: number, durationSeconds?: number): Promise<QuestionVideo> {
    if (!blob.size || blob.size > VIDEO_CLIP_MAX_BYTES) throw new Error("Select a nonempty MP4 file of at most 16 MiB.");
    if (!Number.isFinite(startSeconds) || startSeconds < 0 ||
        (durationSeconds !== undefined && (durationSeconds <= 0 || !Number.isFinite(startSeconds + durationSeconds)))) {
        throw new Error("Enter a nonnegative clip start and a positive duration in seconds.");
    }
    const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read the MP4 file."));
        reader.readAsDataURL(blob);
    });
    return {base64: data.slice(data.indexOf(",") + 1), startSeconds, ...(durationSeconds === undefined ? {} : {durationSeconds})};
}

const evidenceLabels: Record<VideoEvidence["source"], string> = {DESCRIPTION: "Description", THUMBNAIL: "Thumbnail", VIDEO: "Video estimate"};

function formatTime(seconds: number) {
    const whole = Math.floor(seconds);
    const minutes = Math.floor(whole / 60);
    return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}

export default function VideoQuestion({schema, sourcePath, fileUrl, playbackUrl, player}: Props) {
    const [question, setQuestion] = useState("");
    const [model, setModel] = useState("qwen");
    const [mode, setMode] = useState<Mode>("descriptions");
    const [useIndexed, setUseIndexed] = useState(Boolean(sourcePath));
    const [drafts, setDrafts] = useState<DescriptionDraft[]>([]);
    const nextDraft = useRef(0);
    const [timestamps, setTimestamps] = useState("");
    const [clip, setClip] = useState<File | null>(null);
    const [clipStart, setClipStart] = useState("0");
    const [clipDuration, setClipDuration] = useState("");
    const [stage, setStage] = useState("");
    const [error, setError] = useState("");
    const [result, setResult] = useState<{question: string; response: VideoQuestionAnswer} | null>(null);
    const [optionsOpen, setOptionsOpen] = useState(!sourcePath);
    const active = useRef<AbortController | null>(null);
    useEffect(() => () => {
        active.current?.abort();
        active.current = null;
    }, []);

    function updateDraft(id: number, update: Partial<DescriptionDraft>) {
        setDrafts(previous => previous.map(draft => draft.id === id ? {...draft, ...update} : draft));
    }

    async function ask(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (active.current) return;
        const controller = new AbortController();
        const timeout = AbortSignal.timeout(VIDEO_QA_TIMEOUT_MS);
        const signal = AbortSignal.any([controller.signal, timeout]);
        active.current = controller;
        setError("");
        setResult(null);
        setStage("Preparing the question…");
        try {
            const text = question.trim();
            if (!text || !model.trim()) throw new Error("Enter a question and a model alias.");
            const manual = drafts.map(draft => videoDescription(draft.text, draft.start, draft.end));
            const video = player();
            const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
            const times = mode === "thumbnails" ? thumbnailTimes(timestamps, video?.currentTime ?? 0, duration) : [];
            let indexed: VideoDescription[] = [];
            if (useIndexed && sourcePath) {
                setStage("Loading indexed descriptions…");
                try { indexed = await loadVideoDescriptions(schema, sourcePath, signal); }
                catch (cause) {
                    signal.throwIfAborted();
                    setOptionsOpen(true);
                    throw new Error(`Could not load indexed descriptions. Enter a description and clear “Use indexed descriptions” to continue. ${videoQaErrorMessage(cause)}`);
                }
            }
            const descriptions = [...indexed, ...manual].sort((a, b) => a.startSeconds - b.startSeconds);
            if (!descriptions.length) {
                setOptionsOpen(true);
                throw new Error("Add a timed description to ask about this video.");
            }
            const base = {model: model.trim(), question: text, descriptions};
            let request: VideoQuestionRequest = base;
            if (mode === "thumbnails") {
                const thumbnails = [];
                for (const timestamp of times) {
                    signal.throwIfAborted();
                    setStage(`Capturing thumbnail ${thumbnails.length + 1} of ${times.length}…`);
                    const data = await generateVideoThumbnail(fileUrl || playbackUrl, timestamp, signal,
                        isHlsSource(playbackUrl) ? playbackUrl : undefined);
                    signal.throwIfAborted();
                    if (!data) throw new Error(`Could not capture the frame at ${formatTime(timestamp)}.`);
                    thumbnails.push(videoThumbnail(data, timestamp));
                }
                request = {...base, thumbnails};
            } else if (mode === "video") {
                setStage("Preparing the MP4…");
                if (clip && clip.type !== "video/mp4" && !/\.mp4$/i.test(clip.name)) throw new Error("Select an MP4 file.");
                const blob = clip ?? await downloadMp4(fileUrl, signal);
                const start = clip ? Number(clipStart) : 0;
                const length = clip ? (clipDuration.trim() ? Number(clipDuration) : undefined) : duration;
                request = {...base, video: await prepareMp4(blob, start, length)};
            }
            signal.throwIfAborted();
            setStage("Answering your question…");
            const response = await postVideoQuestion(schema, request, signal);
            if (!response.answer?.trim() || !Array.isArray(response.evidence)) throw new Error("The engine returned an invalid Video QA answer.");
            if (!signal.aborted) setResult({question: text, response});
        } catch (cause) {
            if (!controller.signal.aborted) setError(timeout.aborted ? "Video QA timed out. Try fewer thumbnails or a smaller clip." : videoQaErrorMessage(cause));
        } finally {
            if (active.current === controller) {
                active.current = null;
                setStage("");
            }
        }
    }

    function seek(seconds: number) {
        const video = player();
        if (video && Number.isFinite(seconds) && seconds >= 0) video.currentTime = seconds;
    }

    return <section className="vp-videoQuestion" data-log-area="video-qa" aria-label="Ask about this video">
        <form className="vp-qaForm" onSubmit={ask}>
            <fieldset className="vp-qaFields" disabled={Boolean(stage)}>
                <div className="vp-qaQuestionRow">
                    <label className="vp-qaField vp-qaQuestion">Ask about this video
                        <textarea required rows={1} maxLength={VIDEO_QUESTION_LIMIT} value={question}
                            onChange={event => setQuestion(event.target.value)} placeholder="What would you like to know?"/>
                    </label>
                    <button className="btn btn-primary" type="submit" disabled={!question.trim()} data-log-action="qa.submit">Ask</button>
                </div>
                <details className="vp-qaOptions" open={optionsOpen} onToggle={event => setOptionsOpen(event.currentTarget.open)}
                    onInvalidCapture={event => { event.currentTarget.open = true; setOptionsOpen(true); }}>
                    <summary>Question settings</summary>
                    <div className="vp-qaInputs">
                        <div className="vp-qaRange">
                            <label className="vp-qaField">Model alias
                                <input required value={model} onChange={event => setModel(event.target.value)}/>
                            </label>
                            <label className="vp-qaField">Inputs
                                <select value={mode} onChange={event => {
                                    setMode(event.target.value as Mode);
                                    setClip(null);
                                }}>
                                    <option value="descriptions">Descriptions</option>
                                    <option value="thumbnails">Descriptions and thumbnails</option>
                                    <option value="video">Descriptions and MP4</option>
                                </select>
                            </label>
                        </div>
                        <div className="vp-qaSelection">
                            {sourcePath && <label><input type="checkbox" checked={useIndexed} onChange={event => setUseIndexed(event.target.checked)}/> Use indexed descriptions</label>}
                            {drafts.map(draft => <div className="vp-qaDayFilter" key={draft.id}>
                                <label className="vp-qaField">Description
                                    <textarea required rows={2} value={draft.text} onChange={event => updateDraft(draft.id, {text: event.target.value})}/>
                                </label>
                                <div className="vp-qaRange">
                                    <label className="vp-qaField">Start (seconds)
                                        <input required type="number" min="0" step="any" value={draft.start} onChange={event => updateDraft(draft.id, {start: event.target.value})}/>
                                    </label>
                                    <label className="vp-qaField">End (seconds, optional)
                                        <input type="number" min="0" step="any" value={draft.end} onChange={event => updateDraft(draft.id, {end: event.target.value})}/>
                                    </label>
                                </div>
                                <button type="button" className="sc-personClear" onClick={() => setDrafts(previous => previous.filter(row => row.id !== draft.id))}>Remove description</button>
                            </div>)}
                            <button type="button" className="btn" onClick={() => {
                                const start = player()?.currentTime ?? 0;
                                const draft = {id: nextDraft.current++, text: "", start: String(Math.round(start * 1000) / 1000), end: ""};
                                setDrafts(previous => [...previous, draft]);
                            }}>Add timed description</button>
                        </div>
                        {mode === "thumbnails" && <label className="vp-qaField">Thumbnail timestamps (seconds)
                            <input value={timestamps} onChange={event => setTimestamps(event.target.value)} placeholder="Current playback time"/>
                            <span>Enter up to 16 times separated by commas. Leave blank to use the current frame.</span>
                        </label>}
                        {mode === "video" && <div className="vp-qaSelection">
                            <label className="vp-qaField">MP4 clip (up to 16 MiB)
                                <input type="file" accept="video/mp4,.mp4" required={!fileUrl} onChange={event => setClip(event.target.files?.[0] ?? null)}/>
                                {fileUrl && <span>Leave blank to use the current video's original MP4.</span>}
                            </label>
                            {clip && <div className="vp-qaRange">
                                <label className="vp-qaField">Clip start in original video (seconds)
                                    <input required type="number" min="0" step="any" value={clipStart} onChange={event => setClipStart(event.target.value)}/>
                                </label>
                                <label className="vp-qaField">Clip duration (seconds, optional)
                                    <input type="number" min="0" step="any" value={clipDuration} onChange={event => setClipDuration(event.target.value)}/>
                                </label>
                            </div>}
                        </div>}
                    </div>
                </details>
            </fieldset>
            {stage && <div className="vp-qaPending" role="status">{stage}<button className="btn" type="button" onClick={() => active.current?.abort()}>Cancel</button></div>}
            {error && <div className="vp-message vp-message--error" role="alert">{error}</div>}
            {result && <section className="vp-qaAnswer" aria-label="Video QA answer" aria-live="polite">
                <h3>Answer</h3>
                {question.trim() !== result.question && <p className="vp-qaAsked">{result.question}</p>}
                <p className="vp-qaAnswerText">{result.response.answer}</p>
                {result.response.evidence.length > 0 && <ul className="vp-qaEvidence" aria-label="Evidence">
                    {result.response.evidence.map(({source, startSeconds, endSeconds}, index) => <li key={index}>
                        <button className="btn" type="button" onClick={() => seek(startSeconds)}>
                            {formatTime(startSeconds)}{endSeconds != null && endSeconds > startSeconds ? `–${formatTime(endSeconds)}` : ""} · {evidenceLabels[source]}
                        </button>
                    </li>)}
                </ul>}
            </section>}
        </form>
    </section>;
}
