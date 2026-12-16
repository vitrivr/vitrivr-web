import {RetrievalService} from "./services/RetrievalService.ts";
import {LoggedHttpRequest} from "../../logging/adapters/LoggedHttpRequest.ts";
import {OpenAPI, type OpenAPIConfig} from "./core/OpenAPI.ts";
import type {VlmRerankingRequest, VlmRerankingResponse} from "../../lib/vlm.ts";
import type {ApiRequestOptions} from "./core/ApiRequestOptions.ts";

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
