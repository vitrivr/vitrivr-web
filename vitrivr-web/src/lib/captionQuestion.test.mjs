import assert from "node:assert/strict";
import test from "node:test";
import {appendBooleanLookups, booleanRetrieval} from "./booleanQuery.ts";
import {applyVisualDeduplication} from "./visualDeduplication.ts";
import {answerExcerpt, captionAnswers, selectQuestionResults} from "./captionAnswers.ts";

const question = "Which shots show someone boarding a bus?";
const block = {modality: "vlm", modalities: ["vlm"], textQuery: "", vlmText: question, captionSearch: "question"};

test("shows answered shots first and preserves scene-only, mixed, and unanswered searches", () => {
    const key = "captionQuestion.block-2-captions";
    const scene = {properties: {[`${key}.question`]: question, [`${key}.answer`]: ""}};
    const answered = {properties: {...scene.properties, [`${key}.answer`]: " Kyoto ", [`${key}.source`]: "video"}};
    assert.equal(captionAnswers(answered.properties)[0].videoEvidence, true);
    assert.equal(captionAnswers(answered.properties)[0].answer, "Kyoto");
    const clue = captionAnswers({...answered.properties, [`${key}.source`]: "videoContext"})[0];
    assert.equal(clue.contextual, true);
    assert.equal(clue.videoEvidence, true);
    assert.equal(captionAnswers(answered.properties)[0].contextual, false);
    assert.deepEqual(selectQuestionResults([scene, answered], false).visible, [answered]);
    assert.deepEqual(selectQuestionResults([scene, answered], true).visible, [scene, answered]);
    assert.deepEqual(selectQuestionResults([scene], false), {questionResults: true, sharedQuestion: question, sharedEvidence: undefined, hasCaptions: false, answerCount: 0, visible: [scene]});
    assert.deepEqual(selectQuestionResults([{}, scene, answered], false).visible, [{}, scene, answered]);
});

test("scores a scoped semantic shortlist before fusion with other modalities", () => {
    const scope = {type: "exists", field: "file"};
    const query = booleanRetrieval({...block, modalities: ["vlm", "clip"], textQuery: "a street"}, "1000", "block-2", scope, "test-model");
    const shortlist = query.operations["block-2-questionCandidates"];
    assert.equal(shortlist.factory, "QuestionCandidates");
    assert.deepEqual(shortlist.parameters, {question, model: "test-model", limit: "100"});
    assert.deepEqual(shortlist.filter, scope);
    assert.deepEqual(query.operations["block-2-captions"], {factory: "CaptionQuestion",
        inputs: {in: "block-2-questionCandidates"}, parameters: {question, model: "test-model"}});
    assert.equal(query.operations[query.output].inputs.captions, "block-2-captions");
});

test("deduplication operates on model matches and preserves the question candidate budget", () => {
    const query = applyVisualDeduplication(appendBooleanLookups(booleanRetrieval(block)), true);
    assert.equal(query.operations.unique.inputs.in, "captions");
    assert.equal(query.operations.questionCandidates.parameters.limit, "100");
    assert.equal(query.operations.relations.inputs.in, "unique");
});

test("legacy caption queries use full-text search and invalid questions fail before submission", () => {
    assert.equal(booleanRetrieval({...block, captionSearch: undefined}).operations.captions.field, "vlmcaption");
    for (const vlmText of ["  ", "x".repeat(4001)]) {
        assert.throws(() => booleanRetrieval({...block, vlmText}), /question/);
    }
});

test("shows the answer-bearing sentence and its source time from the full evidence", () => {
    assert.equal(answerExcerpt("0:12  A horse stands nearby. The sign reads MATXINBENTA.\n39:08  Someone weaves a basket.", "Matxinbenta"),
        "0:12 · The sign reads MATXINBENTA.");
    assert.equal(answerExcerpt("A basket is red.", "Red"), "A basket is red.");
});

test("shares a video citation only across answers from the same video with identical support", () => {
    const properties = {"captionQuestion.q.question": question, "captionQuestion.q.answer": "Kyoto",
        "captionQuestion.q.caption": "0:12  A Kyoto sign.", "captionQuestion.q.source": "videoContext"};
    const first = {parentId: "a", mediaItemName: "video.mp4", properties};
    const shared = (second) => selectQuestionResults([first, second], false).sharedEvidence;
    assert.equal(shared({...first}).answer, "Kyoto");
    assert.equal(shared({...first, parentId: "b"}), undefined);
    assert.equal(shared({...first, properties: {...properties, "captionQuestion.q.caption": "Different caption"}}), undefined);
});
