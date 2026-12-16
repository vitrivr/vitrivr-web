import assert from "node:assert/strict";
import test from "node:test";
import {rerankVlmCandidates} from "./vlm.ts";

test("scores all candidates and merges batches in one first-stage-stable ranking", async () => {
    const ids = Array.from({length: 45}, (_, index) => `shot-${index}`);
    const batches = [];
    const progress = [];
    const scores = {"shot-0": 0, "shot-1": 0.5, "shot-21": 0.5, "shot-44": 0.9};

    const ranking = await rerankVlmCandidates(ids, "qwen", "runner", async request => {
        assert.equal(request.model, "qwen");
        assert.equal(request.text, "runner");
        assert.equal(request.topK, request.candidateIds.length);
        batches.push(request.candidateIds);
        return {rankedIds: request.candidateIds, relevanceScores: Object.fromEntries(request.candidateIds
            .filter(id => id in scores).map(id => [id, scores[id]]))};
    }, new AbortController().signal, completed => progress.push(completed));

    assert.deepEqual(batches.map(batch => batch.length), [20, 20, 5]);
    assert.deepEqual(batches.flat(), ids);
    assert.deepEqual(progress, [20, 40, 45]);
    assert.deepEqual(ranking, ["shot-44", "shot-1", "shot-21", "shot-0", ...ids.filter(id => !(id in scores))]);
});

test("stops before sending further batches after cancellation", async () => {
    const ids = Array.from({length: 21}, (_, index) => `shot-${index}`);
    const controller = new AbortController();
    let calls = 0;

    await assert.rejects(rerankVlmCandidates(ids, "qwen", "runner", async request => {
        calls++;
        controller.abort();
        return {rankedIds: request.candidateIds, relevanceScores: {}};
    }, controller.signal, () => assert.fail("A canceled batch should not update progress")), {name: "AbortError"});
    assert.equal(calls, 1);
});

test("reports when a reranking request scores none of the candidates", async () => {
    await assert.rejects(rerankVlmCandidates(["shot-0"], "qwen", "runner", async ({candidateIds}) => ({
        rankedIds: candidateIds, relevanceScores: {},
    }), new AbortController().signal, () => {}), /No candidates received a score/);
});

test("reranks 1000 captions in five batches with at most two requests in flight", async () => {
    const ids = Array.from({length: 1000}, (_, index) => `shot-${index}`);
    const batches = [];
    const progress = [];
    let active = 0;
    let peak = 0;

    const ranking = await rerankVlmCandidates(ids, "qwen", "runner", async ({source, topK, candidateIds}) => {
        assert.equal(source, "captions");
        assert.equal(topK, candidateIds.length);
        batches.push(candidateIds);
        peak = Math.max(peak, ++active);
        await new Promise(resolve => setImmediate(resolve));
        active--;
        return {rankedIds: candidateIds, relevanceScores: {"shot-999": 1}};
    }, new AbortController().signal, completed => progress.push(completed), "captions");

    assert.equal(peak, 2);
    assert.deepEqual(batches.map(batch => batch.length), [200, 200, 200, 200, 200]);
    assert.deepEqual(batches.flat(), ids);
    assert.deepEqual(progress, [200, 400, 600, 800, 1000]);
    assert.deepEqual(ranking, ["shot-999", ...ids.slice(0, -1)]);
});

test("fast captions promote strong matches and keep the rest in search order", async () => {
    const ids = ["without-caption", "zero-score", "strong-match"];
    const ranking = await rerankVlmCandidates(ids, "qwen", "runner", async request => {
        assert.equal(request.source, "fast-captions");
        return {rankedIds: ids, relevanceScores: {"zero-score": 0, "strong-match": 0.95}};
    }, new AbortController().signal, () => {}, "fast-captions");
    assert.deepEqual(ranking, ["strong-match", "without-caption", "zero-score"]);
});
