import {memo, useEffect, useLayoutEffect, useRef, useState, type RefObject} from "react";
import type {FrontendView} from "../../config/frontendSettings.ts";
import {thumbnailURL} from "../../lib/vitrivr.ts";
import {segmentAtTime, timestamp, type VideoSegment} from "../../lib/videoSegments.ts";
import {loadVideoSegments} from "../../vitirvr/api/client.ts";
import DisclosureSection from "./DisclosureHeader.tsx";
import SegmentPlaybackControls from "./SegmentPlaybackControls.tsx";

type Props = {schema: string; path: string; view: FrontendView; player: RefObject<HTMLVideoElement | null>};

function FilmstripSlider({strip}: {strip: RefObject<HTMLDivElement | null>}) {
    const [position, setPosition] = useState(0);
    const [canScroll, setCanScroll] = useState(false);
    useLayoutEffect(() => {
        const track = strip.current;
        if (!track) return;
        const sync = () => {
            const extent = track.scrollWidth - track.clientWidth;
            setCanScroll(extent > 0);
            setPosition(extent > 0 ? Math.max(0, Math.min(100, 100 * track.scrollLeft / extent)) : 0);
        };
        sync();
        const observer = new ResizeObserver(sync);
        observer.observe(track);
        track.addEventListener("scroll", sync, {passive: true});
        return () => {
            observer.disconnect();
            track.removeEventListener("scroll", sync);
        };
    }, [strip]);

    return canScroll && <input type="range" className="vp-stripSlider" aria-label="Scroll video segments"
        min={0} max={100} step="any" value={position} aria-valuetext={`${Math.round(position)}%`}
        onChange={event => {
            const track = strip.current;
            const percent = event.currentTarget.valueAsNumber;
            setPosition(percent);
            if (track) track.scrollLeft = percent / 100 * (track.scrollWidth - track.clientWidth);
        }}/>;
}

type Playback = {current: number; ready: boolean; duration: number};

function Filmstrip({segments, path, view, player, current, ready}: Omit<Props, "schema"> & {segments: VideoSegment[]} & Omit<Playback, "duration">) {
    const strip = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const track = strip.current;
        const card = track?.querySelector<HTMLElement>('[aria-current="time"]');
        if (track && card) track.scrollLeft = card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2;
    }, []);

    return <>
        <div className="vp-filmstrip" ref={strip} role="group" aria-label="Video segments in time order">
            {segments.map(({id, start, end}, index) => {
                const image = thumbnailURL(id, view, path);
                const range = end !== undefined && end > start ? `${timestamp(start)}–${timestamp(end)}` : timestamp(start);
                return <button key={id} type="button" className="vp-segment" disabled={!ready}
                    aria-current={current === index ? "time" : undefined} aria-label={`Segment ${index + 1}, ${range}`}
                    onClick={() => { if (player.current) player.current.currentTime = start; }}>
                    <span className="vp-segmentPreview">
                        {image && <img src={image} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }}/>}
                    </span>
                    <span>{range}</span>
                </button>;
            })}
        </div>
        <FilmstripSlider strip={strip}/>
    </>;
}

export default memo(function VideoSegments({schema, path, view, player}: Props) {
    const [open, setOpen] = useState(false);
    const [usePreviews, setUsePreviews] = useState(true);
    const [segments, setSegments] = useState<VideoSegment[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        setFailed(false);
        void loadVideoSegments(schema, path, controller.signal).then(rows => {
            if (!controller.signal.aborted) setSegments(rows);
        }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [schema, path, attempt]);

    const [current, setCurrent] = useState(-1);
    const [ready, setReady] = useState(false);
    const [duration, setDuration] = useState(0);
    useLayoutEffect(() => {
        const video = player.current;
        if (!video || !segments?.length) return;
        const sync = () => {
            setCurrent(segmentAtTime(segments, video.currentTime));
            setReady(video.readyState >= HTMLMediaElement.HAVE_METADATA);
            setDuration(Number.isFinite(video.duration) ? video.duration : 0);
        };
        sync();
        const events = ["timeupdate", "loadedmetadata", "durationchange", "emptied", "seeked"];
        events.forEach(name => video.addEventListener(name, sync));
        return () => events.forEach(name => video.removeEventListener(name, sync));
    }, [player, segments]);

    return <>
        {usePreviews && ready && duration > 0 && !!segments?.length && <SegmentPlaybackControls segments={segments}
            player={player} path={path} view={view} duration={duration}/>}
        <div className="vp-segmentBrowser">
        <DisclosureSection title="Browse segments" open={open} onToggle={() => setOpen(value => !value)}
            count={segments?.length} loading={open && !segments && !failed}>
            {failed && <div role="alert">Couldn’t load the video segments. <button className="btn" type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></div>}
            {segments?.length === 0 && <p className="sc-personHint">No timed segments are indexed for this video.</p>}
            {!!segments?.length && <>
                <label className="vp-previewToggle"><input type="checkbox" checked={usePreviews}
                    onChange={event => setUsePreviews(event.target.checked)}/> Thumbnail previews on playback slider</label>
                <Filmstrip segments={segments} path={path} view={view} player={player} current={current} ready={ready}/>
            </>}
        </DisclosureSection>
        </div>
    </>;
});
