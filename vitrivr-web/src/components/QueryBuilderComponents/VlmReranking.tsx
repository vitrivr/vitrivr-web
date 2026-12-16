import {VLM_PROMPT_LIMIT, type VlmRerankingSettings} from "../../lib/vlm.ts";
import Input from "./Input.tsx";

const QUICK_RERANK_COUNT = 20;

type Props = {
    value: VlmRerankingSettings;
    onChange: (value: VlmRerankingSettings) => void;
    candidateCount: number;
    disabled: boolean;
    progress: {completed: number; total: number} | null;
    onRerank: (count: number) => void;
};

export function VlmRerankingToggle({value, onChange}: Pick<Props, "value" | "onChange">) {
    return <label className="sc-dedupControl sc-vlmHeaderToggle">
        <span>VLM reranking</span>
        <input type="checkbox" role="switch" aria-label="VLM reranking" aria-controls="vlm-reranking-panel"
            className="sc-dedupSwitch" checked={value.enabled}
            onChange={event => onChange({...value, enabled: event.target.checked})}/>
    </label>;
}

export default function VlmReranking({value, onChange, candidateCount, disabled, progress, onRerank}: Props) {
    const canRerank = !disabled && progress === null && candidateCount > 0 &&
        value.prompt.trim().length > 0 && value.prompt.trim().length <= VLM_PROMPT_LIMIT;
    const hasQuickOption = candidateCount > QUICK_RERANK_COUNT;

    return <div className="sc-vlmReranking" id="vlm-reranking-panel" hidden={!value.enabled}>
        <div className="sc-vlmHeading">
            <label htmlFor="vlm-reranking-prompt">Reranking prompt</label>
            <button className="sc-personClear" type="button" onClick={() => onChange({...value, enabled: false})}>Turn off</button>
        </div>
        <div className="sc-vlmPromptRow">
            <Input id="vlm-reranking-prompt" value={value.prompt} onChange={prompt => onChange({...value, prompt})}
                disabled={progress !== null} maxLength={VLM_PROMPT_LIMIT} placeholder="Describe what you’re looking for…"/>
            <div className="sc-vlmActions">
                <label>
                    Score using{" "}
                    <select value={value.source} disabled={progress !== null} onChange={event => {
                        const source = event.target.value === "captions" ? "captions"
                            : event.target.value === "thumbnails" ? "thumbnails" : "fast-captions";
                        onChange({...value, source});
                    }}>
                        <option value="fast-captions">Fast captions</option>
                        <option value="captions">Indexed captions (full scoring)</option>
                        <option value="thumbnails">Thumbnails</option>
                    </select>
                </label>
                {value.source === "fast-captions" && <p className="sc-personHint">Scores the strongest caption matches and keeps the rest in search order.</p>}
                <p className="sc-personHint" id="vlm-reranking-status" role="status">
                    {progress === null ? `${candidateCount} ${candidateCount === 1 ? "candidate" : "candidates"}` : `${progress.completed} of ${progress.total} candidates processed`}
                </p>
                {hasQuickOption && progress === null && <button className="btn" type="button" onClick={() => onRerank(candidateCount)}
                    data-log-action="query.rerank" disabled={!canRerank} aria-describedby="vlm-reranking-status">Rerank all</button>}
                <button className="btn btn-primary" type="button" onClick={() => onRerank(Math.min(candidateCount, QUICK_RERANK_COUNT))}
                    data-log-action="query.rerank" disabled={!canRerank} aria-describedby="vlm-reranking-status">
                    {progress !== null ? "Reranking…" : hasQuickOption ? `Rerank top ${QUICK_RERANK_COUNT}` : "Rerank results"}
                </button>
            </div>
        </div>
    </div>;
}
