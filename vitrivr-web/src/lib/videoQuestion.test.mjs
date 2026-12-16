import assert from "node:assert/strict";
import test from "node:test";
import {checkVideoQuestionSize, indexedVideoDescriptions, thumbnailTimes, videoDescription, videoThumbnail} from "./videoQuestion.ts";

test("indexed captions use original-video seconds and keep their shot IDs", () => {
    const rows = [
        {id: "second", descriptors: {"vlmcaption.caption": "A boat", "time.start": "10000000000", "time.end": 15e9}},
        {id: "untimed", descriptors: {"vlmcaption.caption": "No timestamp", "time.start": ""}},
        {id: "first", descriptors: {"vlmcaption.caption": "A beach", "time.start": 0, "time.end": null}},
    ];
    assert.deepEqual(indexedVideoDescriptions(rows), [
        {text: "A beach", startSeconds: 0, shotId: "first"},
        {text: "A boat", startSeconds: 10, endSeconds: 15, shotId: "second"},
    ]);
});

test("checks user timestamps and encodes thumbnail evidence without a data URL prefix", () => {
    assert.deepEqual(videoDescription(" A boat ", "10.5", "15"), {text: "A boat", startSeconds: 10.5, endSeconds: 15});
    assert.throws(() => videoDescription("A boat", "10", "5"), /end time/);
    assert.deepEqual(thumbnailTimes("", 12.5, 20), [12.5]);
    assert.deepEqual(thumbnailTimes("0, 2.5, 2.5", 0, 20), [0, 2.5]);
    assert.throws(() => thumbnailTimes("20", 0, 20), /within the video/);
    assert.deepEqual(videoThumbnail("data:image/jpeg;base64,YQ==", 12.5), {base64: "YQ==", mimeType: "image/jpeg", timestampSeconds: 12.5});
});

test("counts UTF-8 bytes toward the engine's request limit", () => {
    const request = {model: "qwen", question: "When does the boat appear?", descriptions: [{text: "A boat", startSeconds: 10}]};
    assert.doesNotThrow(() => checkVideoQuestionSize(request));
    const large = {...request, descriptions: [{text: "船".repeat(9 * 1024 * 1024), startSeconds: 0}]};
    assert.throws(() => checkVideoQuestionSize(large), /exceeds 24 MiB/);
});
