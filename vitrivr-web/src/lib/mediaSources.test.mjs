import assert from "node:assert/strict";
import test from "node:test";
import {mediaCaptureUrl} from "./mediaProxy.ts";
import {directVideoUrl, mediaConfiguration, thumbnailMediaUrl, videoCaptureBases} from "./mediaSources.ts";

const root = "http://media.example/V3C";
const id = "111f3992-37c5-4faf-8b37-3c21249758a7";
const config = mediaConfiguration({
    VITE_VBS_V3C_MEDIA_BASE: root,
    VITE_VBS_MEDIA_ORIGIN: "http://media.example",
    VITE_MEDIA_PATH_ORIGIN: `${root}/V3C1/video-480p`,
    VITE_THUMBNAIL_ORIGIN: `${root}/V3C1/thumbnails`,
    VITE_VBS_FLAT_THUMBNAILS: "true",
});

test("VBS derives the video, thumbnail, and capture paths from the result's collection", () => {
    for (const collection of ["V3C1", "V3C2", "V3C3"]) {
        const path = `/data/V3C/${collection}/video-480p/6/shot name.mp4`;
        const video = `${root}/${collection}/video-480p/6/shot%20name.mp4`;
        const thumbnail = `${root}/${collection}/thumbnails/${id}.jpg`;
        assert.equal(directVideoUrl(path, "VBS", config), video);
        assert.equal(thumbnailMediaUrl(id, "VBS", config, path), thumbnail);
        assert.equal(thumbnailMediaUrl(id, "VBS", config, `${video}?download=1`), thumbnail);
        assert.equal(mediaCaptureUrl(video, [config.videoBase, config.vbsV3cMediaBase], "/frame-media"),
            `/frame-media/V3C/${collection}/video-480p/6/shot%20name.mp4`);
    }
});

test("collection routing preserves relative VBS paths and the configured CASTLE bases", () => {
    assert.equal(directVideoUrl("6/shot.mp4", "VBS", config), `${config.videoBase}/6/shot.mp4`);
    assert.equal(directVideoUrl("day1/Person/video/08.mp4", "CASTLE", config),
        `${config.videoBase}/day1/Person/video/08.mp4`);
    assert.equal(thumbnailMediaUrl(id, "CASTLE", config, "/data/V3C/V3C2/video-480p/6/shot.mp4"),
        `${config.thumbnailBase}/${id}.jpg`);
});

test("LHE and both MVK layouts use their collection's flat thumbnails and capture paths", () => {
    for (const directory of ["LHE/480p-h264", "MVK/MVK2.0-video-480p", "MVK/videos-480p"]) {
        const collection = directory.split("/")[0];
        const path = `${directory}/shot name.mp4`;
        const video = `http://media.example/${directory}/shot%20name.mp4`;
        const thumbnail = `http://media.example/${collection}/thumbnails/${id}.jpg`;
        assert.equal(directVideoUrl(`/data/${path}`, "VBS", config), video);
        assert.equal(directVideoUrl(path, "VBS", config), video);
        assert.equal(thumbnailMediaUrl(id, "VBS", config, `/data/${path}`), thumbnail);
        assert.equal(thumbnailMediaUrl(id, "VBS", config, video), thumbnail);
        assert.equal(mediaCaptureUrl(video, videoCaptureBases(config), "/frame-media"),
            `/frame-media/${directory}/shot%20name.mp4`);
    }
});
