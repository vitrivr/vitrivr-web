export const VIDEO_QUESTION_LIMIT = 4_000;
export const VIDEO_THUMBNAIL_COUNT = 16;
export const VIDEO_CLIP_MAX_BYTES = 16 * 1024 * 1024;
const THUMBNAIL_MAX_BYTES = 4 * 1024 * 1024;
const REQUEST_MAX_BYTES = 24 * 1024 * 1024;

export type VideoDescription = {text: string; startSeconds: number; endSeconds?: number; shotId?: string};
export type VideoThumbnail = {base64: string; mimeType: "image/jpeg" | "image/png"; timestampSeconds: number; shotId?: string};
export type QuestionVideo = {base64: string; startSeconds: number; durationSeconds?: number};
export type VideoQuestionRequest = {model: string; question: string; descriptions: VideoDescription[]}
    & ({thumbnails?: VideoThumbnail[]; video?: never} | {video: QuestionVideo; thumbnails?: never});
export type VideoEvidence = {source: "DESCRIPTION" | "THUMBNAIL" | "VIDEO"; startSeconds: number; endSeconds?: number; inputIndex?: number; shotId?: string};
export type VideoQuestionAnswer = {answer: string; evidence: VideoEvidence[]};

export function videoDescriptionsQuery(path: string) {
    return {inputs: {}, operations: {
        sources: {factory: "FilteredRetrieval", inputs: {}, parameters: {limit: "2147483647", retrievableType: "SOURCE:VIDEO"}, filter: {type: "exists", field: "file"}},
        source: {factory: "FieldLookupLateFilter", inputs: {in: "sources"}, parameters: {field: "file", comparison: "==", keys: "path", value: path}},
        relations: {factory: "RelationExpander", inputs: {in: "source"}, parameters: {incoming: "partOf"}},
        shots: {factory: "RelationResolver", inputs: {in: "relations"}, parameters: {predicate: "partOf"}},
        time: {factory: "FieldLookup", inputs: {in: "shots"}, parameters: {field: "time"}},
        captions: {factory: "FieldLookup", inputs: {in: "time"}, parameters: {field: "vlmcaption"}},
    }, output: "captions"};
}

const isTimestamp = (value: number) => Number.isFinite(value) && value >= 0;

export function indexedVideoDescriptions(rows: {id: string; descriptors: Record<string, unknown>}[]): VideoDescription[] {
    return rows.flatMap(({id, descriptors}) => {
        const text = descriptors["vlmcaption.caption"];
        const start = descriptors["time.start"];
        const end = descriptors["time.end"];
        if (typeof text !== "string" || !text.trim() || (typeof start !== "number" && typeof start !== "string")
            || !String(start).trim() || !isTimestamp(Number(start))) return [];
        const startSeconds = Number(start) / 1e9;
        const endSeconds = (typeof end === "number" || (typeof end === "string" && end.trim())) ? Number(end) / 1e9 : NaN;
        return [{text: text.trim(), startSeconds, ...(Number.isFinite(endSeconds) && endSeconds >= startSeconds ? {endSeconds} : {}), shotId: id}];
    }).sort((a, b) => a.startSeconds - b.startSeconds);
}

export function videoDescription(text: string, start: string, end: string): VideoDescription {
    const startSeconds = Number(start);
    const endSeconds = end.trim() ? Number(end) : undefined;
    if (!text.trim() || !start.trim() || !isTimestamp(startSeconds) ||
        (endSeconds !== undefined && (!isTimestamp(endSeconds) || endSeconds < startSeconds))) {
        throw new Error("Enter description text and a start time in seconds. An end time must be at or after the start.");
    }
    return {text: text.trim(), startSeconds, ...(endSeconds !== undefined ? {endSeconds} : {})};
}

export function thumbnailTimes(value: string, currentTime: number, duration?: number): number[] {
    const timestamps = value.trim() ? value.trim().split(/[,\s]+/).map(Number) : [currentTime];
    if (timestamps.length > VIDEO_THUMBNAIL_COUNT || timestamps.some(time => !isTimestamp(time) || (duration !== undefined && time >= duration))) {
        throw new Error(`Enter up to ${VIDEO_THUMBNAIL_COUNT} thumbnail timestamps in seconds within the video.`);
    }
    return [...new Set(timestamps)];
}

export function videoThumbnail(data: string, timestampSeconds: number): VideoThumbnail {
    const match = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(data);
    if (!match || match[2].length > 4 * Math.ceil(THUMBNAIL_MAX_BYTES / 3)) throw new Error("Thumbnails must be JPEG or PNG and at most 4 MiB each.");
    return {base64: match[2], mimeType: match[1] === "image/png" ? "image/png" : "image/jpeg", timestampSeconds};
}

export function checkVideoQuestionSize(request: VideoQuestionRequest): void {
    const encoded = JSON.stringify(request);
    if (encoded.length > REQUEST_MAX_BYTES || new TextEncoder().encode(encoded).byteLength > REQUEST_MAX_BYTES) {
        throw new Error("The Video QA request exceeds 24 MiB. Try fewer thumbnails or a smaller MP4.");
    }
}
