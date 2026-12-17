export type VideoSegment = {id: string; start: number; end?: number};

export function segmentAtTime(segments: VideoSegment[], time: number) {
    let low = 0;
    let high = segments.length;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (segments[mid].start <= time) low = mid + 1;
        else high = mid;
    }
    const index = low - 1;
    const end = segments[index]?.end;
    return end !== undefined && time >= end ? -1 : index;
}

export function timestamp(time: number) {
    const seconds = Math.floor(time);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
type TimedRow = {id: string; descriptors: Record<string, unknown>};

export function videoSegmentsQuery(path: string) {
    return {inputs: {}, operations: {
        sources: {factory: "FilteredRetrieval", inputs: {}, parameters: {limit: "2147483647", retrievableType: "SOURCE:VIDEO"}, filter: {type: "exists", field: "file"}},
        source: {factory: "FieldLookupLateFilter", inputs: {in: "sources"}, parameters: {field: "file", comparison: "==", keys: "path", value: path}},
        relations: {factory: "RelationExpander", inputs: {in: "source"}, parameters: {incoming: "partOf"}},
        shots: {factory: "RelationResolver", inputs: {in: "relations"}, parameters: {predicate: "partOf"}},
        time: {factory: "FieldLookup", inputs: {in: "shots"}, parameters: {field: "time"}},
    }, output: "time"};
}

function seconds(value: unknown) {
    if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return undefined;
    const time = Number(value) / 1e9;
    return Number.isFinite(time) && time >= 0 ? time : undefined;
}

export function timedSegment({id, descriptors}: TimedRow): VideoSegment | undefined {
    const start = seconds(descriptors["time.start"]);
    if (start === undefined) return undefined;
    const end = seconds(descriptors["time.end"]);
    return {id, start, ...(end !== undefined && end >= start ? {end} : {})};
}
