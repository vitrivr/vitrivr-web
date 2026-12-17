import {fusionEvidence} from "../../lib/prakFederated.ts";
import {captionAnswers} from "../../lib/captionAnswers.ts";
import ResultItem from "./ResultItem.tsx";
import {resultName} from "./resultName.ts";
import {useFrontendSettings} from "../../state/FrontendSettingsContext.tsx";
import type {MediaItem} from "../SearchCard.tsx";

type FeedbackControls = {mode: "local" | "federated"; eligibleIds: string[]; selectedIds: string[]; onToggle: (id: string) => void; disabled: boolean};
export default function ResultsGrid({items, beforeNavigate, feedback, showCaptions, sharedQuestion, sharedEvidence}: {items: MediaItem[]; beforeNavigate: () => void; feedback?: FeedbackControls; showCaptions: boolean; sharedQuestion?: string; sharedEvidence: boolean}) {
    const {settings} = useFrontendSettings();
    const videoRanks = new Map<string, number>();
    for (const item of items) {
        const key = item.parentId || item.mediaItemName || item.id;
        if (!videoRanks.has(key)) videoRanks.set(key, videoRanks.size + 1);
    }
    return (
        <div className="results-grid sc-resultsGrid">
            {items.map(({id, parentId, kind, url, videoUrl, name, mediaItemName, sourcePath, thumbUrl, rawType, start, end, searchRank, videoRank, score, properties}, index) => {
                const logRanks = {videoRank: videoRank ?? videoRanks.get(parentId || mediaItemName || id), displayPosition: index + 1};
                const answers = captionAnswers(properties);
                const eligible = properties?.["fusion.feedbackEligible"] === "true" && feedback?.eligibleIds.includes(id);
                const evidence = fusionEvidence(properties).filter(source => source.weight !== 0);
                const relevance = feedback ? {selected: feedback.selectedIds.includes(id), onToggle: () => feedback.onToggle(id),
                    disabled: feedback.disabled || !eligible,
                    unavailableLabel: feedback.mode === "local" ? "Unmapped" : "Local only",
                    reason: !eligible ? feedback.mode === "local" ? properties?.["prak.mappingError"] ?? "No PraK frame could be mapped to this local result." : "Local-only results cannot influence PraK feedback yet." : undefined} : undefined;
                if (kind === "image") {
                    return <ResultItem {...logRanks} mappingError={properties?.["prak.mappingError"]} evidence={evidence} resultScore={score} relevance={relevance} key={id} id={id} searchRank={searchRank} kind="image" mediaClassName="ri-media" onBeforeOpen={beforeNavigate}/>;
                }
                if (kind === "video") {
                    return <ResultItem {...logRanks} answers={answers} sharedEvidence={sharedEvidence} showCaptions={showCaptions} sharedQuestion={sharedQuestion} mappingError={properties?.["prak.mappingError"]} evidence={evidence} resultScore={score} relevance={relevance} key={id} id={id} searchRank={searchRank} kind="video" showDuration start={start} end={end}
                        mediaItemName={mediaItemName ?? name} sourcePath={sourcePath} posterOnly={settings.frontendView === "VBS"}
                        preload="none" controls={false}
                        mediaClassName="ri-media" getPosterSrc={() => thumbUrl ?? ""}
                        getVideoSrc={() => url} getFallbackVideoSrc={() => videoUrl} caption={resultName(mediaItemName ?? name, settings.frontendView)} onBeforeOpen={beforeNavigate}/>;
                }
                return <ResultItem {...logRanks} mappingError={properties?.["prak.mappingError"]} evidence={evidence} resultScore={score} relevance={relevance} key={id} id={id} searchRank={searchRank} kind="custom" onBeforeOpen={beforeNavigate}
                    renderMedia={() => <div className="sb__unknown"><div className="sb__caption">Type: {rawType ?? "unknown"}</div></div>}/>;
            })}
        </div>
    );
}
