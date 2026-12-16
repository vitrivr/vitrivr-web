const THUMBNAIL_BATCH_SIZE = 20;
const CAPTION_BATCH_SIZE = 200;
const CAPTION_CONCURRENCY = 2;
export const VLM_PROMPT_LIMIT = 4_000;

export type VlmRerankingSource = "thumbnails" | "captions" | "fast-captions";

export type VlmRerankingSettings = {
    enabled: boolean;
    prompt: string;
    source: VlmRerankingSource;
};

export type VlmRerankingPreferences = {
    model: string;
};

export type VlmRerankingRequest = {
    model: string;
    text: string;
    candidateIds: string[];
    topK: number;
    source?: VlmRerankingSource;
};

export type VlmRerankingResponse = {
    rankedIds: string[];
    relevanceScores: Record<string, number>;
};

export function defaultVlmReranking(): VlmRerankingSettings {
    return {enabled: false, prompt: "", source: "fast-captions"};
}

export async function rerankVlmCandidates(
    ids: readonly string[], model: string, text: string,
    execute: (request: VlmRerankingRequest) => PromiseLike<VlmRerankingResponse>,
    signal: AbortSignal, onProgress: (completed: number) => void,
    source: VlmRerankingSource = "thumbnails",
): Promise<string[]> {
    const captions = source !== "thumbnails";
    const batchSize = captions ? CAPTION_BATCH_SIZE : THUMBNAIL_BATCH_SIZE;
    const concurrency = captions ? CAPTION_CONCURRENCY : 1;
    const scores = new Map<string, number>();
    let nextOffset = 0;
    let completed = 0;
    let failed = false;

    async function scoreBatches() {
        try {
            while (nextOffset < ids.length && !failed) {
                signal.throwIfAborted();
                const candidateIds = ids.slice(nextOffset, nextOffset + batchSize);
                nextOffset += candidateIds.length;
                const {relevanceScores} = await execute({model, text, candidateIds, topK: candidateIds.length,
                    ...(captions ? {source} : {})});
                signal.throwIfAborted();
                if (failed) return;
                for (const id of candidateIds) {
                    const score = relevanceScores[id];
                    if (Number.isFinite(score)) scores.set(id, score);
                }
                completed += candidateIds.length;
                onProgress(completed);
            }
        } catch (error) {
            failed = true;
            throw error;
        }
    }

    const workerCount = Math.min(concurrency, Math.ceil(ids.length / batchSize));
    await Promise.all(Array.from({length: workerCount}, scoreBatches));
    if (ids.length && !scores.size) {
        throw new Error(`No candidates received a score. Check whether their ${captions ? "indexed captions" : "thumbnails"} are available.`);
    }
    // Stable sort retains first-stage order for ties and candidates with no score.
    const missingScore = source === "fast-captions" ? 0 : -1;
    return [...ids].sort((a, b) => (scores.get(b) ?? missingScore) - (scores.get(a) ?? missingScore));
}
