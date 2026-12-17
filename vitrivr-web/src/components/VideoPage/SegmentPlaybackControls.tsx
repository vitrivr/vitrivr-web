import {memo, useLayoutEffect, useRef, useState, type RefObject, type PointerEvent} from "react";
import type {FrontendView} from "../../config/frontendSettings.ts";
import {thumbnailURL} from "../../lib/vitrivr.ts";
import {segmentAtTime, timestamp, type VideoSegment} from "../../lib/videoSegments.ts";

type Props = {player: RefObject<HTMLVideoElement | null>; segments: VideoSegment[]; duration: number; path: string; view: FrontendView};

const Boundaries = memo(function Boundaries({segments, duration}: Pick<Props, "segments" | "duration">) {
    return <span className="vp-seekBoundaries" aria-hidden="true">
        {segments.map(({id, start}) => start > 0 && start < duration && <i key={id} style={{left: `${100 * start / duration}%`}}/>)}
    </span>;
});

export default function SegmentPlaybackControls({player, segments, duration, path, view}: Props) {
    const [time, setTime] = useState(0);
    const [paused, setPaused] = useState(true);
    const [muted, setMuted] = useState(false);
    const [volume, setVolume] = useState(1);
    const [fullscreen, setFullscreen] = useState(false);
    const [preview, setPreview] = useState<number | null>(null);
    const controls = useRef<HTMLDivElement>(null);
    const previewSegment = preview === null ? undefined : segments[segmentAtTime(segments, preview)];
    const image = previewSegment && thumbnailURL(previewSegment.id, view, path);

    useLayoutEffect(() => {
        const video = player.current;
        if (!video) return;
        const nativeControls = video.controls;
        video.controls = false;
        const sync = () => {
            setTime(video.currentTime);
            setPaused(video.paused);
            setMuted(video.muted);
            setVolume(video.volume);
        };
        const updateFullscreen = () => setFullscreen(document.fullscreenElement === controls.current?.parentElement);
        const toggle = () => {
            if (video.paused) void video.play().catch(sync);
            else video.pause();
        };
        const events = ["timeupdate", "seeking", "seeked", "play", "pause", "volumechange", "ended"];
        sync();
        events.forEach(name => video.addEventListener(name, sync));
        video.addEventListener("click", toggle);
        document.addEventListener("fullscreenchange", updateFullscreen);
        return () => {
            video.controls = nativeControls;
            events.forEach(name => video.removeEventListener(name, sync));
            video.removeEventListener("click", toggle);
            document.removeEventListener("fullscreenchange", updateFullscreen);
        };
    }, [player]);

    function showPreview(event: PointerEvent<HTMLInputElement>) {
        const box = event.currentTarget.getBoundingClientRect();
        // The 16 px thumb travels between centres eight pixels inside each edge.
        const fraction = (event.clientX - box.left - 8) / Math.max(1, box.width - 16);
        setPreview(Math.min(1, Math.max(0, fraction)) * duration);
    }

    const video = player.current;
    return <div className="vp-transport" ref={controls} role="group" aria-label="Video playback controls">
        <div className="vp-seek">
            <span className="vp-seekRail" aria-hidden="true"><span style={{width: `${100 * time / duration}%`}}/></span>
            <Boundaries segments={segments} duration={duration}/>
            <input className="vp-seekInput" type="range" aria-label="Seek video" aria-valuetext={timestamp(time)}
                min={0} max={duration} step="any" value={time} onPointerMove={showPreview} onPointerDown={showPreview}
                onPointerLeave={() => setPreview(null)} onPointerCancel={() => setPreview(null)}
                onPointerUp={event => { if (event.pointerType !== "mouse") setPreview(null); }}
                onBlur={() => setPreview(null)} onKeyDown={event => {
                    if (event.key === "Escape") setPreview(null);
                }}
                onChange={event => {
                    const next = event.currentTarget.valueAsNumber;
                    if (player.current) player.current.currentTime = next;
                    setTime(next);
                    setPreview(next);
                }}/>
            {preview !== null && <div className="vp-seekPreview" aria-hidden="true"
                style={{left: `clamp(var(--preview-half), ${100 * preview / duration}%, calc(100% - var(--preview-half)))`}}>
                {image && <img key={image} src={image} alt="" onError={event => { event.currentTarget.hidden = true; }}/>}
                <span>{timestamp(preview)}</span>
            </div>}
        </div>
        <div className="vp-transportRow">
            <button type="button" onClick={() => { if (video?.paused) void video.play().catch(() => setPaused(video.paused)); else video?.pause(); }}>{paused ? "Play" : "Pause"}</button>
            <span className="vp-playTime">{timestamp(time)} / {timestamp(duration)}</span>
            <button type="button" onClick={() => { if (video) video.muted = !video.muted; }}>{muted ? "Unmute" : "Mute"}</button>
            <input type="range" aria-label="Volume" min={0} max={1} step={0.01} value={muted ? 0 : volume}
                onChange={event => { if (video) { video.volume = event.currentTarget.valueAsNumber; video.muted = false; } }}/>
            {(document.fullscreenEnabled || (video && "webkitEnterFullscreen" in video)) && <button type="button" onClick={() => {
                if (fullscreen) void document.exitFullscreen();
                else if (document.fullscreenEnabled) void controls.current?.parentElement?.requestFullscreen();
                else (video as HTMLVideoElement & {webkitEnterFullscreen(): void}).webkitEnterFullscreen();
            }}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>}
        </div>
    </div>;
}
