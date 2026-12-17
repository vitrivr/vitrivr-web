import {RetrievalService} from "./services/RetrievalService.ts";
import {LoggedHttpRequest} from "../../logging/adapters/LoggedHttpRequest.ts";
import {OpenAPI, type OpenAPIConfig} from "./core/OpenAPI.ts";
import type {VlmRerankingRequest, VlmRerankingResponse} from "../../lib/vlm.ts";
import {checkVideoQuestionSize, indexedVideoDescriptions, videoDescriptionsQuery, type VideoQuestionAnswer, type VideoQuestionRequest} from "../../lib/videoQuestion.ts";
import type {ApiRequestOptions} from "./core/ApiRequestOptions.ts";
import type {QueryResult} from "./models/QueryResult.ts";
import {timedSegment, videoSegmentsQuery} from "../../lib/videoSegments.ts";

export const API_BASE = import.meta.env.VITE_VITRIVR_BASE_URL;
const config: OpenAPIConfig = {
    ...OpenAPI, BASE: API_BASE, ENCODE_PATH: OpenAPI.ENCODE_PATH ?? ((p: string) =>
        encodeURI(p).replace(/%5B/g, "[").replace(/%5D/g, "]")),
};
const httpRequest = new LoggedHttpRequest(config);
export const retrieval = new RetrievalService(httpRequest);

async function post<T>(url: string, schema: string, body: ApiRequestOptions["body"], signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    const request = httpRequest.request<T>({
        method: "POST",
        url,
        path: {schema},
        body,
        mediaType: "application/json",
    });
    const cancel = () => request.cancel();
    signal.addEventListener("abort", cancel, {once: true});
    try {
        return await request;
    } finally {
        signal.removeEventListener("abort", cancel);
    }
}

export function postRerankedQuery(schema: string, body: VlmRerankingRequest, signal: AbortSignal) {
    return post<VlmRerankingResponse>("/api/{schema}/query/rerank", schema, body, signal);
}

export async function loadVideoDescriptions(schema: string, path: string, signal: AbortSignal) {
    const response = await post<QueryResult>("/api/{schema}/query", schema, videoDescriptionsQuery(path), signal);
    return indexedVideoDescriptions(response.retrievables);
}

export async function loadVideoSegments(schema: string, path: string, signal: AbortSignal) {
    const response = await post<QueryResult>("/api/{schema}/query", schema, videoSegmentsQuery(path), signal);
    return response.retrievables.filter(row => row.type === "SEGMENT").flatMap(row => timedSegment(row) ?? [])
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

export function postVideoQuestion(schema: string, body: VideoQuestionRequest, signal: AbortSignal) {
    checkVideoQuestionSize(body);
    return post<VideoQuestionAnswer>("/api/{schema}/video/qa", schema, body, signal);
}
